import { describe, expect, it } from 'vitest';
import { getRepo } from '../../src/data';
import { listRecentAudit } from '../../src/services/audit';
import {
  MethodValidationError,
  approveMethodVersion,
  createMethodVersion,
  listMethods,
  nextVersion,
  rejectMethodVersion,
  toEngineMethod,
} from '../../src/services/methodRegistry';
import type { MethodDoc } from '../../src/services/types';
import { freshRepo, makeUser, methodDraft } from '../helpers/scenario';

async function users() {
  freshRepo();
  return { analyst: await makeUser('analyst'), reviewer: await makeUser('reviewer') };
}

describe('calculation method registry', () => {
  it('registers immutable, versioned entries pending approval (analysts only)', async () => {
    const { analyst, reviewer } = await users();
    await expect(createMethodVersion(reviewer, methodDraft(), '')).rejects.toThrow(/Analyst/);
    const v1 = await createMethodVersion(analyst, methodDraft(), ' first ');
    expect(v1).toMatchObject({ docId: 'HPLC-ASSAY-01@v1', version: 1, status: 'pending_approval', notes: 'first', createdBy: analyst.id });
    const v2 = await createMethodVersion(analyst, methodDraft({ methodId: 'hplc-assay-01', effectiveFrom: '2025-06-01' }), '');
    expect(v2).toMatchObject({ docId: 'HPLC-ASSAY-01@v2', methodId: 'HPLC-ASSAY-01', version: 2 });
    const all = await listMethods();
    expect(all.map((m) => m.docId)).toEqual(['HPLC-ASSAY-01@v1', 'HPLC-ASSAY-01@v2']);
    expect(nextVersion(all, 'Hplc-Assay-01')).toBe(3);
    expect(nextVersion(all, 'OTHER')).toBe(1);
    expect((await listRecentAudit(10)).filter((e) => e.action === 'method.version_created')).toHaveLength(2);
  });

  it('clears fields that do not apply to a variable role', async () => {
    const { analyst } = await users();
    const draft = methodDraft();
    draft.variables = draft.variables.map((v) => (v.name === 'P' ? { ...v, value: 5, uncertaintyType: 'absolute', uncertaintyValue: 1 } : v));
    const saved = await createMethodVersion(analyst, draft, '');
    expect(saved.variables.find((v) => v.name === 'P')).toMatchObject({ value: null, uncertaintyType: null, uncertaintyValue: null });
  });

  it('returns every validation error', async () => {
    const { analyst } = await users();
    const error = await createMethodVersion(analyst, methodDraft({ equation: 'A_spl * Q', coverageFactor: null }), '').catch((e) => e);
    expect(error).toBeInstanceOf(MethodValidationError);
    expect((error as MethodValidationError).errors.join(' | ')).toMatch(/Coverage factor.*Equation uses 'Q'/s);
  });

  it('is approved or rejected once, by a Reviewer / Approver who is not the author', async () => {
    const { analyst, reviewer } = await users();
    const m = await createMethodVersion(analyst, methodDraft(), '');
    await expect(approveMethodVersion(analyst, m)).rejects.toThrow(/Reviewer/);
    await expect(rejectMethodVersion(reviewer, m, '')).rejects.toThrow(/Give a reason/);
    const approved = await approveMethodVersion(reviewer, m);
    expect(approved).toMatchObject({ status: 'approved', approvedBy: reviewer.id, approvedByName: reviewer.name });
    await expect(approveMethodVersion(reviewer, approved)).rejects.toThrow(/not pending approval/);
    await expect(rejectMethodVersion(reviewer, approved, 'late')).rejects.toThrow(/not pending approval/);

    const authored: MethodDoc = { ...m, docId: 'X@v1', createdBy: reviewer.id };
    await getRepo().set('calculationMethods', authored.docId, authored);
    await expect(approveMethodVersion(reviewer, authored)).rejects.toThrow(/cannot be approved by its author/);

    const m2 = await createMethodVersion(analyst, methodDraft({ effectiveFrom: '2030-01-01' }), '');
    const rejected = await rejectMethodVersion(reviewer, m2, ' wrong dates ');
    expect(rejected).toMatchObject({ status: 'rejected', rejectionReason: 'wrong dates', rejectedBy: reviewer.id });
    const actions = (await listRecentAudit(20)).map((e) => e.action);
    expect(actions).toEqual(expect.arrayContaining(['method.version_approved', 'method.version_rejected']));
  });

  it('keeps older versions and maps to the engine format', async () => {
    const { analyst, reviewer } = await users();
    await approveMethodVersion(reviewer, await createMethodVersion(analyst, methodDraft(), ''));
    await createMethodVersion(analyst, methodDraft({ effectiveFrom: '2026-01-01' }), '');
    await getRepo().set('calculationMethods', 'foreign', { id: 'foreign', something: 1 });
    const all = await listMethods();
    expect(all.map((m) => `${m.version}:${m.status}`)).toEqual(['1:approved', '2:pending_approval']);
    const engine = toEngineMethod(all[0]);
    expect(Object.keys(engine).sort()).toEqual(
      ['coverageFactor', 'docId', 'effectiveFrom', 'effectiveTo', 'equation', 'methodId', 'methodName', 'resultUnit', 'rounding', 'sourceDocument', 'status', 'variables', 'version'].sort(),
    );
  });
});
