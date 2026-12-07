import { useState, type FormEvent } from 'react';
import { localIsoToday } from '../engine/dates';
import { CORRECTION_APPROVAL_LABELS, ISSUE_TYPE_LABELS, type CorrectionApproval, type IssueType } from '../engine/types';
import { errorMessage } from '../lib/util';
import { validateAssessmentForm, type AssessmentForm, type FormErrors } from '../services/assessments';
import { Alert, Button, Field } from './ui';

export default function AssessmentFormFields({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: AssessmentForm;
  submitLabel: string;
  onSubmit: (form: AssessmentForm) => Promise<void>;
  onCancel?: () => void;
}) {
  const [form, setForm] = useState<AssessmentForm>(initial);
  const [errors, setErrors] = useState<FormErrors<AssessmentForm>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const set = <K extends keyof AssessmentForm>(key: K, value: AssessmentForm[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };
  const text = (key: keyof AssessmentForm, label: string, opts: { required?: boolean; hint?: string; type?: string; placeholder?: string; span?: boolean; max?: string } = {}) => (
    <Field label={label} htmlFor={key} error={errors[key]} hint={opts.hint} required={opts.required} className={opts.span ? 'span-2' : ''}>
      <input
        id={key}
        type={opts.type ?? 'text'}
        className={`input ${errors[key] ? 'invalid' : ''}`}
        value={String(form[key])}
        placeholder={opts.placeholder}
        max={opts.max}
        onChange={(e) => set(key, e.target.value as never)}
      />
    </Field>
  );

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const found = validateAssessmentForm(form);
    setErrors(found);
    if (Object.keys(found).length) {
      setError('Please correct the highlighted fields.');
      return;
    }
    setBusy(true);
    try {
      await onSubmit(form);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} noValidate className="stack">
      {error && <Alert tone="error">{error}</Alert>}

      <div className="form-section">
        <div className="form-section-title">Assessment</div>
        <div className="form-section-hint">Describe the reference-standard issue being assessed.</div>
        <div className="form-grid">
          {text('title', 'Assessment title', { required: true, span: true, placeholder: 'e.g. Potency re-assignment of working standard lot WS-2291' })}
          <Field label="Issue type" htmlFor="issueType" error={errors.issueType} required hint="Quantitative reconstruction in this release covers potency re-assignment only.">
            <select id="issueType" className={`select ${errors.issueType ? 'invalid' : ''}`} value={form.issueType} onChange={(e) => set('issueType', e.target.value as IssueType)}>
              <option value="">Select the issue type</option>
              {Object.entries(ISSUE_TYPE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
          {text('discoveredDate', 'Date the issue was identified', { required: true, type: 'date', max: localIsoToday() })}
          <Field label="Issue details" htmlFor="issueDescription" error={errors.issueDescription} required className="span-2">
            <textarea
              id="issueDescription"
              className={`textarea ${errors.issueDescription ? 'invalid' : ''}`}
              value={form.issueDescription}
              onChange={(e) => set('issueDescription', e.target.value)}
              placeholder="What was found, by whom, and the reference to the deviation or change record."
            />
          </Field>
        </div>
      </div>

      <div className="form-section">
        <div className="form-section-title">Affected reference standard</div>
        <div className="form-section-hint">The lot and potency value that were in force when the historical tests were performed.</div>
        <div className="form-grid">
          {text('standardName', 'Reference-standard name', { required: true })}
          {text('lotId', 'Reference-standard lot', { required: true })}
          {text('originalPotency', 'Originally assigned potency', { required: true, hint: 'Value used in the original calculations.' })}
          {text('potencyUnit', 'Potency unit', { required: true, placeholder: 'e.g. % or mg/mg', hint: 'Must match the potency unit of the calculation method.' })}
          {text('validFrom', 'Standard validity start', { required: true, type: 'date' })}
          {text('validTo', 'Standard validity end', { required: true, type: 'date' })}
          {text('affectedFrom', 'Affected period start (optional)', { type: 'date', hint: 'Leave blank to use the validity period.' })}
          {text('affectedTo', 'Affected period end (optional)', { type: 'date', hint: 'Leave blank to use the validity period.' })}
        </div>
      </div>

      <div className="form-section">
        <div className="form-section-title">Available correction information</div>
        <div className="form-section-hint">
          Leave the corrected value blank if no defensible correction exists. The Data Sufficiency Gate will then route the case to Risk / Investigation Mode.
        </div>
        <div className="form-grid">
          {text('correctedPotency', 'Corrected potency', { hint: 'Re-assigned value, same unit as above.' })}
          <Field label="Correction approval status" htmlFor="approvalStatus">
            <select id="approvalStatus" className="select" value={form.approvalStatus} onChange={(e) => set('approvalStatus', e.target.value as CorrectionApproval)}>
              {Object.entries(CORRECTION_APPROVAL_LABELS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </Field>
          {text('approvalReference', 'Approval reference', { hint: 'Certificate revision, change-control or QMS record number.' })}
          {text('approvedBy', 'Approved by')}
          {text('approvalDate', 'Approval date', { type: 'date' })}
        </div>
      </div>

      <div className="form-section">
        <div className="form-section-title">Uncertainty of the corrected potency</div>
        <div className="form-section-hint">As stated on the certificate of the corrected value. Both values are needed for the corrected result interval.</div>
        <div className="form-grid">
          {text('expandedUncertainty', 'Expanded uncertainty U', { hint: 'Same unit as the potency.' })}
          {text('coverageFactor', 'Coverage factor k', { hint: 'As stated with U (standard uncertainty u = U / k).' })}
          {text('uncertaintySource', 'Source of the uncertainty value', { span: true, placeholder: 'e.g. Certificate of analysis rev. 3' })}
        </div>
      </div>

      <div className="row">
        <Button type="submit" loading={busy}>
          {submitLabel}
        </Button>
        {onCancel && (
          <Button variant="secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}
