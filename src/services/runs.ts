import { getRepo } from '../data';
import { canonicalStringify } from '../engine/canonical';
import { toCdsRecord, toLimsRecord } from '../engine/importValidation';
import { RULESET_VERSION, runEngine } from '../engine/run';
import type { EngineInput } from '../engine/types';
import { MODE_LABELS } from '../engine/types';
import { nowIso, sha256Hex, uuid } from '../lib/util';
import { toEngineParams } from './assessments';
import { logAudit } from './audit';
import { toEngineMethod } from './methodRegistry';
import { assertCanEdit } from './permissions';
import { rowOf } from './records';
import {
  COLLECTIONS,
  type AssessmentDoc,
  type ImportedRecordDoc,
  type LastRunRef,
  type MethodDoc,
  type RecordResultDoc,
  type RunSummaryDoc,
  type SessionUser,
} from './types';

/**
 * Assemble the engine input from the saved assessment, records and registry.
 * Only registry entries for methods referenced by the accepted test records
 * are included, so unrelated registry changes do not alter the input hash.
 */
export function buildEngineInput(a: AssessmentDoc, records: ImportedRecordDoc[], methods: MethodDoc[]): EngineInput {
  const accepted = records.filter((r) => r.status === 'accepted').sort((x, y) => x.id.localeCompare(y.id));
  const acceptedSamples = new Set(
    accepted.filter((r) => r.recordType === 'lims').map((r) => (r.fields.sample_id ?? '').trim().toLowerCase()),
  );
  const cds = accepted.filter((r) => r.recordType === 'cds').map((r) => toCdsRecord(r.id, rowOf(r)));
  const referenced = new Set(cds.map((r) => r.methodId.trim().toLowerCase()));
  return {
    assessment: toEngineParams(a),
    cds,
    lims: accepted.filter((r) => r.recordType === 'lims').map((r) => toLimsRecord(r.id, rowOf(r))),
    quarantinedLimsSampleIds: [
      ...new Set(
        records
          .filter((r) => r.recordType === 'lims' && r.status === 'quarantined')
          .map((r) => (r.fields.sample_id ?? '').trim())
          .filter((s) => s && !acceptedSamples.has(s.toLowerCase())),
      ),
    ].sort(),
    methods: methods
      .filter((m) => referenced.has(m.methodId.trim().toLowerCase()))
      .map(toEngineMethod)
      .sort((x, y) => x.docId.localeCompare(y.docId)),
  };
}

/** Reproducibility fingerprint of every input the engine uses. */
export async function computeInputHash(input: EngineInput): Promise<string> {
  return sha256Hex(canonicalStringify({ rulesetVersion: RULESET_VERSION, input }));
}

export async function runAssessment(
  user: SessionUser,
  a: AssessmentDoc,
  records: ImportedRecordDoc[],
  methods: MethodDoc[],
): Promise<{ assessment: AssessmentDoc; summary: RunSummaryDoc; results: RecordResultDoc[] }> {
  assertCanEdit(user, a);
  const input = buildEngineInput(a, records, methods);
  const output = runEngine(input);
  const inputHash = await computeInputHash(input);
  const runAt = nowIso();
  const runId = `run_${runAt.replace(/[-:.TZ]/g, '').slice(0, 14)}_${uuid().slice(0, 8)}`;

  const results: RecordResultDoc[] = output.records.map((r) => ({
    ...r,
    id: `${runId}__${r.recordId}`,
    kind: 'record_result',
    runId,
    assessmentId: a.id,
  }));
  const usedMethods = input.methods.filter((m) => output.methodsUsed.includes(m.docId));
  const summary: RunSummaryDoc & { runId: string } = {
    id: runId,
    runId,
    kind: 'run_summary',
    assessmentId: a.id,
    runAt,
    runBy: user.id,
    runByName: user.name,
    rulesetVersion: output.rulesetVersion,
    inputHash,
    mode: output.mode,
    gate: output.gate,
    counts: output.counts,
    correlation: output.correlation,
    retestSet: output.retestSet,
    retestSummary: output.retestSummary,
    risk: output.risk,
    methodsUsed: output.methodsUsed,
    methodSnapshots: usedMethods,
    assessmentSnapshot: input.assessment,
  };
  const repo = getRepo();
  await repo.setMany(
    COLLECTIONS.calculationResults,
    results.map((r) => ({ id: r.id, data: r })),
  );
  await repo.set(COLLECTIONS.calculationResults, runId, summary);

  const lastRun: LastRunRef = {
    runId,
    runAt,
    runBy: user.id,
    runByName: user.name,
    inputHash,
    mode: output.mode,
    rulesetVersion: output.rulesetVersion,
    counts: output.counts,
  };
  const status = a.status === 'draft' ? 'processing' : a.status;
  await repo.update(COLLECTIONS.assessments, a.id, {
    lastRun,
    mode: output.mode,
    status,
    updatedAt: runAt,
    updatedBy: user.id,
    updatedByName: user.name,
  });
  await logAudit(user, 'run.executed', `Ran assessment: ${MODE_LABELS[output.mode]}, ${output.counts.included + output.counts.flagged} exposed record(s)`, {
    assessmentId: a.id,
    entityType: 'run',
    entityId: runId,
    details: { mode: output.mode, inputHash, rulesetVersion: output.rulesetVersion, counts: output.counts, gateReasons: output.gate.reasons },
  });
  return {
    assessment: { ...a, lastRun, mode: output.mode, status, updatedAt: runAt, updatedBy: user.id, updatedByName: user.name },
    summary,
    results,
  };
}

export async function loadRun(runId: string): Promise<{ summary: RunSummaryDoc | null; results: RecordResultDoc[] }> {
  const docs = await getRepo().whereEq<RunSummaryDoc | RecordResultDoc>(COLLECTIONS.calculationResults, [['runId', runId]]);
  const summary = (docs.find((d) => d.kind === 'run_summary') as RunSummaryDoc | undefined) ?? null;
  const results = (docs.filter((d) => d.kind === 'record_result') as RecordResultDoc[]).sort(
    (x, y) => x.testDate.localeCompare(y.testDate) || x.testId.localeCompare(y.testId),
  );
  return { summary, results };
}
