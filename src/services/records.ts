import Papa from 'papaparse';
import { getRepo } from '../data';
import {
  recordKey,
  validateRow,
  type FieldIssue,
  type FileValidation,
  type RecordType,
  type RowInput,
} from '../engine/importValidation';
import { AppError, nowIso, sha256Hex, uuid } from '../lib/util';
import { diff, logAudit } from './audit';
import { saveFile } from './files';
import { assertCanEdit } from './permissions';
import { COLLECTIONS, type AssessmentDoc, type ImportedRecordDoc, type SessionUser, type UploadRef } from './types';

export class RecordValidationError extends AppError {
  constructor(public readonly issues: FieldIssue[]) {
    super(issues.map((i) => i.message).join('; '));
  }
}

/**
 * Calculation inputs in a fixed, alphabetical order. Firestore does not keep the
 * key order of a map field, so the stored order cannot be relied on for display.
 */
export function orderedVariableEntries<V>(variables: Record<string, V>): [string, V][] {
  return Object.entries(variables).sort(([a], [b]) => a.localeCompare(b, 'en', { numeric: true }));
}

export const RECORD_TYPE_LABELS: Record<RecordType, string> = {
  cds: 'CDS test results',
  lims: 'LIMS sample / batch records',
};

export function parseCsvText(text: string): string[][] {
  const result = Papa.parse<string[]>(text.replace(/^﻿/, ''), { skipEmptyLines: 'greedy' });
  return (result.data as unknown[]).map((row) => (Array.isArray(row) ? row.map((c) => String(c ?? '')) : []));
}

export async function listRecords(assessmentId: string): Promise<ImportedRecordDoc[]> {
  const rows = await getRepo().whereEq<ImportedRecordDoc>(COLLECTIONS.importedRecords, [['assessmentId', assessmentId]]);
  return rows.sort(
    (a, b) =>
      a.recordType.localeCompare(b.recordType) ||
      a.createdAt.localeCompare(b.createdAt) ||
      (a.rowNumber ?? 0) - (b.rowNumber ?? 0),
  );
}

/** Natural key as entered (original case), for messages. */
export const displayKey = (type: RecordType, row: RowInput): string =>
  ((type === 'cds' ? row.fields.test_id : row.fields.sample_id) ?? '').trim();

export const rowOf = (r: Pick<ImportedRecordDoc, 'fields' | 'variables'>): RowInput => ({ fields: r.fields, variables: r.variables });

/** Natural keys of accepted records; quarantined rows never block a corrected re-import. */
export function existingKeys(records: ImportedRecordDoc[], type: RecordType, excludeId?: string): Set<string> {
  return new Set(
    records
      .filter((r) => r.recordType === type && r.status === 'accepted' && r.id !== excludeId)
      .map((r) => recordKey(type, rowOf(r)))
      .filter(Boolean),
  );
}


export interface CsvFileInput {
  name: string;
  size: number;
  text: string;
}

export async function importCsv(
  user: SessionUser,
  a: AssessmentDoc,
  type: RecordType,
  file: CsvFileInput,
  validation: FileValidation,
): Promise<{ upload: UploadRef; storageWarning: string | null }> {
  assertCanEdit(user, a);
  if (validation.structuralErrors.length) {
    await logAudit(user, 'import.csv_rejected', `Rejected ${file.name}: ${validation.structuralErrors.join(' ')}`, {
      assessmentId: a.id,
      entityType: 'upload',
      entityId: file.name,
      details: { recordType: type, errors: validation.structuralErrors },
    });
    throw new AppError(validation.structuralErrors.join(' '));
  }
  const uploadId = `upl_${uuid().slice(0, 12)}`;
  const now = nowIso();
  const sha256 = await sha256Hex(file.text);
  // The CSV file itself is kept in Firestore (no Firebase Storage).
  let fileId: string | null = null;
  let storageError: string | null = null;
  try {
    fileId = (await saveFile(user, { assessmentId: a.id, kind: 'csv', fileName: file.name, contentType: 'text/csv', content: file.text })).id;
  } catch (e) {
    storageError = e instanceof Error ? e.message : String(e);
  }

  const headers = validation.analysis.headers;
  const docs: ImportedRecordDoc[] = validation.rows.map((r) => ({
    id: `rec_${uuid()}`,
    assessmentId: a.id,
    recordType: type,
    source: 'csv',
    uploadId,
    fileName: file.name,
    rowNumber: r.rowNumber,
    status: r.errors.length ? 'quarantined' : 'accepted',
    quarantineKind: r.errors.length ? 'validation' : null,
    quarantineReason: '',
    errors: r.errors,
    fields: r.row.fields,
    variables: r.row.variables,
    originalRow: headers.map((h, i) => ({ column: h.raw || `Column ${i + 1}`, value: r.cells[i] ?? '' })),
    editCount: 0,
    createdAt: now,
    createdBy: user.id,
    createdByName: user.name,
    updatedAt: now,
    updatedBy: user.id,
    updatedByName: user.name,
  }));
  await getRepo().setMany(
    COLLECTIONS.importedRecords,
    docs.map((d) => ({ id: d.id, data: d })),
  );

  const upload: UploadRef = {
    uploadId,
    recordType: type,
    fileName: file.name,
    size: file.size,
    sha256,
    fileId,
    storageError,
    rows: validation.rows.length,
    accepted: validation.accepted,
    quarantined: validation.quarantined,
    warnings: validation.analysis.warnings,
    uploadedAt: now,
    uploadedBy: user.id,
    uploadedByName: user.name,
  };
  await getRepo().appendToArray(COLLECTIONS.assessments, a.id, 'uploads', upload, {
    updatedAt: now,
    updatedBy: user.id,
    updatedByName: user.name,
  });
  await logAudit(
    user,
    'import.csv',
    `Imported ${file.name} (${RECORD_TYPE_LABELS[type]}): ${validation.accepted} accepted, ${validation.quarantined} quarantined`,
    {
      assessmentId: a.id,
      entityType: 'upload',
      entityId: uploadId,
      details: { fileName: file.name, sha256, rows: validation.rows.length, accepted: validation.accepted, quarantined: validation.quarantined, fileId, storageError, warnings: validation.analysis.warnings },
    },
  );
  return { upload, storageWarning: storageError };
}

