import { useMemo, useState } from 'react';
import { parseNumber } from '../engine/importValidation';
import { equationVariables, sameMethodId, validateMethodDefinition, type MethodDraft } from '../engine/methods';
import { VARIABLE_KIND_LABELS, type MethodVariable, type TieRule, type UncertaintyType, type VariableKind } from '../engine/types';
import { errorMessage } from '../lib/util';
import { MethodValidationError, createMethodVersion, nextVersion } from '../services/methodRegistry';
import type { MethodDoc } from '../services/types';
import { useUser } from '../state/session';
import { Alert, Button, Field, Modal } from './ui';

interface VarRow {
  name: string;
  kind: VariableKind;
  unit: string;
  description: string;
  value: string;
  uncertaintyType: UncertaintyType | '';
  uncertaintyValue: string;
}

const toRow = (v: MethodVariable): VarRow => ({
  name: v.name,
  kind: v.kind,
  unit: v.unit,
  description: v.description,
  value: v.value === null ? '' : String(v.value),
  uncertaintyType: v.uncertaintyType ?? '',
  uncertaintyValue: v.uncertaintyValue === null ? '' : String(v.uncertaintyValue),
});

const num = (s: string): number | null => (s.trim() ? parseNumber(s) : null);

export default function MethodFormModal({
  prefill,
  existing,
  onClose,
  onSaved,
}: {
  prefill: MethodDoc | null;
  existing: MethodDoc[];
  onClose: () => void;
  onSaved: (doc: MethodDoc) => void;
}) {
  const user = useUser();
  const [methodId, setMethodId] = useState(prefill?.methodId ?? '');
  const [methodName, setMethodName] = useState(prefill?.methodName ?? '');
  const [sourceDocument, setSourceDocument] = useState(prefill?.sourceDocument ?? '');
  const [effectiveFrom, setEffectiveFrom] = useState('');
  const [effectiveTo, setEffectiveTo] = useState('');
  const [resultUnit, setResultUnit] = useState(prefill?.resultUnit ?? '');
  const [equation, setEquation] = useState(prefill?.equation ?? '');
  const [rows, setRows] = useState<VarRow[]>(prefill ? prefill.variables.map(toRow) : []);
  const [coverageFactor, setCoverageFactor] = useState(prefill?.coverageFactor != null ? String(prefill.coverageFactor) : '');
  const [roundingMode, setRoundingMode] = useState<'decimals' | 'significant'>(prefill?.rounding.mode ?? 'decimals');
  const [roundingDigits, setRoundingDigits] = useState(prefill ? String(prefill.rounding.digits) : '');
  const [tie, setTie] = useState<TieRule>(prefill?.rounding.tie ?? 'half_up');
  const [notes, setNotes] = useState('');
  const [equationError, setEquationError] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);

  const version = useMemo(() => (methodId.trim() ? nextVersion(existing, methodId) : 1), [existing, methodId]);
  const knownIds = useMemo(() => [...new Set(existing.map((m) => m.methodId))], [existing]);

  const detect = () => {
    const parsed = equationVariables(equation);
    if (!parsed.ok) {
      setEquationError(parsed.error);
      return;
    }
    setEquationError(null);
    setRows((current) =>
      parsed.names.map(
        (name) =>
          current.find((r) => r.name === name) ?? {
            name,
            kind: 'input',
            unit: '',
            description: '',
            value: '',
            uncertaintyType: '',
            uncertaintyValue: '',
          },
      ),
    );
  };

  const updateRow = (i: number, patch: Partial<VarRow>) => setRows((list) => list.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const buildDraft = (): MethodDraft => ({
    methodId,
    methodName,
    sourceDocument,
    effectiveFrom,
    effectiveTo,
    resultUnit,
    equation,
    coverageFactor: num(coverageFactor),
    rounding: { mode: roundingMode, digits: roundingDigits.trim() ? Number(roundingDigits) : NaN, tie },
    variables: rows.map((r) => ({
      name: r.name,
      kind: r.kind,
      unit: r.unit,
      description: r.description,
      value: r.kind === 'constant' ? num(r.value) : null,
      uncertaintyType: r.kind === 'input' || r.kind === 'constant' ? (r.uncertaintyType || null) : null,
      uncertaintyValue: r.kind === 'input' || r.kind === 'constant' ? num(r.uncertaintyValue) : null,
    })),
  });

  const save = async () => {
    const draft = buildDraft();
    const found = validateMethodDefinition(draft);
    if (!rows.length) found.unshift('Enter the equation and select "Detect variables" to define its variables.');
    setErrors(found);
    if (found.length) return;
    setBusy(true);
    try {
      onSaved(await createMethodVersion(user, draft, notes));
    } catch (e) {
      setErrors(e instanceof MethodValidationError ? e.errors : [errorMessage(e)]);
    } finally {
      setBusy(false);
    }
  };

  const existingMatch = existing.find((m) => sameMethodId(m.methodId, methodId));

  return (
    <Modal
      title="Register calculation method version"
      onClose={onClose}
      wide
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={save} loading={busy}>
            Register version {version} (pending approval)
          </Button>
        </>
      }
    >
      <div className="stack">
        <Alert tone="info">
          Enter only the equation, parameters and uncertainty model from the client-approved analytical procedure. AMIE does not supply or assume scientific equations.
          Versions cannot be edited after registration; a change is registered as a new version and must be approved by a Reviewer / Approver before use.
        </Alert>
        {errors.length > 0 && (
          <Alert tone="error" title="The method version cannot be registered yet">
            <ul>
              {errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          </Alert>
        )}
        <div className="form-grid">
          <Field label="Method ID" htmlFor="method-id" required hint={existingMatch ? `Existing method: this will be version ${version}.` : 'New method: this will be version 1.'}>
            <input id="method-id" className="input mono" list="method-ids" value={methodId} onChange={(e) => setMethodId(e.target.value)} placeholder="e.g. HPLC-ASSAY-001" />
            <datalist id="method-ids">
              {knownIds.map((id) => (
                <option key={id} value={id} />
              ))}
            </datalist>
          </Field>
          <Field label="Method name" required>
            <input className="input" value={methodName} onChange={(e) => setMethodName(e.target.value)} />
          </Field>
          <Field label="Source document (approved procedure)" required hint="e.g. STP-045 revision 3">
            <input className="input" value={sourceDocument} onChange={(e) => setSourceDocument(e.target.value)} />
          </Field>
          <Field label="Result unit" required hint="Unit of the calculated result, e.g. %">
            <input className="input" value={resultUnit} onChange={(e) => setResultUnit(e.target.value)} />
          </Field>
          <Field label="Effective from" required hint="Supersedes earlier versions from this date.">
            <input className="input" type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
          </Field>
          <Field label="Effective to (optional)">
            <input className="input" type="date" value={effectiveTo} onChange={(e) => setEffectiveTo(e.target.value)} />
          </Field>
          <Field
            htmlFor="method-equation"
            label="Equation"
            required
            className="span-2"
            error={equationError ?? undefined}
            hint="Use variable names with + - * / ^ and parentheses; functions sqrt, ln, log10, exp, abs. Exactly one variable must be the reference-standard potency."
          >
            <div className="row" style={{ flexWrap: 'nowrap' }}>
              <input id="method-equation" className="input mono" value={equation} onChange={(e) => setEquation(e.target.value)} onBlur={detect} placeholder="result = …" />
              <Button variant="secondary" onClick={detect}>
                Detect variables
              </Button>
            </div>
          </Field>
        </div>

        {rows.length > 0 && (
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Variable</th>
                  <th>Role</th>
                  <th>Unit</th>
                  <th>Description</th>
                  <th>Approved value</th>
                  <th>Uncertainty type</th>
                  <th>Standard uncertainty</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => {
                  const needsU = r.kind === 'input' || r.kind === 'constant';
                  return (
                    <tr key={r.name}>
                      <td className="mono strong">{r.name}</td>
                      <td>
                        <select className="select var-role" aria-label={`Role of ${r.name}`} value={r.kind} onChange={(e) => updateRow(i, { kind: e.target.value as VariableKind })}>
                          {Object.entries(VARIABLE_KIND_LABELS).map(([k, label]) => (
                            <option key={k} value={k}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td style={{ minWidth: 90 }}>
                        <input className="input" aria-label={`Unit of ${r.name}`} value={r.unit} onChange={(e) => updateRow(i, { unit: e.target.value })} placeholder="mg" />
                      </td>
                      <td style={{ minWidth: 150 }}>
                        <input className="input" aria-label={`Description of ${r.name}`} value={r.description} onChange={(e) => updateRow(i, { description: e.target.value })} />
                      </td>
                      <td style={{ minWidth: 100 }}>
                        {r.kind === 'constant' ? (
                          <input className="input" aria-label={`Approved value of ${r.name}`} value={r.value} onChange={(e) => updateRow(i, { value: e.target.value })} />
                        ) : (
                          <span className="muted small">{r.kind === 'input' ? 'From each record' : 'From the assessment'}</span>
                        )}
                      </td>
                      <td style={{ minWidth: 130 }}>
                        {needsU ? (
                          <select className="select" aria-label={`Uncertainty type of ${r.name}`} value={r.uncertaintyType} onChange={(e) => updateRow(i, { uncertaintyType: e.target.value as UncertaintyType | '' })}>
                            <option value="">Select</option>
                            <option value="absolute">Absolute ({r.unit || 'unit'})</option>
                            <option value="relative">Relative (% of value)</option>
                          </select>
                        ) : (
                          <span className="muted small">{r.kind === 'potency' ? 'Certificate of corrected value' : 'Exact'}</span>
                        )}
                      </td>
                      <td style={{ minWidth: 100 }}>
                        {needsU ? <input className="input" aria-label={`Standard uncertainty of ${r.name}`} value={r.uncertaintyValue} onChange={(e) => updateRow(i, { uncertaintyValue: e.target.value })} /> : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="form-grid">
          <Field label="Coverage factor k (corrected result)" required hint="Used for the expanded uncertainty U = k · u(c).">
            <input className="input" value={coverageFactor} onChange={(e) => setCoverageFactor(e.target.value)} />
          </Field>
          <Field label="Rounding rule" required hint="Enter the number of decimal places or significant figures (0–10). Applied to reported, recalculated and corrected results.">
            <div className="row" style={{ flexWrap: 'nowrap' }}>
              <input className="input" aria-label="Rounding digits" style={{ width: 70 }} value={roundingDigits} onChange={(e) => setRoundingDigits(e.target.value)} inputMode="numeric" />
              <select className="select" aria-label="Rounding mode" value={roundingMode} onChange={(e) => setRoundingMode(e.target.value as 'decimals' | 'significant')}>
                <option value="decimals">decimal places</option>
                <option value="significant">significant figures</option>
              </select>
              <select className="select" aria-label="Rounding tie rule" value={tie} onChange={(e) => setTie(e.target.value as TieRule)}>
                <option value="half_up">round half up</option>
                <option value="half_even">round half to even</option>
              </select>
            </div>
          </Field>
          <Field label="Notes (optional)" className="span-2">
            <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Reason for this version" />
          </Field>
        </div>
      </div>
    </Modal>
  );
}
