import { describe, expect, it } from 'vitest';
import { listAuditForAssessment } from '../../src/services/audit';
import { listMethods } from '../../src/services/methodRegistry';
import { addManualRecord, listRecords, quarantineRecord } from '../../src/services/records';
import { buildEngineInput, computeInputHash, loadRun, runAssessment } from '../../src/services/runs';
import type { RecordResultDoc } from '../../src/services/types';
import { createMethodVersion } from '../../src/services/methodRegistry';
import { fresh, methodDraft, scenario } from '../helpers/scenario';

const content = (r: RecordResultDoc) => {
  const { id: _i, runId: _r, ...rest } = r;
  return rest;
};

describe('assessment runs', () => {
  it('builds the engine input from accepted records and the referenced methods only', async () => {
    const { analyst, assessment } = await scenario({ run: false });
    await createMethodVersion(analyst, methodDraft({ methodId: 'UNRELATED-1' }), '');
    const records = await listRecords(assessment.id);
    const input = buildEngineInput(assessment, records, await listMethods());
    expect(input.cds.map((r) => r.testId).sort()).toEqual(['T-001', 'T-002', 'T-003', 'T-004', 'T-005', 'T-006']);
    expect(input.lims).toHaveLength(6);
    expect(input.methods.map((m) => m.methodId)).toEqual(['HPLC-ASSAY-01']);
    expect(input.quarantinedLimsSampleIds).toEqual([]);
  });

  it('lists quarantined LIMS samples that have no accepted record (for ambiguity reasons)', async () => {
    const { analyst, assessment } = await scenario({ run: false });
    const records = await listRecords(assessment.id);
    const s3 = records.find((r) => r.recordType === 'lims' && r.fields.sample_id === 'S-003')!;
    await quarantineRecord(analyst, assessment, s3, 'Duplicate batch entry (test)');
    const input = buildEngineInput(assessment, await listRecords(assessment.id), await listMethods());
    expect(input.quarantinedLimsSampleIds).toEqual(['S-003']);
  });

  it('persists the run summary and per-record results, updates the status and audits the run', async () => {
    const { assessment } = await scenario();
    expect(assessment.status).toBe('processing');
    expect(assessment.mode).toBe('quantitative');
    const { summary, results } = await loadRun(assessment.lastRun!.runId);
    expect(summary).toMatchObject({ kind: 'run_summary', assessmentId: assessment.id, mode: 'quantitative', rulesetVersion: 'AMIE-RS-1.0.0' });
    expect(summary!.methodSnapshots.map((m) => m.docId)).toEqual(['HPLC-ASSAY-01@v1']);
    expect(summary!.assessmentSnapshot.standard.lotId).toBe('WS-2291');
    expect(results.map((r) => r.testId)).toEqual(['T-001', 'T-002', 'T-003', 'T-004', 'T-006', 'T-005']);
    expect(results.find((r) => r.testId === 'T-001')!.calc!.correctedText).toBe('95.9');
    const audit = (await listAuditForAssessment(assessment.id)).find((e) => e.action === 'run.executed')!;
    expect(audit.details).toMatchObject({ mode: 'quantitative', inputHash: assessment.lastRun!.inputHash });
  });

  it('is reproducible: re-running unchanged inputs gives the same hash and identical results', async () => {
    const { analyst, assessment } = await scenario();
    const before = await loadRun(assessment.lastRun!.runId);
    const records = await listRecords(assessment.id);
    const rerun = await runAssessment(analyst, assessment, records, await listMethods());
    expect(rerun.summary.inputHash).toBe(assessment.lastRun!.inputHash);
    expect(rerun.summary.id).not.toBe(assessment.lastRun!.runId);
    expect(rerun.results.map(content)).toEqual(before.results.map(content));
    expect(await computeInputHash(buildEngineInput(await fresh(assessment.id), records, await listMethods()))).toBe(rerun.summary.inputHash);
  });

  it('recomputes rankings when specification limits change', async () => {
    const { analyst, assessment } = await scenario();
    const before = (await loadRun(assessment.lastRun!.runId)).results.find((r) => r.testId === 'T-003')!;
    expect(before.classification).toBe('crosses');
    const records = await listRecords(assessment.id);
    const s3 = records.find((r) => r.recordType === 'lims' && r.fields.sample_id === 'S-003')!;
    await quarantineRecord(analyst, assessment, s3, 'Superseded by corrected limits (test)');
    await addManualRecord(
      analyst,
      assessment,
      'lims',
      { fields: { sample_id: 'S-003', batch_id: 'B-24003', product: 'Product A', spec_version: 'SPEC-ASSAY-04', spec_low: '96.0', spec_high: '104.0', spec_unit: '%', batch_status: 'Released' }, variables: {} },
      await listRecords(assessment.id),
    );
    const latest = await listRecords(assessment.id);
    const hash = await computeInputHash(buildEngineInput(await fresh(assessment.id), latest, await listMethods()));
    expect(hash).not.toBe(assessment.lastRun!.inputHash);
    const rerun = await runAssessment(analyst, await fresh(assessment.id), latest, await listMethods());
    const after = rerun.results.find((r) => r.testId === 'T-003')!;
    expect(after.classification).toBe('within');
    expect(after.priority!.rank).toBeGreaterThan(before.priority!.rank);
    expect(rerun.summary.retestSet.map((s) => s.sampleId)).toEqual(['S-001']);
  });

  it('keeps Returned for Rework status on re-run and only allows the preparing analyst to run', async () => {
    const { analyst, reviewer, assessment } = await scenario();
    const records = await listRecords(assessment.id);
    await expect(runAssessment(reviewer, assessment, records, await listMethods())).rejects.toThrow(/Analyst/);
    const rerun = await runAssessment(analyst, { ...assessment, status: 'returned' }, records, await listMethods());
    expect(rerun.assessment.status).toBe('returned');
  });

  it('returns no summary for an unknown run', async () => {
    await scenario({ run: false });
    expect(await loadRun('run_missing')).toEqual({ summary: null, results: [] });
  });
});
