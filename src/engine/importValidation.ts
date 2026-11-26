import { parseIsoDate } from './dates';
import type { CdsRecord, LimsRecord, VariableValue } from './types';

/**
 * Structural validation of laboratory data supplied by CSV upload or manual
 * entry. Invalid rows are quarantined with their reasons; nothing is dropped.
 *
 * MVP v1 export formats (header names are case-insensitive):
 *  - CDS test results: test_id, sample_id, test_date, method_id, standard_lot,
 *    reported_result, result_unit, plus calculation-input columns written as
 *    `name [unit]`, e.g. `W_std [mg]`.
 *  - LIMS samples: sample_id, batch_id, product, spec_version, spec_low,
 *    spec_high, spec_unit, optional batch_status, plus optional `name [unit]`
 *    calculation-input columns (e.g. label claim).
 */

export type RecordType = 'cds' | 'lims';

export interface ColumnDef {
  key: string;
  label: string;
  required: boolean;
  description: string;
}

export const CDS_COLUMNS: ColumnDef[] = [
  { key: 'test_id', label: 'Test ID', required: true, description: 'Unique identifier of the test result' },
  { key: 'sample_id', label: 'Sample ID', required: true, description: 'Sample identifier; links the test to the LIMS export' },
  { key: 'test_date', label: 'Test date', required: true, description: 'Date of analysis, YYYY-MM-DD (time optional)' },
  { key: 'method_id', label: 'Method ID', required: true, description: 'Method identifier as held in the calculation method registry' },
  { key: 'standard_lot', label: 'Reference-standard lot', required: true, description: 'Lot of the reference standard used in the test' },
  { key: 'reported_result', label: 'Reported result', required: true, description: 'Original reported result (numeric, never overwritten)' },
  { key: 'result_unit', label: 'Result unit', required: true, description: 'Unit of the reported result, e.g. %' },
];

export const LIMS_COLUMNS: ColumnDef[] = [
  { key: 'sample_id', label: 'Sample ID', required: true, description: 'Sample identifier (unique)' },
  { key: 'batch_id', label: 'Batch ID', required: true, description: 'Batch the sample belongs to' },
  { key: 'product', label: 'Product', required: true, description: 'Product name or code' },
  { key: 'spec_version', label: 'Specification version', required: true, description: 'Version of the specification applied' },
  { key: 'spec_low', label: 'Lower limit', required: true, description: 'Lower specification limit (leave blank if none)' },
  { key: 'spec_high', label: 'Upper limit', required: true, description: 'Upper specification limit (leave blank if none)' },
  { key: 'spec_unit', label: 'Specification unit', required: true, description: 'Unit of the specification limits' },
  { key: 'batch_status', label: 'Batch status', required: false, description: 'Batch status, e.g. Released (optional)' },
];

export const columnsFor = (type: RecordType): ColumnDef[] => (type === 'cds' ? CDS_COLUMNS : LIMS_COLUMNS);

export const VARIABLE_HEADER_RE = /^([A-Za-z_][A-Za-z0-9_]*)\s*\[([^\]]*)\]$/;
export const IDENTIFIER_RE = /^[A-Za-z_][A-Za-z0-9_]*$/;

export interface HeaderInfo {
  index: number;
  raw: string;
  kind: 'core' | 'variable' | 'ignored';
  key: string;
  unit: string;
}

export interface HeaderAnalysis {
  headers: HeaderInfo[];
  missingColumns: string[];
  duplicateColumns: string[];
  warnings: string[];
}

const normKey = (h: string): string => h.trim().toLowerCase().replace(/[\s-]+/g, '_');

export function analyseHeaders(type: RecordType, raw: string[]): HeaderAnalysis {
  const defs = columnsFor(type);
  const coreKeys = new Set(defs.map((d) => d.key));
  const seen = new Set<string>();
  const duplicateColumns: string[] = [];
  const warnings: string[] = [];
  const headers: HeaderInfo[] = raw.map((h, index) => {
    const text = (h ?? '').trim();
    const nk = normKey(text);
    if (coreKeys.has(nk)) {
      if (seen.has(nk)) duplicateColumns.push(text);
      seen.add(nk);
      return { index, raw: text, kind: 'core', key: nk, unit: '' };
    }
    const m = VARIABLE_HEADER_RE.exec(text);
    if (m) {
      const name = m[1];
      if (coreKeys.has(name.toLowerCase())) {
        warnings.push(`Column '${text}' uses the name of a core field and is not used as a calculation input.`);
        return { index, raw: text, kind: 'ignored', key: '', unit: '' };
      }
      const key = `var:${name}`;
      if (seen.has(key)) duplicateColumns.push(text);
      seen.add(key);
      if (!m[2].trim()) warnings.push(`Column '${text}' has no unit; rows with a value in this column are quarantined.`);
      return { index, raw: text, kind: 'variable', key: name, unit: m[2].trim() };
    }
    warnings.push(
      text
        ? `Column '${text}' is not a recognised field or a 'name [unit]' input column; it is kept in the original row but not used.`
        : `Column ${index + 1} has no header; it is kept in the original row but not used.`,
    );
    return { index, raw: text, kind: 'ignored', key: '', unit: '' };
  });
  const missingColumns = defs
    .filter((d) => d.required && !headers.some((h) => h.kind === 'core' && h.key === d.key))
    .map((d) => d.key);
  return { headers, missingColumns, duplicateColumns, warnings };
}

