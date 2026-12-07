import { useMemo, useState } from 'react';
import { parseIsoDate } from '../engine/dates';
import { columnsFor, type FieldIssue, type RecordType, type RowInput } from '../engine/importValidation';
import { methodLabel, resolveMethodVersion } from '../engine/methods';
import { errorMessage } from '../lib/util';
import { toEngineMethod } from '../services/methodRegistry';
import { RECORD_TYPE_LABELS, RecordValidationError, addManualRecord, lockedFields, orderedVariableEntries, updateRecord } from '../services/records';
import type { AssessmentDoc, ImportedRecordDoc, MethodDoc } from '../services/types';
import { useUser } from '../state/session';
import { Alert, Button, Field, Modal } from './ui';

interface VarRow {
  key: number;
  name: string;
  unit: string;
  raw: string;
}

let rowKey = 0;

export default function RecordFormModal({
  type,
  record,
  assessment,
  methods,
  records,
  onClose,
  onSaved,
}: {
  type: RecordType;
  record: ImportedRecordDoc | null;
  assessment: AssessmentDoc;
  methods: MethodDoc[];
  records: ImportedRecordDoc[];
  onClose: () => void;
  onSaved: (saved: ImportedRecordDoc) => void;
}) {
  const user = useUser();
  const columns = columnsFor(type);
  const locked = record ? lockedFields(record) : { fields: new Set<string>(), variables: new Set<string>() };
  const [fields, setFields] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const c of columns) init[c.key] = record?.fields[c.key] ?? (c.key === 'standard_lot' && !record ? assessment.standard.lotId : '');
    return init;
  });
  const [vars, setVars] = useState<VarRow[]>(() =>
    record ? orderedVariableEntries(record.variables).map(([name, v]) => ({ key: ++rowKey, name, unit: v.unit, raw: v.raw })) : [],
  );
  const [issues, setIssues] = useState<FieldIssue[]>(record?.errors ?? []);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const suggestion = useMemo(() => {
    if (type !== 'cds') return null;
    const date = parseIsoDate(fields.test_date ?? '');
    if (!fields.method_id?.trim() || !date) return null;
    const res = resolveMethodVersion(methods.map(toEngineMethod), fields.method_id, date.date);
    const version = res.ok ? res.version : res.version;
    return {
      label: version ? methodLabel(version) : null,
      message: res.ok ? null : res.message,
      inputs: version ? version.variables.filter((v) => v.kind === 'input') : [],
    };
  }, [type, fields.method_id, fields.test_date, methods]);

  const missing = suggestion?.inputs.filter((v) => !vars.some((r) => r.name === v.name)) ?? [];
  const issueFor = (key: string) => issues.filter((i) => i.field === key).map((i) => i.message).join(' ');
  const general = issues.filter((i) => !columns.some((c) => c.key === i.field) && !vars.some((v) => v.name === i.field));

  const save = async () => {
    setError(null);
    const names = vars.map((v) => v.name.trim()).filter(Boolean);
    const dup = names.find((n, i) => names.indexOf(n) !== i);
    if (dup) {
      setError(`Calculation input '${dup}' is listed twice.`);
      return;
    }
    const row: RowInput = {
      fields,
      variables: Object.fromEntries(vars.filter((v) => v.name.trim()).map((v) => [v.name.trim(), { raw: v.raw, unit: v.unit }])),
    };
    setBusy(true);
    try {
      const saved = record ? await updateRecord(user, assessment, record, row, records) : await addManualRecord(user, assessment, type, row, records);
      setIssues(saved.errors);
      onSaved(saved);
    } catch (e) {
      if (e instanceof RecordValidationError) {
        setIssues(e.issues);
        setError('Please correct the highlighted information.');
      } else setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      wide
      title={record ? `Correct ${type.toUpperCase()} record` : `Enter ${RECORD_TYPE_LABELS[type]} manually`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy}>
            {record ? 'Save and revalidate' : 'Validate and save record'}
          </Button>
        </>
      }
    >
      <div className="stack">
        {record?.source === 'csv' && record.status === 'accepted' && (
          <Alert tone="info">Values imported from the source file are locked to preserve the original data. You can add missing information only.</Alert>
        )}
        {record?.quarantineKind === 'manual' && (
          <Alert tone="warning">This record was quarantined by an analyst ({record.quarantineReason}). Saving keeps it quarantined; use Revalidate to release it.</Alert>
        )}
        {error && <Alert tone="error">{error}</Alert>}
        {general.length > 0 && (
          <Alert tone="warning" title="Validation findings">
            <ul>
              {general.map((g) => (
                <li key={g.message}>{g.message}</li>
              ))}
            </ul>
          </Alert>
        )}
        <div className="form-grid">
          {columns.map((c) => (
            <Field
              key={c.key}
              label={c.label}
              required={c.required && c.key !== 'spec_low' && c.key !== 'spec_high'}
              hint={c.description}
              error={issueFor(c.key) || undefined}
            >
              <input
                className={`input ${issueFor(c.key) ? 'invalid' : ''}`}
                value={fields[c.key] ?? ''}
                disabled={locked.fields.has(c.key)}
                placeholder={c.key === 'test_date' ? 'YYYY-MM-DD' : undefined}
                onChange={(e) => setFields((f) => ({ ...f, [c.key]: e.target.value }))}
              />
            </Field>
          ))}
        </div>

        <div>
          <div className="row between">
            <div>
              <div className="form-section-title">Calculation inputs</div>
              <div className="form-section-hint" style={{ marginBottom: 6 }}>
                Values used by the method equation, with their units (e.g. weights, peak areas, dilution factors).
              </div>
            </div>
            <Button variant="secondary" size="sm" onClick={() => setVars((l) => [...l, { key: ++rowKey, name: '', unit: '', raw: '' }])}>
              Add input
            </Button>
          </div>
          {suggestion && (
            <div className="small" style={{ marginBottom: 8 }}>
              {suggestion.label ? (
                <>
                  Method version in force on this date: <span className="strong">{suggestion.label}</span>
                  {suggestion.message && <span className="error-text"> ({suggestion.message})</span>}
                  {missing.length > 0 && (
                    <>
                      {' '}
                      · required inputs not yet entered:{' '}
                      {missing.map((v) => (
                        <Button key={v.name} variant="ghost" size="sm" onClick={() => setVars((l) => [...l, { key: ++rowKey, name: v.name, unit: v.unit, raw: '' }])}>
                          + {v.name} [{v.unit}]
                        </Button>
                      ))}
                    </>
                  )}
                </>
              ) : (
                <span className="muted">{suggestion.message}</span>
              )}
            </div>
          )}
          {vars.length === 0 ? (
            <div className="muted small">No calculation inputs entered.</div>
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Input name</th>
                  <th>Unit</th>
                  <th>Value</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {vars.map((v) => {
                  const isLocked = locked.variables.has(v.name);
                  const err = issueFor(v.name);
                  return (
                    <tr key={v.key}>
                      <td>
                        <input
                          className="input mono"
                          aria-label="Input name"
                          value={v.name}
                          disabled={isLocked}
                          onChange={(e) => setVars((l) => l.map((x) => (x.key === v.key ? { ...x, name: e.target.value } : x)))}
                        />
                      </td>
                      <td>
                        <input
                          className="input"
                          aria-label={`Unit of ${v.name || "new input"}`}
                          value={v.unit}
                          disabled={isLocked}
                          onChange={(e) => setVars((l) => l.map((x) => (x.key === v.key ? { ...x, unit: e.target.value } : x)))}
                        />
                      </td>
                      <td>
                        <input
                          className={`input ${err ? 'invalid' : ''}`}
                          aria-label={`Value of ${v.name || "new input"}`}
                          value={v.raw}
                          disabled={isLocked}
                          onChange={(e) => setVars((l) => l.map((x) => (x.key === v.key ? { ...x, raw: e.target.value } : x)))}
                        />
                        {err && <div className="error-text">{err}</div>}
                      </td>
                      <td className="right">
                        {!isLocked && (
                          <Button variant="ghost" size="sm" onClick={() => setVars((l) => l.filter((x) => x.key !== v.key))}>
                            Remove
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </Modal>
  );
}