function duplicateIssue(type: RecordType, row: RowInput, keys: Set<string>): FieldIssue[] {
  const key = recordKey(type, row);
  const field = type === 'cds' ? 'test_id' : 'sample_id';
  return key && keys.has(key) ? [{ field, message: `${field} '${row.fields[field]}' already exists in this assessment` }] : [];
}

function cleanRow(row: RowInput): RowInput {
  const fields: Record<string, string> = {};
  for (const [k, v] of Object.entries(row.fields)) fields[k] = (v ?? '').trim();
  const variables: RowInput['variables'] = {};
  for (const [k, v] of Object.entries(row.variables)) {
    const name = k.trim();
    if (!name) continue;
    variables[name] = { raw: (v.raw ?? '').trim(), unit: (v.unit ?? '').trim() };
  }
  return { fields, variables };
}

export async function addManualRecord(
  user: SessionUser,
  a: AssessmentDoc,
  type: RecordType,
  input: RowInput,
  existing: ImportedRecordDoc[],
): Promise<ImportedRecordDoc> {
  assertCanEdit(user, a);
  const row = cleanRow(input);
  const issues = [...validateRow(type, row), ...duplicateIssue(type, row, existingKeys(existing, type))];
  if (issues.length) throw new RecordValidationError(issues);
  const now = nowIso();
  const doc: ImportedRecordDoc = {
    id: `rec_${uuid()}`,
    assessmentId: a.id,
    recordType: type,
    source: 'manual',
    uploadId: null,
    fileName: null,
    rowNumber: null,
    status: 'accepted',
    quarantineKind: null,
    quarantineReason: '',
    errors: [],
    fields: row.fields,
    variables: row.variables,
    originalRow: [
      ...Object.entries(row.fields).map(([column, value]) => ({ column, value })),
      ...Object.entries(row.variables).map(([name, v]) => ({ column: `${name} [${v.unit}]`, value: v.raw })),
    ],
    editCount: 0,
    createdAt: now,
    createdBy: user.id,
    createdByName: user.name,
    updatedAt: now,
    updatedBy: user.id,
    updatedByName: user.name,
  };
  await getRepo().set(COLLECTIONS.importedRecords, doc.id, doc);
  await logAudit(user, 'record.manual_created', `Entered ${type.toUpperCase()} record ${displayKey(type, row)} manually`, {
    assessmentId: a.id,
    entityType: 'record',
    entityId: doc.id,
    details: { recordType: type, fields: row.fields, variables: row.variables },
  });
  return doc;
}

/** Imported (CSV) values that were present and valid cannot be changed; missing information can be added. */
export function lockedFields(record: ImportedRecordDoc): { fields: Set<string>; variables: Set<string> } {
  if (record.source !== 'csv' || record.status !== 'accepted') return { fields: new Set(), variables: new Set() };
  return {
    fields: new Set(Object.entries(record.fields).filter(([, v]) => v.trim()).map(([k]) => k)),
    variables: new Set(Object.entries(record.variables).filter(([, v]) => v.raw.trim()).map(([k]) => k)),
  };
}