export interface VariableRaw {
  raw: string;
  unit: string;
}

/** A row in editable form: core field strings plus calculation-input strings. */
export interface RowInput {
  fields: Record<string, string>;
  variables: Record<string, VariableRaw>;
}

export interface FieldIssue {
  field: string;
  message: string;
}

export function rowFromCells(analysis: HeaderAnalysis, cells: string[]): RowInput {
  const fields: Record<string, string> = {};
  const variables: Record<string, VariableRaw> = {};
  for (const h of analysis.headers) {
    const value = (cells[h.index] ?? '').trim();
    if (h.kind === 'core') fields[h.key] = value;
    else if (h.kind === 'variable') variables[h.key] = { raw: value, unit: h.unit };
  }
  return { fields, variables };
}

const NUM_RE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

export function parseNumber(raw: string): number | null {
  const s = (raw ?? '').trim();
  if (!NUM_RE.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function numberProblem(raw: string): string {
  if (/^[+-]?\d+,\d+$/.test(raw.trim())) return `'${raw}' uses a decimal comma; use a decimal point`;
  return `'${raw}' is not a valid number`;
}

function requireText(row: RowInput, key: string, label: string, issues: FieldIssue[]): void {
  if (!(row.fields[key] ?? '').trim()) issues.push({ field: key, message: `${label} is required` });
}

function validateVariables(row: RowInput, issues: FieldIssue[]): void {
  for (const [name, v] of Object.entries(row.variables)) {
    if (!IDENTIFIER_RE.test(name)) {
      issues.push({ field: name, message: `Input name '${name}' must start with a letter or underscore and contain only letters, digits and underscores` });
      continue;
    }
    if (v.raw.trim() && parseNumber(v.raw) === null) {
      issues.push({ field: name, message: `${name}: ${numberProblem(v.raw)}` });
    }
    if (v.raw.trim() && !v.unit.trim()) {
      issues.push({ field: name, message: `${name}: unit is missing; name the column "${name} [unit]" (use [1] for dimensionless).` });
    }
  }
}

export function validateCdsRow(row: RowInput): FieldIssue[] {
  const issues: FieldIssue[] = [];
  requireText(row, 'test_id', 'Test ID', issues);
  requireText(row, 'sample_id', 'Sample ID', issues);
  requireText(row, 'method_id', 'Method ID', issues);
  requireText(row, 'standard_lot', 'Reference-standard lot', issues);
  requireText(row, 'result_unit', 'Result unit', issues);
  const date = (row.fields.test_date ?? '').trim();
  if (!date) issues.push({ field: 'test_date', message: 'Test date is required' });
  else if (!parseIsoDate(date)) {
    issues.push({ field: 'test_date', message: `Test date '${date}' is not a valid ISO 8601 date (use YYYY-MM-DD)` });
  }
  const result = (row.fields.reported_result ?? '').trim();
  if (!result) issues.push({ field: 'reported_result', message: 'Reported result is required' });
  else if (parseNumber(result) === null) {
    issues.push({ field: 'reported_result', message: `Reported result: ${numberProblem(result)}` });
  }
  validateVariables(row, issues);
  return issues;
}

export function validateLimsRow(row: RowInput): FieldIssue[] {
  const issues: FieldIssue[] = [];
  requireText(row, 'sample_id', 'Sample ID', issues);
  requireText(row, 'batch_id', 'Batch ID', issues);
  requireText(row, 'product', 'Product', issues);
  requireText(row, 'spec_version', 'Specification version', issues);
  requireText(row, 'spec_unit', 'Specification unit', issues);
  const lowRaw = (row.fields.spec_low ?? '').trim();
  const highRaw = (row.fields.spec_high ?? '').trim();
  const low = lowRaw ? parseNumber(lowRaw) : null;
  const high = highRaw ? parseNumber(highRaw) : null;
  if (lowRaw && low === null) issues.push({ field: 'spec_low', message: `Lower limit: ${numberProblem(lowRaw)}` });
  if (highRaw && high === null) issues.push({ field: 'spec_high', message: `Upper limit: ${numberProblem(highRaw)}` });
  if (!lowRaw && !highRaw) {
    issues.push({ field: 'spec_low', message: 'At least one specification limit (lower or upper) is required' });
  }
  if (low !== null && high !== null && low > high) {
    issues.push({ field: 'spec_high', message: `Lower limit (${low}) is greater than upper limit (${high})` });
  }
  validateVariables(row, issues);
  return issues;
}

export const validateRow = (type: RecordType, row: RowInput): FieldIssue[] =>
  type === 'cds' ? validateCdsRow(row) : validateLimsRow(row);

/** Natural key used for duplicate detection. */
export const recordKey = (type: RecordType, row: RowInput): string =>
  ((type === 'cds' ? row.fields.test_id : row.fields.sample_id) ?? '').trim().toLowerCase();

function toVariables(row: RowInput): Record<string, VariableValue> {
  const out: Record<string, VariableValue> = {};
  for (const [name, v] of Object.entries(row.variables)) {
    const n = parseNumber(v.raw);
    if (n !== null) out[name] = { value: n, unit: v.unit };
  }
  return out;
}

/** Convert a validated CDS row to the engine's typed record. */
export function toCdsRecord(id: string, row: RowInput): CdsRecord {
  const parsed = parseIsoDate(row.fields.test_date ?? '');
  return {
    id,
    testId: (row.fields.test_id ?? '').trim(),
    sampleId: (row.fields.sample_id ?? '').trim(),
    testDate: parsed ? parsed.date : '',
    testTimestamp: parsed ? parsed.timestamp : '',
    methodId: (row.fields.method_id ?? '').trim(),
    standardLot: (row.fields.standard_lot ?? '').trim(),
    reportedResult: parseNumber(row.fields.reported_result ?? '') ?? NaN,
    resultUnit: (row.fields.result_unit ?? '').trim(),
    variables: toVariables(row),
  };
}

export function toLimsRecord(id: string, row: RowInput): LimsRecord {
  const low = (row.fields.spec_low ?? '').trim();
  const high = (row.fields.spec_high ?? '').trim();
  return {
    id,
    sampleId: (row.fields.sample_id ?? '').trim(),
    batchId: (row.fields.batch_id ?? '').trim(),
    product: (row.fields.product ?? '').trim(),
    specVersion: (row.fields.spec_version ?? '').trim(),
    specLow: low ? parseNumber(low) : null,
    specHigh: high ? parseNumber(high) : null,
    specUnit: (row.fields.spec_unit ?? '').trim(),
    batchStatus: (row.fields.batch_status ?? '').trim(),
    variables: toVariables(row),
  };
}

export interface FileRowResult {
  rowNumber: number;
  row: RowInput;
  cells: string[];
  errors: FieldIssue[];
}

export interface FileValidation {
  analysis: HeaderAnalysis;
  rows: FileRowResult[];
  accepted: number;
  quarantined: number;
  structuralErrors: string[];
}

/**
 * Validate a parsed CSV (first row = headers). `existingKeys` are natural keys
 * already imported into the assessment; re-imported keys are quarantined.
 */
export function validateFile(type: RecordType, table: string[][], existingKeys: Set<string>): FileValidation {
  const [headerRow = [], ...body] = table;
  const analysis = analyseHeaders(type, headerRow);
  const structuralErrors: string[] = [];
  if (!headerRow.length || headerRow.every((h) => !(h ?? '').trim())) structuralErrors.push('The file has no header row.');
  if (analysis.missingColumns.length) {
    structuralErrors.push(`Required column(s) missing: ${analysis.missingColumns.join(', ')}.`);
  }
  if (analysis.duplicateColumns.length) {
    structuralErrors.push(`Column(s) appear more than once: ${analysis.duplicateColumns.join(', ')}.`);
  }
  if (!body.length) structuralErrors.push('The file contains no data rows.');
  if (structuralErrors.length) return { analysis, rows: [], accepted: 0, quarantined: 0, structuralErrors };

  const rows: FileRowResult[] = body.map((cells, i) => {
    const row = rowFromCells(analysis, cells);
    const errors = validateRow(type, row);
    if (cells.length !== headerRow.length) {
      errors.unshift({
        field: '_row',
        message: `Row has ${cells.length} field(s) but the header has ${headerRow.length}`,
      });
    }
    return { rowNumber: i + 2, row, cells, errors };
  });

  const keyLabel = type === 'cds' ? 'test_id' : 'sample_id';
  const byKey = new Map<string, number[]>();
  rows.forEach((r) => {
    const k = recordKey(type, r.row);
    if (!k) return;
    byKey.set(k, [...(byKey.get(k) ?? []), r.rowNumber]);
  });
  rows.forEach((r) => {
    const k = recordKey(type, r.row);
    if (!k) return;
    const occurrences = byKey.get(k) ?? [];
    if (occurrences.length > 1) {
      r.errors.push({
        field: keyLabel,
        message: `Duplicate ${keyLabel} '${r.row.fields[keyLabel]}' in rows ${occurrences.join(', ')}`,
      });
    }
    if (existingKeys.has(k)) {
      r.errors.push({
        field: keyLabel,
        message: `${keyLabel} '${r.row.fields[keyLabel]}' has already been imported into this assessment`,
      });
    }
  });
  const quarantined = rows.filter((r) => r.errors.length).length;
  return { analysis, rows, accepted: rows.length - quarantined, quarantined, structuralErrors };
}

/** Header-only CSV template for the MVP export format. */
export function templateCsv(type: RecordType, variableColumns: string[] = []): string {
  return [...columnsFor(type).map((c) => c.key), ...variableColumns].join(',') + '\n';
}
