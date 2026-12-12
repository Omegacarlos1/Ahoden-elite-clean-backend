import { createHash, randomUUID } from 'node:crypto';
import type { Request } from 'express';
import type { Knex } from 'knex';
import { appendAuditEvent } from '../../database/audit.js';
import { AppError } from '../../http/errors.js';
import type { AuthenticatedUser } from '../../security/authentication.js';

export function milli(value: string): bigint {
  if (!/^(?:0|[1-9]\d{0,11})(?:\.\d{1,3})?$/.test(value)) throw new AppError(400, 'INVALID_QUANTITY', 'Quantity must have at most three decimal places.');
  const [whole = '0', fraction = ''] = value.split('.');
  return BigInt(whole) * 1000n + BigInt((fraction + '000').slice(0, 3));
}
function signedMilli(value: string): bigint { return value.startsWith('-') ? -milli(value.slice(1)) : milli(value); }
const decimal = (value: bigint) => `${value / 1000n}.${(value % 1000n).toString().padStart(3, '0')}`;
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
type Item = { id: string; unit: string; active: number; low_stock_threshold: string; unusual_use_threshold: string | null };

export class InventoryService {
  constructor(private readonly db: Knex) {}

  async createItem(req: Request, actor: AuthenticatedUser, body: { name: string; unit: string; lowStockThreshold: string; unusualUseThreshold?: string | undefined }) {
    const id = randomUUID();
    await this.db.transaction(async tx => {
      await tx('supply_items').insert({ id, name: body.name, unit: body.unit, low_stock_threshold: decimal(milli(body.lowStockThreshold)), unusual_use_threshold: body.unusualUseThreshold === undefined ? null : decimal(milli(body.unusualUseThreshold)), created_by: actor.id, created_at: new Date() });
      await appendAuditEvent(tx, req, { action: 'inventory.item_created', entityType: 'supply_item', entityId: id, actorUserId: actor.id, after: body });
    });
    return { id, ...body };
  }

  async balance(itemId: string) {
    const item = await this.db<Item>('supply_items').where({ id: itemId }).first();
    if (!item) throw new AppError(404, 'NOT_FOUND', 'Supply item was not found.');
    const rows = await this.db<{ quantity_delta: string }>('stock_movements').select('quantity_delta').where('item_id', itemId);
    return { itemId, unit: item.unit, quantity: decimal(rows.reduce((sum, row) => sum + signedMilli(row.quantity_delta), 0n)) };
  }