export async function updateRecord(
  user: SessionUser,
  a: AssessmentDoc,
  record: ImportedRecordDoc,
  input: RowInput,
  existing: ImportedRecordDoc[],
): Promise<ImportedRecordDoc> {
  assertCanEdit(user, a);
  const row = cleanRow(input);
  const locked = lockedFields(record);
  for (const key of locked.fields) {
    if ((row.fields[key] ?? '') !== record.fields[key].trim()) {
      throw new AppError(`Imported value '${key}' cannot be changed; quarantine the record and re-import corrected data instead.`);
    }
  }
  for (const key of locked.variables) {
    const v = row.variables[key];
    if (!v || v.raw !== record.variables[key].raw.trim() || v.unit !== record.variables[key].unit.trim()) {
      throw new AppError(`Imported calculation input '${key}' cannot be changed.`);
    }
  }
  const issues = [...validateRow(record.recordType, row), ...duplicateIssue(record.recordType, row, existingKeys(existing, record.recordType, record.id))];
  const manual = record.quarantineKind === 'manual';
  const now = nowIso();
  const updated: ImportedRecordDoc = {
    ...record,
    fields: row.fields,
    variables: row.variables,
    errors: issues,
    status: issues.length || manual ? 'quarantined' : 'accepted',
    quarantineKind: issues.length ? (manual ? 'manual' : 'validation') : manual ? 'manual' : null,
    editCount: record.editCount + 1,
    updatedAt: now,
    updatedBy: user.id,
    updatedByName: user.name,
  };
  const changes = diff(
    { ...record.fields, ...Object.fromEntries(Object.entries(record.variables).map(([k, v]) => [`${k} [${v.unit}]`, v.raw])) },
    { ...row.fields, ...Object.fromEntries(Object.entries(row.variables).map(([k, v]) => [`${k} [${v.unit}]`, v.raw])) },
  );
  await getRepo().set(COLLECTIONS.importedRecords, record.id, updated);
  await logAudit(
    user,
    'record.updated',
    `Corrected ${record.recordType.toUpperCase()} record ${displayKey(record.recordType, row)}: ${updated.status === 'accepted' ? 'now valid' : `${issues.length} issue(s) remain`}`,
    { assessmentId: a.id, entityType: 'record', entityId: record.id, details: { changes, status: updated.status } },
  );
  return updated;
}

export async function quarantineRecord(user: SessionUser, a: AssessmentDoc, record: ImportedRecordDoc, reason: string): Promise<ImportedRecordDoc> {
  assertCanEdit(user, a);
  if (!reason.trim()) throw new AppError('Give a reason for quarantining the record.');
  const updated: ImportedRecordDoc = {
    ...record,
    status: 'quarantined',
    quarantineKind: 'manual',
    quarantineReason: reason.trim(),
    updatedAt: nowIso(),
    updatedBy: user.id,
    updatedByName: user.name,
  };
  await getRepo().set(COLLECTIONS.importedRecords, record.id, updated);
  await logAudit(user, 'record.quarantined', `Quarantined ${record.recordType.toUpperCase()} record ${displayKey(record.recordType, rowOf(record))}: ${reason.trim()}`, {
    assessmentId: a.id,
    entityType: 'record',
    entityId: record.id,
    details: { reason: reason.trim() },
  });
  return updated;
}

export async function releaseRecord(user: SessionUser, a: AssessmentDoc, record: ImportedRecordDoc, existing: ImportedRecordDoc[]): Promise<ImportedRecordDoc> {
  assertCanEdit(user, a);
  const row = rowOf(record);
  const issues = [...validateRow(record.recordType, row), ...duplicateIssue(record.recordType, row, existingKeys(existing, record.recordType, record.id))];
  const updated: ImportedRecordDoc = {
    ...record,
    errors: issues,
    status: issues.length ? 'quarantined' : 'accepted',
    quarantineKind: issues.length ? 'validation' : null,
    quarantineReason: issues.length ? record.quarantineReason : '',
    updatedAt: nowIso(),
    updatedBy: user.id,
    updatedByName: user.name,
  };
  await getRepo().set(COLLECTIONS.importedRecords, record.id, updated);
  await logAudit(
    user,
    'record.released',
    `Revalidated ${record.recordType.toUpperCase()} record ${displayKey(record.recordType, row)}: ${issues.length ? 'still invalid' : 'accepted'}`,
    { assessmentId: a.id, entityType: 'record', entityId: record.id, details: { issues } },
  );
  return updated;
}
