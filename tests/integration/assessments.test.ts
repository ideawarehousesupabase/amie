import { describe, expect, it, vi } from 'vitest';
import { getRepo } from '../../src/data';
import {
  createAssessment,
  emptyAssessmentForm,
  formFromAssessment,
  listAssessments,
  toEngineParams,
  updateAssessmentDetails,
  validateAssessmentForm,
  type AssessmentForm,
} from '../../src/services/assessments';
import { listAuditForAssessment } from '../../src/services/audit';
import { assessmentForm, fresh, freshRepo, makeUser } from '../helpers/scenario';

describe('assessment form validation', () => {
  const errorsFor = (over: Partial<AssessmentForm>) => validateAssessmentForm(assessmentForm(over));

  it('accepts a complete form', () => {
    expect(errorsFor({})).toEqual({});
  });

  it('requires the core fields', () => {
    const e = validateAssessmentForm(emptyAssessmentForm());
    expect(Object.keys(e).sort()).toEqual(
      ['discoveredDate', 'issueDescription', 'issueType', 'lotId', 'originalPotency', 'potencyUnit', 'standardName', 'title', 'validFrom', 'validTo'].sort(),
    );
  });

  it.each([
    [{ title: 'x'.repeat(121) }, 'title', /120 characters/],
    [{ discoveredDate: '05/01/2026' }, 'discoveredDate', /valid date/],
    [{ validFrom: '2025-12-31', validTo: '2025-01-01' }, 'validTo', /before the validity start/],
    [{ affectedFrom: '2025-06-01', affectedTo: '2025-02-01' }, 'affectedTo', /before its start/],
    [{ affectedFrom: '2025-02-30' }, 'affectedFrom', /valid date/],
    [{ originalPotency: '0' }, 'originalPotency', /greater than 0/],
    [{ originalPotency: '99,5' }, 'originalPotency', /decimal point/],
    [{ correctedPotency: '-1' }, 'correctedPotency', /greater than 0/],
    [{ correctedPotency: '' }, 'correctedPotency', /needs the corrected potency/],
    [{ approvalReference: ' ' }, 'approvalReference', /approval reference/],
    [{ expandedUncertainty: '-0.1' }, 'expandedUncertainty', /at least 0/],
    [{ coverageFactor: '0' }, 'coverageFactor', /greater than 0/],
    [{ coverageFactor: '' }, 'coverageFactor', /coverage factor stated/],
    [{ expandedUncertainty: '' }, 'expandedUncertainty', /expanded uncertainty for this coverage factor/],
    [{ approvalDate: 'yesterday' }, 'approvalDate', /valid date/],
  ])('%o -> %s', (over, field, message) => {
    expect(errorsFor(over)[field as keyof AssessmentForm]).toMatch(message);
  });

  it('rejects a date identified in the future but accepts today and earlier', () => {
    const at = (discoveredDate: string, today: string) => validateAssessmentForm(assessmentForm({ discoveredDate }), today);
    expect(at('2026-01-06', '2026-01-05').discoveredDate).toMatch(/cannot be in the future/);
    expect(at('2026-01-05', '2026-01-05')).toEqual({});
    expect(at('2025-12-31', '2026-01-05')).toEqual({});
  });

  it("uses the user's local calendar date as today by default", () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date(2026, 0, 5, 23, 59)); // 5 Jan 2026, 23:59 local time
      expect(errorsFor({ discoveredDate: '2026-01-06' }).discoveredDate).toMatch(/cannot be in the future/);
      expect(errorsFor({ discoveredDate: '2026-01-05' })).toEqual({});
    } finally {
      vi.useRealTimers();
    }
  });

  it('allows missing correction information when it is not approved (Risk mode case)', () => {
    expect(errorsFor({ approvalStatus: 'not_available', correctedPotency: '', approvalReference: '', expandedUncertainty: '', coverageFactor: '' })).toEqual({});
  });
});