  async move(req: Request, actor: AuthenticatedUser, body: { itemId: string; quantity: string; unit: string; kind: 'receipt' | 'usage' | 'adjustment' | 'reversal'; jobId?: string; reason?: string; reversesMovementId?: string }, key: string) {
    const amount = milli(body.quantity);
    if (amount <= 0n) throw new AppError(400, 'INVALID_QUANTITY', 'Quantity must be positive.');
    const requestHash = hash(body);
    try {
      return await this.db.transaction(async tx => {
        const item = await tx<Item>('supply_items').where({ id: body.itemId }).forUpdate().first();
        if (!item || !item.active) throw new AppError(404, 'NOT_FOUND', 'Supply item was not found.');
        if (item.unit !== body.unit) throw new AppError(400, 'INCOMPATIBLE_UNIT', 'The unit does not match this item.');
        const existing = await tx<{ id: string; request_hash: string }>('stock_movements').where('actor_user_id', actor.id).andWhere('idempotency_key', key).first();
        if (existing) {
          if (existing.request_hash !== requestHash) throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'The key was used for another request.');
          return { id: existing.id, replayed: true };
        }
        if (body.kind === 'usage') {
          const assignment: unknown = await tx('job_assignments').where({ job_id: body.jobId, cleaner_user_id: actor.id }).whereNull('revoked_at').first();
          const job = await tx<{ job_state: string }>('jobs').where('id', body.jobId!).first();
          if (!assignment || !job) throw new AppError(404, 'NOT_FOUND', 'Assigned job was not found.');
          if (!['assigned', 'en_route', 'started'].includes(job.job_state)) throw new AppError(409, 'JOB_STATE_CONFLICT', 'Supply use is unavailable for this job.');
        }
        let delta = body.kind === 'usage' ? -amount : amount;
        if (body.kind === 'adjustment' && body.reason?.startsWith('decrease:')) delta = -amount;
        if (body.kind === 'reversal') {
          const original = await tx<{ quantity_delta: string; item_id: string }>('stock_movements').where('id', body.reversesMovementId!).andWhere('item_id', body.itemId).first();
          if (!original) throw new AppError(404, 'NOT_FOUND', 'Movement was not found.');
          delta = -signedMilli(original.quantity_delta);
          if (delta < 0n ? -delta !== amount : delta !== amount) throw new AppError(400, 'INVALID_QUANTITY', 'Reversal must match the original quantity.');
        }
        const rows = await tx<{ quantity_delta: string }>('stock_movements').select('quantity_delta').where('item_id', body.itemId);
        const balance = rows.reduce((sum, row) => sum + signedMilli(row.quantity_delta), 0n) + delta;
        if (balance < 0n) throw new AppError(409, 'INSUFFICIENT_STOCK', 'Available stock is insufficient.');
        const id = randomUUID(); const now = new Date();
        await tx('stock_movements').insert({ id, item_id: body.itemId, job_id: body.jobId ?? null, actor_user_id: actor.id, kind: body.kind, quantity_delta: `${delta < 0n ? '-' : ''}${decimal(delta < 0n ? -delta : delta)}`, unit: item.unit, reverses_movement_id: body.reversesMovementId ?? null, reason: body.reason ?? null, idempotency_key: key, request_hash: requestHash, created_at: now });
        const low = balance <= milli(item.low_stock_threshold);
        const open = await tx<{ id: string }>('stock_alerts').where('open_key', `low:${item.id}`).first();
        if (low && !open) await tx('stock_alerts').insert({ id: randomUUID(), item_id: item.id, kind: 'low_stock', job_id: null, opened_at: now, open_key: `low:${item.id}` });
        if (!low && open) await tx('stock_alerts').where({ id: open.id }).update({ resolved_at: now, open_key: null });
        if (body.kind === 'usage' && item.unusual_use_threshold !== null && amount > milli(item.unusual_use_threshold)) await tx('stock_alerts').insert({ id: randomUUID(), item_id: item.id, kind: 'unusual_use', job_id: body.jobId, opened_at: now, open_key: `unusual:${body.jobId}:${item.id}` }).onConflict('open_key').ignore();
        await appendAuditEvent(tx, req, { action: `inventory.${body.kind}`, entityType: 'stock_movement', entityId: id, actorUserId: actor.id, after: { itemId: item.id, jobId: body.jobId, quantityDelta: `${delta}`, unit: item.unit, balance: decimal(balance) }, ...(body.reason === undefined ? {} : { reason: body.reason }) });
        return { id, itemId: item.id, quantityDelta: `${delta < 0n ? '-' : ''}${decimal(delta < 0n ? -delta : delta)}`, unit: item.unit, balance: decimal(balance) };
      });
    } catch (error: unknown) {
      if ((error as { code?: string }).code === 'ER_DUP_ENTRY') throw new AppError(409, 'DUPLICATE_MOVEMENT', 'Movement already exists.');
      throw error;
    }
  }

  async createEquipment(req: Request, actor: AuthenticatedUser, body: { name: string; assetTag: string }) {
    const id = randomUUID();
    await this.db.transaction(async tx => { await tx('equipment').insert({ id, name: body.name, asset_tag: body.assetTag, created_by: actor.id, created_at: new Date() }); await appendAuditEvent(tx, req, { action: 'equipment.created', entityType: 'equipment', entityId: id, actorUserId: actor.id, after: body }); });
    return { id, ...body };
  }
  async assign(req: Request, actor: AuthenticatedUser, equipmentId: string, body: { cleanerUserId: string; jobId?: string | undefined }) {
    return this.db.transaction(async tx => {
      const equipment: unknown = await tx('equipment').where({ id: equipmentId }).forUpdate().first();
      if (!equipment) throw new AppError(404, 'NOT_FOUND', 'Equipment was not found.');
      if (await tx('equipment_assignments').where({ open_key: `active:${equipmentId}` }).first()) throw new AppError(409, 'EQUIPMENT_ASSIGNED', 'Equipment already has an active assignment.');
      const cleaner = await tx<{ role: string; status: string }>('users').where('id', body.cleanerUserId).first();
      if (!cleaner || cleaner.role !== 'cleaner' || cleaner.status !== 'active') throw new AppError(400, 'INVALID_CLEANER', 'An active cleaner is required.');
      if (body.jobId && !(await tx('job_assignments').where({ job_id: body.jobId, cleaner_user_id: body.cleanerUserId }).whereNull('revoked_at').first())) throw new AppError(400, 'INVALID_JOB_ASSIGNMENT', 'Cleaner is not assigned to the job.');
      const id = randomUUID(); await tx('equipment_assignments').insert({ id, equipment_id: equipmentId, cleaner_user_id: body.cleanerUserId, job_id: body.jobId ?? null, assigned_by: actor.id, assigned_at: new Date(), open_key: `active:${equipmentId}` });
      await appendAuditEvent(tx, req, { action: 'equipment.assigned', entityType: 'equipment_assignment', entityId: id, actorUserId: actor.id, after: body }); return { id, equipmentId, ...body };
    });
  }
  async returnEquipment(req: Request, actor: AuthenticatedUser, equipmentId: string) {
    return this.db.transaction(async tx => {
      const equipment: unknown = await tx('equipment').where({ id: equipmentId }).forUpdate().first(); if (!equipment) throw new AppError(404, 'NOT_FOUND', 'Equipment was not found.');
      const assignment = await tx<{ id: string }>('equipment_assignments').where('open_key', `active:${equipmentId}`).first(); if (!assignment) throw new AppError(409, 'EQUIPMENT_NOT_ASSIGNED', 'Equipment has no active assignment.');
      await tx('equipment_assignments').where({ id: assignment.id }).update({ returned_at: new Date(), returned_by: actor.id, open_key: null });
      await appendAuditEvent(tx, req, { action: 'equipment.returned', entityType: 'equipment_assignment', entityId: assignment.id, actorUserId: actor.id }); return { id: assignment.id, equipmentId };
    });
  }
  async issue(req: Request, actor: AuthenticatedUser, equipmentId: string, body: { type: 'damaged' | 'missing'; description: string }) {
    return this.db.transaction(async tx => {
      const assignment = await tx<{ id: string }>('equipment_assignments').where('open_key', `active:${equipmentId}`).andWhere('cleaner_user_id', actor.id).first();
      if (!assignment) throw new AppError(404, 'NOT_FOUND', 'Assigned equipment was not found.');
      const id = randomUUID(); await tx('equipment_issue_reports').insert({ id, equipment_id: equipmentId, assignment_id: assignment.id, reported_by: actor.id, ...body, created_at: new Date() });
      await appendAuditEvent(tx, req, { action: 'equipment.issue_reported', entityType: 'equipment_issue_report', entityId: id, actorUserId: actor.id, after: { equipmentId, type: body.type } }); return { id, equipmentId, ...body };
    });
  }
  async alerts() { return this.db('stock_alerts').select('id', 'item_id', 'kind', 'job_id', 'opened_at', 'resolved_at').orderBy('opened_at', 'desc').limit(100); }
  async comparison() {
    const volume = this.db.raw("JSON_UNQUOTE(JSON_EXTRACT(q.inputs_snapshot, '$.bedrooms'))");
    return this.db('stock_movements as m').join('jobs as j', 'j.id', 'm.job_id').join('bookings as b', 'b.id', 'j.booking_id').join('quotes as q', 'q.id', 'b.initial_quote_id').join('supply_items as i', 'i.id', 'm.item_id').where('m.kind', 'usage').groupBy('q.service_id', 'm.item_id', 'i.unit').groupByRaw("JSON_UNQUOTE(JSON_EXTRACT(q.inputs_snapshot, '$.bedrooms'))").select('q.service_id as serviceId', 'm.item_id as itemId', 'i.unit').select({ bedroomCount: volume }).countDistinct({ jobCount: 'j.id' }).select(this.db.raw('CAST(-SUM(m.quantity_delta) AS DECIMAL(18,3)) AS totalQuantity'));
  }
}
