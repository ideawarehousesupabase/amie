import { useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { Alert, Button, Field } from '../components/ui';
import { errorMessage } from '../lib/util';
import { validateRegistration, type RegistrationInput } from '../services/auth';
import { ROLE_LABELS } from '../services/types';
import { useSession } from '../state/session';

export default function RegisterPage() {
  const { user, ready, register } = useSession();
  const navigate = useNavigate();
  const [form, setForm] = useState<RegistrationInput>({ name: '', email: '', password: '', confirmPassword: '', role: '' });
  const [errors, setErrors] = useState<Partial<Record<keyof RegistrationInput, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (ready && user) return <Navigate to="/" replace />;

  const set = (key: keyof RegistrationInput, value: string) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined }));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const found = validateRegistration(form);
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      await register(form);
      navigate('/', { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page">
      <form className="auth-card stack" onSubmit={submit} noValidate>
        <div className="auth-brand">
          <div className="wordmark">AMIE</div>
          <div className="tagline">Create your AMIE account</div>
        </div>
        {error && <Alert tone="error">{error}</Alert>}
        <Field label="Full name" htmlFor="name" error={errors.name} required>
          <input id="name" className={`input ${errors.name ? 'invalid' : ''}`} value={form.name} onChange={(e) => set('name', e.target.value)} autoComplete="name" />
        </Field>
        <Field label="Email address" htmlFor="email" error={errors.email} required>
          <input id="email" type="email" className={`input ${errors.email ? 'invalid' : ''}`} value={form.email} onChange={(e) => set('email', e.target.value)} autoComplete="email" />
        </Field>
        <Field label="Assigned role" htmlFor="role" error={errors.role} required hint="Analysts prepare assessments; Reviewers / Approvers review and sign them off.">
          <select id="role" className={`select ${errors.role ? 'invalid' : ''}`} value={form.role} onChange={(e) => set('role', e.target.value)}>
            <option value="">Select a role</option>
            <option value="analyst">{ROLE_LABELS.analyst}</option>
            <option value="reviewer">{ROLE_LABELS.reviewer}</option>
          </select>
        </Field>
        <Field label="Password" htmlFor="password" error={errors.password} required hint="At least 8 characters, including a letter and a number.">
          <input id="password" type="password" className={`input ${errors.password ? 'invalid' : ''}`} value={form.password} onChange={(e) => set('password', e.target.value)} autoComplete="new-password" />
        </Field>
        <Field label="Confirm password" htmlFor="confirm" error={errors.confirmPassword} required>
          <input
            id="confirm"
            type="password"
            className={`input ${errors.confirmPassword ? 'invalid' : ''}`}
            value={form.confirmPassword}
            onChange={(e) => set('confirmPassword', e.target.value)}
            autoComplete="new-password"
          />
        </Field>
        <Button type="submit" loading={busy} block>
          Create account
        </Button>
        <div className="small muted">
          Already registered? <Link to="/login">Sign in</Link>
        </div>
      </form>
    </div>
  );
}
