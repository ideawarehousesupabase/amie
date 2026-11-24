import { getRepo } from '../data';
import { methodLabel, sameMethodId, validateMethodDefinition, type MethodDraft } from '../engine/methods';
import type { MethodVersion } from '../engine/types';
import { AppError, nowIso } from '../lib/util';
import { logAudit } from './audit';
import { assertRole } from './permissions';
import { COLLECTIONS, type MethodDoc, type SessionUser } from './types';

/**
 * Calculation method registry. Versions are immutable once created: a change
 * is a new version. Analysts register versions; a Reviewer / Approver (never
 * the author) approves them before they can be used for reconstruction.
 */

export class MethodValidationError extends AppError {
  constructor(public readonly errors: string[]) {
    super(errors.join(' '));
  }
}

export async function listMethods(): Promise<MethodDoc[]> {
  const rows = await getRepo().all<MethodDoc>(COLLECTIONS.calculationMethods);
  return rows
    .filter((m) => typeof m.methodId === 'string' && typeof m.equation === 'string')
    .sort((a, b) => a.methodId.localeCompare(b.methodId) || a.version - b.version);
}

export function nextVersion(methods: MethodDoc[], methodId: string): number {
  return methods.filter((m) => sameMethodId(m.methodId, methodId)).reduce((max, m) => Math.max(max, m.version), 0) + 1;
}

export async function createMethodVersion(user: SessionUser, draft: MethodDraft, notes: string): Promise<MethodDoc> {
  assertRole(user, 'analyst');
  const clean: MethodDraft = {
    ...draft,
    methodId: draft.methodId.trim(),
    methodName: draft.methodName.trim(),
    equation: draft.equation.trim(),
    resultUnit: draft.resultUnit.trim(),
    sourceDocument: draft.sourceDocument.trim(),
    effectiveFrom: draft.effectiveFrom.trim(),
    effectiveTo: draft.effectiveTo.trim(),
    variables: draft.variables.map((v) => ({
      ...v,
      name: v.name.trim(),
      unit: v.unit.trim(),
      description: v.description.trim(),
      value: v.kind === 'constant' ? v.value : null,
      uncertaintyType: v.kind === 'input' || v.kind === 'constant' ? v.uncertaintyType : null,
      uncertaintyValue: v.kind === 'input' || v.kind === 'constant' ? v.uncertaintyValue : null,
    })),
  };
  const errors = validateMethodDefinition(clean);
  if (errors.length) throw new MethodValidationError(errors);
  const existing = await listMethods();
  const canonicalId = existing.find((m) => sameMethodId(m.methodId, clean.methodId))?.methodId ?? clean.methodId;
  const version = nextVersion(existing, clean.methodId);
  const now = nowIso();
  const doc: MethodDoc = {
    ...clean,
    methodId: canonicalId,
    docId: `${canonicalId}@v${version}`,
    version,
    status: 'pending_approval',
    notes: notes.trim(),
    createdAt: now,
    createdBy: user.id,
    createdByName: user.name,
    approvedAt: null,
    approvedBy: null,
    approvedByName: null,
    rejectedAt: null,
    rejectedBy: null,
    rejectedByName: null,
    rejectionReason: null,
  };
  if (!(await getRepo().createIfAbsent(COLLECTIONS.calculationMethods, doc.docId, doc))) {
    throw new AppError(`Version ${version} of ${canonicalId} was created by someone else just now. Reload and try again.`);
  }
  await logAudit(user, 'method.version_created', `Registered ${methodLabel(doc)} (${doc.methodName}), pending approval`, {
    entityType: 'method',
    entityId: doc.docId,
    details: { equation: doc.equation, effectiveFrom: doc.effectiveFrom, effectiveTo: doc.effectiveTo, sourceDocument: doc.sourceDocument },
  });
  return doc;
}

export async function approveMethodVersion(user: SessionUser, m: MethodDoc): Promise<MethodDoc> {
  assertRole(user, 'reviewer');
  if (m.status !== 'pending_approval') throw new AppError(`${methodLabel(m)} is not pending approval.`);
  if (m.createdBy === user.id) throw new AppError('A method version cannot be approved by its author.');
  const patch = { status: 'approved' as const, approvedAt: nowIso(), approvedBy: user.id, approvedByName: user.name };
  await getRepo().update(COLLECTIONS.calculationMethods, m.docId, patch);
  await logAudit(user, 'method.version_approved', `Approved ${methodLabel(m)}`, { entityType: 'method', entityId: m.docId });
  return { ...m, ...patch };
}

export async function rejectMethodVersion(user: SessionUser, m: MethodDoc, reason: string): Promise<MethodDoc> {
  assertRole(user, 'reviewer');
  if (m.status !== 'pending_approval') throw new AppError(`${methodLabel(m)} is not pending approval.`);
  if (!reason.trim()) throw new AppError('Give a reason for rejecting the method version.');
  const patch = { status: 'rejected' as const, rejectedAt: nowIso(), rejectedBy: user.id, rejectedByName: user.name, rejectionReason: reason.trim() };
  await getRepo().update(COLLECTIONS.calculationMethods, m.docId, patch);
  await logAudit(user, 'method.version_rejected', `Rejected ${methodLabel(m)}: ${reason.trim()}`, {
    entityType: 'method',
    entityId: m.docId,
    details: { reason: reason.trim() },
  });
  return { ...m, ...patch };
}

export function toEngineMethod(m: MethodDoc): MethodVersion {
  return {
    docId: m.docId,
    methodId: m.methodId,
    methodName: m.methodName,
    version: m.version,
    status: m.status,
    equation: m.equation,
    resultUnit: m.resultUnit,
    variables: m.variables,
    coverageFactor: m.coverageFactor,
    rounding: m.rounding,
    effectiveFrom: m.effectiveFrom,
    effectiveTo: m.effectiveTo,
    sourceDocument: m.sourceDocument,
  };
}
