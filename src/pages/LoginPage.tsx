import { useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Alert, Button, Field } from '../components/ui';
import { LOCAL_TEST_MODE } from '../data';
import { errorMessage } from '../lib/util';
import { useSession } from '../state/session';

export default function LoginPage() {
  const { user, ready, login } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const from = (location.state as { from?: string } | null)?.from ?? '/';

  if (ready && user) return <Navigate to={from} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.trim() || !password) {
      setError('Enter your email address and password.');
      return;
    }
    setBusy(true);
    try {
      await login(email, password);
      navigate(from, { replace: true });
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
          <div className="tagline">Analytical Measurement Impact Engine · retrospective impact assessment for GMP QC laboratories</div>
        </div>
        {LOCAL_TEST_MODE && <Alert tone="warning">Local test mode: accounts and data stay in this browser.</Alert>}
        <h2 style={{ fontSize: 18 }}>Sign in</h2>
        {error && <Alert tone="error">{error}</Alert>}
        <Field label="Email address" htmlFor="email">
          <input id="email" className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Password" htmlFor="password">
          <input
            id="password"
            className="input"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        <Button type="submit" loading={busy} block>
          Sign in
        </Button>
        <div className="small muted">
          No account yet? <Link to="/register">Create an account</Link>
        </div>
      </form>
    </div>
  );
}
