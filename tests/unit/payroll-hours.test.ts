import { expect } from 'chai';
import { calculateHours, type EventRow } from '../../src/modules/payroll/hours.service.js';
import { hoursCsv } from '../../src/modules/payroll/hours.routes.js';
import { hoursXlsx } from '../../src/modules/payroll/xlsx.js';

function event(job: string, kind: 'check_in' | 'check_out', at: string, extras: Partial<EventRow> = {}): EventRow {
  return { id: `${job}-${kind}`, job_id: job, cleaner_user_id: 'cleaner', kind, sequence: kind === 'check_in' ? 1 : 2, review_state: 'approved', received_at: new Date(at), captured_at: null, decision: null, corrected_at: null, correction_id: null, ...extras };
}
describe('M07 working hours', () => {
  it('counts an overnight interval in exact whole minutes and is repeatable', () => {
    const events = [event('one', 'check_in', '2026-12-09T23:30:00Z'), event('one', 'check_out', '2026-12-10T01:00:59Z')];
    expect(calculateHours(events)[0]).to.include({ minutes: 90, status: 'approved' });
    expect(calculateHours(events)).to.deep.equal(calculateHours(events));
  });
  it('flags missing checkout and pending review without payable minutes', () => {
    expect(calculateHours([event('one', 'check_in', '2026-12-09T23:30:00Z')])[0]).to.include({ minutes: 0, status: 'missing_checkout' });
    const rows = calculateHours([event('one', 'check_in', '2026-12-09T23:30:00Z', { review_state: 'pending' }), event('one', 'check_out', '2026-12-10T01:00:00Z')]);
    expect(rows[0]).to.include({ minutes: 0, status: 'unresolved_or_rejected' });
  });
  it('excludes both overlapping intervals', () => {
    const rows = calculateHours([event('one', 'check_in', '2026-12-09T10:00:00Z'), event('one', 'check_out', '2026-12-09T12:00:00Z'), event('two', 'check_in', '2026-12-09T11:00:00Z'), event('two', 'check_out', '2026-12-09T13:00:00Z')]);
    expect(rows.map((row) => [row.status, row.minutes])).to.deep.equal([['overlap', 0], ['overlap', 0]]);
  });
  it('uses a correction with provenance and escapes spreadsheet formulas', () => {
    const rows = calculateHours([event('one', 'check_in', '2026-12-09T10:00:00Z', { corrected_at: new Date('2026-12-09T09:00:00Z'), correction_id: 'correction' }), event('one', 'check_out', '2026-12-09T12:00:00Z')]);
    expect(rows[0]).to.include({ status: 'approved_corrected', minutes: 180 });
    expect(rows[0]?.provenance.correctionIds).to.deep.equal(['correction']);
    rows[0]!.cleanerId = '=HYPERLINK("bad")';
    expect(hoursCsv(rows)).to.include("'=HYPERLINK");
    const workbook = hoursXlsx(rows);
    expect(workbook.subarray(0, 2).toString()).to.equal('PK');
    expect(workbook.includes(Buffer.from('<f>'))).to.equal(false);
  });
});
