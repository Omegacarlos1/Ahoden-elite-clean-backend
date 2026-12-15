import { randomUUID } from 'node:crypto';
import type { Request } from 'express';
import type { Knex } from 'knex';
import { appendAuditEvent } from '../../database/audit.js';
import { AppError } from '../../http/errors.js';
import type { AuthenticatedUser } from '../../security/authentication.js';
import type { Environment } from '../../config/environment.js';
import { CatalogueRepository } from '../catalogue/catalogue.repository.js';
import { accraBusinessParts } from '../catalogue/catalogue.service.js';
import { CustomerRepository } from './customer.repository.js';

export interface AddressInput {
  label?: string | undefined;
  addressLine1?: string | undefined;
  addressLine2?: string | null | undefined;
  locality?: string | undefined;
  region?: string | undefined;
  postalCode?: string | null | undefined;
}

function publicAddress(row: Record<string, unknown>) {
  return { id: row.id, label: row.label, addressLine1: row.address_line1, addressLine2: row.address_line2, locality: row.locality, region: row.region, postalCode: row.postal_code };
}

export class CustomerService {
  constructor(private readonly db: Knex, private readonly repository = new CustomerRepository(db)) {}

  async updateProfile(request: Request, actor: AuthenticatedUser, displayName: string) {
    return this.repository.transaction(async (tx) => {
      const user = await this.repository.user(tx, actor.id);
      if (!user) throw new AppError(404, 'NOT_FOUND', 'User was not found.');
      await tx('users').where({ id: actor.id }).update({ display_name: displayName, updated_at: tx.fn.now() });
      await appendAuditEvent(tx, request, { action: 'customer.profile_updated', entityType: 'user', entityId: actor.id, actorUserId: actor.id, before: { displayName: user.display_name }, after: { displayName } });
      return { id: actor.id, email: actor.email, displayName, role: 'customer', status: 'active', mfaEnabled: false };
    });
  }

  async updateAddress(request: Request, actor: AuthenticatedUser, id: string, input: AddressInput) {
    return this.repository.transaction(async (tx) => {
      const row = await this.repository.address(tx, id, actor.id);
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Address was not found.');
      const changes: Record<string, unknown> = { updated_at: tx.fn.now() };
      const fields: [keyof AddressInput, string][] = [['label', 'label'], ['addressLine1', 'address_line1'], ['addressLine2', 'address_line2'], ['locality', 'locality'], ['region', 'region'], ['postalCode', 'postal_code']];
      for (const [key, column] of fields) if (input[key] !== undefined) changes[column] = input[key];
      if (input.locality !== undefined) changes.locality_normalized = input.locality.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-GH');
      if (input.region !== undefined) changes.region_normalized = input.region.trim().replace(/\s+/g, ' ').toLocaleLowerCase('en-GH');
      await tx('customer_addresses').where({ id }).update(changes);
      await appendAuditEvent(tx, request, { action: 'customer.address_updated', entityType: 'customer_address', entityId: id, actorUserId: actor.id, before: publicAddress(row), after: input });
      return publicAddress({ ...row, ...changes });
    });
  }

  async deleteAddress(request: Request, actor: AuthenticatedUser, id: string) {
    await this.repository.transaction(async (tx) => {
      const row = await this.repository.address(tx, id, actor.id);
      if (!row) throw new AppError(404, 'NOT_FOUND', 'Address was not found.');
      await tx('customer_addresses').where({ id }).update({ deleted_at: tx.fn.now(), updated_at: tx.fn.now() });
      await appendAuditEvent(tx, request, { action: 'customer.address_deleted', entityType: 'customer_address', entityId: id, actorUserId: actor.id, before: publicAddress(row) });
    });
  }

  listNotifications(actor: AuthenticatedUser, limit: number, offset: number) {
    return this.repository.notifications(actor.id, limit, offset);
  }

  async listAvailableAppointments(actor: AuthenticatedUser, serviceId: string, addressId: string, from: Date, to: Date, environment: Environment) {
    if (to <= from || to.getTime() - from.getTime() > 31 * 86_400_000 || to <= new Date()) {
      throw new AppError(400, 'INVALID_DATE_RANGE', 'Choose a future range of at most 31 days.');
    }
    const catalogue = new CatalogueRepository(this.db);
    const service = await catalogue.serviceById(this.db, serviceId);
    const production = environment.nodeEnv === 'production';
    if (!service || service.status !== 'active' || (production && Boolean(service.development_only))) throw new AppError(404, 'NOT_FOUND', 'Service was not found.');
    const address = await catalogue.addressById(this.db, addressId, actor.id);
    if (!address) throw new AppError(404, 'NOT_FOUND', 'Address was not found.');
    if (!(await catalogue.addressIsInServiceZone(this.db, serviceId, address, production))) return [];
    let query = this.db<{ id: string; starts_at: Date; ends_at: Date; capacity_total: number; capacity_reserved: number }>('capacity_slots').select('id', 'starts_at', 'ends_at', 'capacity_total', 'capacity_reserved').where('service_id', serviceId).where('status', 'active').where('starts_at', '>=', from).where('starts_at', '<', to).whereRaw('capacity_reserved < capacity_total').orderBy('starts_at').limit(100);
    if (production) query = query.where('development_only', false);
    const slots = await query;
    const available = [];
    for (const slot of slots) {
      const startsAt = new Date(slot.starts_at);
      const endsAt = new Date(slot.ends_at);
      if (startsAt <= new Date() || endsAt.getTime() < startsAt.getTime() + service.duration_minutes * 60_000) continue;
      const parts = accraBusinessParts(startsAt);
      const endParts = accraBusinessParts(new Date(startsAt.getTime() + service.duration_minutes * 60_000));
      if (endParts.date !== parts.date) continue;
      const hours = await catalogue.businessHours(this.db, parts.dayOfWeek, parts.date, production);
      if (!hours.some((hour) => parts.minuteOfDay >= hour.opens_minute && parts.minuteOfDay + service.duration_minutes <= hour.closes_minute)) continue;
      if (!(await catalogue.activePrice(this.db, serviceId, startsAt, production))) continue;
      const policies = await catalogue.policies(this.db, startsAt, production);
      const required = service.recurrence_mode === 'recurring' ? ['cancellation', 'rescheduling', 'reclean', 'recurring'] : ['cancellation', 'rescheduling', 'reclean'];
      if (required.some((type) => !policies.some((policy) => policy.policy_type === type))) continue;
      available.push({ startsAt, endsAt, startsAtBusinessTime: parts.display, capacityRemaining: Number(slot.capacity_total) - Number(slot.capacity_reserved) });
    }
    return available;
  }

  async submitContact(request: Request, input: { name: string; email: string; subject: string; message: string }) {
    const id = randomUUID();
    await this.repository.transaction(async (tx) => {
      await tx('contact_submissions').insert({ id, name: input.name, email: input.email.trim().toLowerCase(), subject: input.subject, message: input.message });
      await tx('customer_email_outbox').insert({ id: randomUUID(), kind: 'contact_submission', contact_submission_id: id });
      await appendAuditEvent(tx, request, { action: 'contact.submitted', entityType: 'contact_submission', entityId: id });
    });
    return { id, status: 'received' as const };
  }
}
