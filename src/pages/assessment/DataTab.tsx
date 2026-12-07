import { useMemo, useRef, useState } from 'react';
import RecordFormModal from '../../components/RecordFormModal';
import { Alert, Badge, Button, Card, EmptyState, Field, Modal } from '../../components/ui';
import { CDS_COLUMNS, LIMS_COLUMNS, columnsFor, templateCsv, validateFile, type FileValidation, type RecordType } from '../../engine/importValidation';
import { errorMessage, formatDateTime } from '../../lib/util';
import {
  RECORD_TYPE_LABELS,
  displayKey,
  existingKeys,
  importCsv,
  orderedVariableEntries,
  parseCsvText,
  quarantineRecord,
  releaseRecord,
  rowOf,
  type CsvFileInput,
} from '../../services/records';
import { loadFile } from '../../services/files';
import type { ImportedRecordDoc } from '../../services/types';
import { useUser } from '../../state/session';
import { useToast } from '../../state/toast';
import type { TabProps } from '../AssessmentPage';

const MAX_FILE_BYTES = 10 * 1024 * 1024;

/** Read a file copy back from Firestore (checksum verified) and download it. */
export function useStoredFileDownload(): (fileId: string, fileName: string) => Promise<void> {
  const toast = useToast();
  return async (fileId, fileName) => {
    try {
      const { blob } = await loadFile(fileId);
      downloadBlob(blob, fileName);
    } catch (e) {
      toast.error(errorMessage(e));
    }
  };
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function sourceText(r: ImportedRecordDoc): string {
  return r.source === 'csv' ? `${r.fileName ?? 'CSV'} · row ${r.rowNumber}` : 'Manual entry';
}

function variablesText(r: ImportedRecordDoc): string {
  const entries = orderedVariableEntries(r.variables).filter(([, v]) => v.raw.trim());
  return entries.length ? entries.map(([k, v]) => `${k} = ${v.raw} ${v.unit}`).join(', ') : '-';
}

export default function DataTab({ ws }: TabProps) {
  const user = useUser();
  const toast = useToast();
  const downloadStored = useStoredFileDownload();
  const a = ws.assessment;
  const [type, setType] = useState<RecordType>('cds');
  const [filter, setFilter] = useState<'all' | 'accepted' | 'quarantined'>('all');
  const [preview, setPreview] = useState<{ type: RecordType; file: CsvFileInput; validation: FileValidation } | null>(null);
  const [importing, setImporting] = useState(false);
  const [editing, setEditing] = useState<{ type: RecordType; record: ImportedRecordDoc | null } | null>(null);
  const [quarantining, setQuarantining] = useState<ImportedRecordDoc | null>(null);
  const [reason, setReason] = useState('');
  const [original, setOriginal] = useState<ImportedRecordDoc | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [limit, setLimit] = useState(100);
  const cdsInput = useRef<HTMLInputElement>(null);
  const limsInput = useRef<HTMLInputElement>(null);

  const ofType = ws.records.filter((r) => r.recordType === type);
  const shown = ofType.filter((r) => filter === 'all' || r.status === filter);
  const count = (t: RecordType, s: 'accepted' | 'quarantined') => ws.records.filter((r) => r.recordType === t && r.status === s).length;

  const inputColumns = useMemo(() => {
    const cols = new Map<string, string>();
    for (const m of ws.methods) {
      if (m.status === 'rejected') continue;
      for (const v of m.variables) if (v.kind === 'input') cols.set(`${v.name} [${v.unit}]`, v.name);
    }
    return [...cols.keys()].sort();
  }, [ws.methods]);

  const onFile = async (t: RecordType, file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      toast.error('The file is larger than 10 MB. Split it into smaller exports.');
      return;
    }
    try {
      const text = await file.text();
      const table = parseCsvText(text);
      const validation = validateFile(t, table, existingKeys(ws.records, t));
      setPreview({ type: t, file: { name: file.name, size: file.size, text }, validation });
    } catch (e) {
      toast.error(`The file could not be read: ${errorMessage(e)}`);
    }
  };

  const confirmImport = async () => {
    if (!preview) return;
    setImporting(true);
    try {
      const { upload, storageWarning } = await importCsv(user, a, preview.type, preview.file, preview.validation);
      toast.success(`${upload.fileName}: ${upload.accepted} record(s) accepted, ${upload.quarantined} quarantined.`);
      if (storageWarning) toast.warning(`The records were saved, but the copy of the CSV file could not be saved: ${storageWarning}`);
      setPreview(null);
      setType(preview.type);
      await ws.reload();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setImporting(false);
    }
  };

  const doQuarantine = async () => {
    if (!quarantining) return;
    setBusyId(quarantining.id);
    try {
      await quarantineRecord(user, a, quarantining, reason);
      toast.success('Record quarantined and excluded from the assessment.');
      setQuarantining(null);
      setReason('');
      await ws.reload();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusyId(null);
    }
  };

  const revalidate = async (r: ImportedRecordDoc) => {
    setBusyId(r.id);
    try {
      const updated = await releaseRecord(user, a, r, ws.records);
      if (updated.status === 'accepted') toast.success('Record revalidated and accepted.');
      else toast.warning(`Record is still invalid: ${updated.errors.map((e) => e.message).join('; ')}`);
      await ws.reload();
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusyId(null);
    }
  };

  const importCard = (t: RecordType) => (
    <Card
      title={RECORD_TYPE_LABELS[t]}
      subtitle={`${count(t, 'accepted')} accepted · ${count(t, 'quarantined')} quarantined`}
      actions={
        <Button
          variant="ghost"
          size="sm"
          onClick={() => downloadBlob(new Blob([templateCsv(t, t === 'cds' ? inputColumns : [])], { type: 'text/csv' }), `amie_${t}_template.csv`)}
        >
          Download CSV template
        </Button>
      }
    >
      <div className="stack-sm">
        <div className="small muted">
          Required columns:{' '}
          {(t === 'cds' ? CDS_COLUMNS : LIMS_COLUMNS)
            .filter((c) => c.required)
            .map((c) => c.key)
            .join(', ')}
          {t === 'cds' ? '. Calculation inputs as extra columns named "name [unit]", e.g. W_std [mg].' : '. Optional: batch_status and "name [unit]" input columns.'}
        </div>
        {ws.canEdit ? (
          <div className="row">
            <input
              ref={t === 'cds' ? cdsInput : limsInput}
              aria-label={`${t.toUpperCase()} CSV file`}
              type="file"
              accept=".csv,text/csv"
              style={{ display: 'none' }}
              onChange={(e) => {
                void onFile(t, e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <Button onClick={() => (t === 'cds' ? cdsInput : limsInput).current?.click()}>Upload CSV</Button>
            <Button variant="secondary" onClick={() => setEditing({ type: t, record: null })}>
              Enter manually
            </Button>
          </div>
        ) : (
          <div className="small muted">Data entry is closed for this assessment ({a.status === 'signed_off' ? 'signed off' : a.status === 'awaiting_review' ? 'awaiting review' : 'read only'}).</div>
        )}
      </div>
    </Card>
  );

  return (
    <div className="stack">
      <div className="grid grid-2">
        {importCard('cds')}
        {importCard('lims')}
      </div>

      {preview && (
        <Card
          title={`Preview: ${preview.file.name}`}
          subtitle={`${RECORD_TYPE_LABELS[preview.type]} · ${preview.validation.rows.length} data row(s)`}
          actions={
            <>
              <Button variant="secondary" onClick={() => setPreview(null)} disabled={importing}>
                Cancel
              </Button>
              <Button onClick={confirmImport} loading={importing} disabled={preview.validation.structuralErrors.length > 0}>
                Import {preview.validation.rows.length} row(s)
              </Button>
            </>
          }
        >
          <div className="stack">
            {preview.validation.structuralErrors.length > 0 ? (
              <Alert tone="error" title="This file cannot be imported">
                <ul>
                  {preview.validation.structuralErrors.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
                Expected columns: {columnsFor(preview.type).map((c) => c.key).join(', ')}.
              </Alert>
            ) : (
              <Alert tone={preview.validation.quarantined ? 'warning' : 'success'}>
                {preview.validation.accepted} row(s) will be accepted and {preview.validation.quarantined} quarantined with their reasons. Quarantined rows are saved for correction and are never used in calculations.
              </Alert>
            )}
            {preview.validation.analysis.warnings.length > 0 && (
              <Alert tone="info" title="Column notes">
                <ul>
                  {preview.validation.analysis.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </Alert>
            )}
            {preview.validation.rows.length > 0 && (
              <div className="preview-table">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Row</th>
                      <th>Status</th>
                      {preview.validation.analysis.headers.map((h) => (
                        <th key={h.index}>{h.raw || `Column ${h.index + 1}`}</th>
                      ))}
                      <th>Validation findings</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.validation.rows.slice(0, 200).map((r) => (
                      <tr key={r.rowNumber}>
                        <td>{r.rowNumber}</td>
                        <td>{r.errors.length ? <Badge tone="red">Quarantine</Badge> : <Badge tone="green">Accept</Badge>}</td>
                        {preview.validation.analysis.headers.map((h) => (
                          <td key={h.index} className="nowrap">
                            {r.cells[h.index] ?? ''}
                          </td>
                        ))}
                        <td className="small" style={{ minWidth: 260 }}>
                          {r.errors.map((e) => e.message).join('; ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {preview.validation.rows.length > 200 && <div className="small muted">Showing the first 200 of {preview.validation.rows.length} rows.</div>}
          </div>
        </Card>
      )}

      <Card
        title="Imported records"
        subtitle="Validated records saved in Firebase. Original rows are preserved exactly as imported."
        actions={
          <>
            <div className="segmented">
              <button type="button" className={type === 'cds' ? 'active' : ''} onClick={() => setType('cds')}>
                CDS ({ws.records.filter((r) => r.recordType === 'cds').length})
              </button>
              <button type="button" className={type === 'lims' ? 'active' : ''} onClick={() => setType('lims')}>
                LIMS ({ws.records.filter((r) => r.recordType === 'lims').length})
              </button>
            </div>
            <select
              className="select"
              aria-label="Filter records by status"
              style={{ width: 150 }}
              value={filter}
              onChange={(e) => setFilter(e.target.value as typeof filter)}
            >
              <option value="all">All statuses</option>
              <option value="accepted">Accepted</option>
              <option value="quarantined">Quarantined</option>
            </select>
          </>
        }
        flush
      >
        {shown.length === 0 ? (
          <EmptyState title={ofType.length ? 'No records match the filter' : `No ${RECORD_TYPE_LABELS[type]} yet`}>
            {!ofType.length && 'Upload a CSV export or enter records manually.'}
          </EmptyState>
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                {type === 'cds' ? (
                  <tr>
                    <th>Status</th>
                    <th>Test ID</th>
                    <th>Sample</th>
                    <th>Test date</th>
                    <th>Method</th>
                    <th>Lot</th>
                    <th className="num">Reported</th>
                    <th>Calculation inputs</th>
                    <th>Source</th>
                    <th>Findings</th>
                    <th />
                  </tr>
                ) : (
                  <tr>
                    <th>Status</th>
                    <th>Sample</th>
                    <th>Batch</th>
                    <th>Product</th>
                    <th>Specification</th>
                    <th>Batch status</th>
                    <th>Calculation inputs</th>
                    <th>Source</th>
                    <th>Findings</th>
                    <th />
                  </tr>
                )}
              </thead>
              <tbody>
                {shown.slice(0, limit).map((r) => {
                  const f = r.fields;
                  const findings = [r.quarantineReason ? `Quarantined by analyst: ${r.quarantineReason}` : '', ...r.errors.map((e) => e.message)].filter(Boolean);
                  return (
                    <tr key={r.id}>
                      <td>{r.status === 'accepted' ? <Badge tone="green">Accepted</Badge> : <Badge tone="red">Quarantined</Badge>}</td>
                      {type === 'cds' ? (
                        <>
                          <td className="mono strong">{f.test_id || '-'}</td>
                          <td className="id">{f.sample_id || '-'}</td>
                          <td className="nowrap">{f.test_date || '-'}</td>
                          <td className="mono small">{f.method_id || '-'}</td>
                          <td className="mono small">{f.standard_lot || '-'}</td>
                          <td className="num">
                            {f.reported_result || '-'} {f.result_unit}
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="mono strong">{f.sample_id || '-'}</td>
                          <td className="id">{f.batch_id || '-'}</td>
                          <td>{f.product || '-'}</td>
                          <td className="nowrap small">
                            {f.spec_low || '-'} to {f.spec_high || '-'} {f.spec_unit}
                            <div className="muted">{f.spec_version}</div>
                          </td>
                          <td>{f.batch_status || '-'}</td>
                        </>
                      )}
                      <td className="small mono wrap-anywhere" style={{ minWidth: 190, maxWidth: 260 }}>
                        {variablesText(r)}
                      </td>
                      <td className="small nowrap">{sourceText(r)}</td>
                      <td className="small" style={{ minWidth: 200, color: findings.length ? 'var(--red-600)' : undefined }}>
                        {findings.join('; ') || <span className="muted">None</span>}
                      </td>
                      <td className="nowrap right">
                        <Button variant="ghost" size="sm" onClick={() => setOriginal(r)}>
                          Original
                        </Button>
                        {ws.canEdit && (
                          <>
                            <Button variant="ghost" size="sm" onClick={() => setEditing({ type: r.recordType, record: r })}>
                              {r.status === 'quarantined' ? 'Fix' : 'Edit'}
                            </Button>
                            {r.status === 'accepted' ? (
                              <Button variant="ghost" size="sm" onClick={() => setQuarantining(r)}>
                                Quarantine
                              </Button>
                            ) : (
                              <Button variant="ghost" size="sm" loading={busyId === r.id} onClick={() => revalidate(r)}>
                                Revalidate
                              </Button>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {shown.length > limit && (
              <div className="card-body">
                <Button variant="secondary" size="sm" onClick={() => setLimit((l) => l + 200)}>
                  Show more ({shown.length - limit} remaining)
                </Button>
              </div>
            )}
          </div>
        )}
      </Card>

      <Card title="Uploaded files" subtitle="File references stored with the assessment" flush>
        {a.uploads.length === 0 ? (
          <EmptyState title="No files uploaded" />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>File</th>
                  <th>Type</th>
                  <th className="num">Rows</th>
                  <th className="num">Accepted</th>
                  <th className="num">Quarantined</th>
                  <th>SHA-256</th>
                  <th>Uploaded</th>
                  <th>Column notes</th>
                  <th>File copy</th>
                </tr>
              </thead>
              <tbody>
                {[...a.uploads].reverse().map((u) => (
                  <tr key={u.uploadId}>
                    <td className="strong">{u.fileName}</td>
                    <td>{u.recordType.toUpperCase()}</td>
                    <td className="num">{u.rows}</td>
                    <td className="num">{u.accepted}</td>
                    <td className="num">{u.quarantined}</td>
                    <td className="mono small" title={u.sha256}>
                      {u.sha256.slice(0, 12)}…
                    </td>
                    <td className="small nowrap">
                      {formatDateTime(u.uploadedAt)}
                      <div className="muted">{u.uploadedByName}</div>
                    </td>
                    <td className="small" style={{ minWidth: 200 }}>
                      {(u.warnings ?? []).length ? (u.warnings ?? []).join(' ') : <span className="muted">None</span>}
                    </td>
                    <td className="small">
                      {u.fileId ? (
                        <Button variant="ghost" size="sm" onClick={() => void downloadStored(u.fileId!, u.fileName)}>
                          Download
                        </Button>
                      ) : (
                        <span className="error-text">Not saved: {u.storageError}</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {editing && (
        <RecordFormModal
          type={editing.type}
          record={editing.record}
          assessment={a}
          methods={ws.methods}
          records={ws.records}
          onClose={() => setEditing(null)}
          onSaved={async (saved) => {
            if (saved.status === 'accepted') toast.success(`Record ${displayKey(saved.recordType, rowOf(saved))} saved and accepted.`);
            else toast.warning(`Record saved but still quarantined: ${saved.errors.map((e) => e.message).join('; ') || saved.quarantineReason}`);
            setEditing(null);
            await ws.reload();
          }}
        />
      )}
      {quarantining && (
        <Modal
          title="Quarantine record"
          onClose={() => setQuarantining(null)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setQuarantining(null)}>
                Cancel
              </Button>
              <Button variant="danger" onClick={doQuarantine} loading={busyId === quarantining.id} disabled={!reason.trim()}>
                Quarantine record
              </Button>
            </>
          }
        >
          <div className="stack">
            <div className="small">
              Quarantined records are excluded from tracing and calculations and are listed in the evidence report. The record is kept, never deleted.
            </div>
            <Field label="Reason" required>
              <textarea className="textarea" value={reason} onChange={(e) => setReason(e.target.value)} />
            </Field>
          </div>
        </Modal>
      )}
      {original && (
        <Modal title={`Original row: ${sourceText(original)}`} onClose={() => setOriginal(null)}>
          <table className="table">
            <tbody>
              {original.originalRow.map((c, i) => (
                <tr key={`${c.column}-${i}`}>
                  <th style={{ width: '40%' }}>{c.column}</th>
                  <td className="mono">{c.value || <span className="muted">(blank)</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="small muted mt-8">
            Imported {formatDateTime(original.createdAt)} by {original.createdByName}
            {original.editCount ? ` · corrected ${original.editCount} time(s), last by ${original.updatedByName}` : ''}
          </div>
        </Modal>
      )}
    </div>
  );
}