describe('assessment management', () => {
  it('creates assessments with a unique ID, Draft status and an audit entry (analysts only)', async () => {
    freshRepo();
    const analyst = await makeUser('analyst');
    const reviewer = await makeUser('reviewer');
    await expect(createAssessment(reviewer, assessmentForm())).rejects.toThrow(/restricted to the Analyst role/);
    await expect(createAssessment(analyst, assessmentForm({ lotId: '' }))).rejects.toThrow(/Reference-standard lot is required/);
    await expect(createAssessment(analyst, assessmentForm({ discoveredDate: '2999-01-01' }))).rejects.toThrow(/cannot be in the future/);
    const a = await createAssessment(analyst, assessmentForm());
    expect(a).toMatchObject({ status: 'draft', mode: null, createdBy: analyst.id, reviewCycle: 0, uploads: [], reports: [] });
    expect(a.id).toMatch(/^AMIE-\d{6}-[A-HJ-NP-Z2-9]{4}$/);
    expect(a.standard).toEqual({ name: 'Product A working standard', lotId: 'WS-2291', originalPotency: 100, potencyUnit: '%', validFrom: '2025-01-01', validTo: '2025-12-31' });
    expect(a.correction).toMatchObject({ correctedPotency: 97.5, expandedUncertainty: 0.3, coverageFactor: 2, approvalStatus: 'approved' });
    expect((await listAuditForAssessment(a.id)).map((e) => e.action)).toEqual(['assessment.created']);
    expect(formFromAssessment(a)).toEqual(assessmentForm());
    expect(toEngineParams(a)).toMatchObject({ id: a.id, issueType: 'potency_reassignment', affectedFrom: '' });
  });

  it('retries the ID when it is already taken', async () => {
    const repo = freshRepo();
    const analyst = await makeUser('analyst');
    const spy = vi.spyOn(repo, 'createIfAbsent').mockResolvedValueOnce(false);
    const a = await createAssessment(analyst, assessmentForm());
    expect(spy).toHaveBeenCalledTimes(2);
    expect(await fresh(a.id)).toBeTruthy();
    spy.mockResolvedValue(false);
    await expect(createAssessment(analyst, assessmentForm())).rejects.toThrow(/unique assessment ID/);
    spy.mockRestore();
  });

  it('records field-level changes when details are edited, and ignores unchanged saves', async () => {
    freshRepo();
    const analyst = await makeUser('analyst');
    const a = await createAssessment(analyst, assessmentForm());
    const same = await updateAssessmentDetails(analyst, a, assessmentForm());
    expect(same).toBe(a);
    const updated = await updateAssessmentDetails(analyst, a, assessmentForm({ correctedPotency: '97.6', title: 'Renamed' }));
    expect(updated).toMatchObject({ title: 'Renamed', correction: { correctedPotency: 97.6 } });
    const entry = (await listAuditForAssessment(a.id)).find((e) => e.action === 'assessment.updated')!;
    expect(entry.details.changes).toEqual({
      title: { before: 'WS-2291 potency re-assignment (test)', after: 'Renamed' },
      'correction.correctedPotency': { before: 97.5, after: 97.6 },
    });
    expect((await fresh(a.id)).title).toBe('Renamed');
  });

  it('preserves values as entered and audits a change of written precision', async () => {
    freshRepo();
    const analyst = await makeUser('analyst');
    const a = await createAssessment(analyst, assessmentForm({ originalPotency: '100.0' }));
    expect(a.enteredValues).toEqual({ originalPotency: '100.0', correctedPotency: '97.5', expandedUncertainty: '0.3', coverageFactor: '2' });
    expect(formFromAssessment(a).originalPotency).toBe('100.0');
    const updated = await updateAssessmentDetails(analyst, a, assessmentForm({ originalPotency: '100' }));
    expect(updated.standard.originalPotency).toBe(100);
    const entry = (await listAuditForAssessment(a.id)).find((e) => e.action === 'assessment.updated')!;
    expect(entry.details.changes).toEqual({ 'entered.originalPotency': { before: '100.0', after: '100' } });
    const legacy = { ...a, enteredValues: undefined };
    expect(formFromAssessment(legacy).originalPotency).toBe('100');
  });

  it('allows only the preparing analyst to edit, and only while editable', async () => {
    freshRepo();
    const owner = await makeUser('analyst');
    const other = await makeUser('analyst');
    const a = await createAssessment(owner, assessmentForm());
    await expect(updateAssessmentDetails(other, a, assessmentForm({ title: 'x' }))).rejects.toThrow(/Only the analyst who created/);
    await expect(updateAssessmentDetails(owner, { ...a, status: 'awaiting_review' }, assessmentForm({ title: 'x' }))).rejects.toThrow(/awaiting review/);
    await expect(updateAssessmentDetails(owner, { ...a, status: 'signed_off' }, assessmentForm({ title: 'x' }))).rejects.toThrow(/signed off/);
    await expect(updateAssessmentDetails(owner, a, assessmentForm({ validTo: 'x' }))).rejects.toThrow(/valid date/);
  });

  it('lists AMIE assessments newest first and ignores unrelated documents in the collection', async () => {
    freshRepo();
    const analyst = await makeUser('analyst');
    const first = await createAssessment(analyst, assessmentForm({ title: 'first' }));
    await getRepo().update('assessments', first.id, { createdAt: '2020-01-01T00:00:00.000Z' });
    const second = await createAssessment(analyst, assessmentForm({ title: 'second' }));
    await getRepo().set('assessments', 'other-app-doc', { id: 'other-app-doc', createdAt: '2030-01-01' });
    expect((await listAssessments()).map((a) => a.id)).toEqual([second.id, first.id]);
  });
});
