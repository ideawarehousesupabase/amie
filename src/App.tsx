import type { ReactElement } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import Layout from './components/Layout';
import { Alert, Loading } from './components/ui';
import { LOCAL_TEST_MODE } from './data';
import { missingFirebaseEnv } from './lib/firebase';
import AssessmentPage from './pages/AssessmentPage';
import AssessmentsPage from './pages/AssessmentsPage';
import AuditPage from './pages/AuditPage';
import LoginPage from './pages/LoginPage';
import MethodsPage from './pages/MethodsPage';
import NewAssessmentPage from './pages/NewAssessmentPage';
import RegisterPage from './pages/RegisterPage';
import { SessionProvider, useSession } from './state/session';
import { ToastProvider } from './state/toast';

function RequireAuth({ children }: { children: ReactElement }) {
  const { user, ready, startupError } = useSession();
  const location = useLocation();
  if (!ready) return <Loading label="Connecting to AMIE…" />;
  if (startupError && !user) {
    return (
      <div className="page">
        <Alert tone="error" title="AMIE could not connect to Firebase">
          {startupError}
        </Alert>
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return children;
}

function ConfigError() {
  return (
    <div className="auth-page">
      <div className="auth-card">
        <div className="auth-brand">
          <div className="wordmark">AMIE</div>
        </div>
        <Alert tone="error" title="Firebase configuration missing">
          Add these variables to the <code>.env</code> file in the project root and restart the app:
          <ul>
            {missingFirebaseEnv.map((k) => (
              <li key={k}>
                <code>{k}</code>
              </li>
            ))}
          </ul>
        </Alert>
      </div>
    </div>
  );
}

export default function App() {
  if (missingFirebaseEnv.length && !LOCAL_TEST_MODE) return <ConfigError />;
  return (
    <ToastProvider>
      <SessionProvider>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route
            element={
              <RequireAuth>
                <Layout />
              </RequireAuth>
            }
          >
            <Route index element={<AssessmentsPage />} />
            <Route path="assessments/new" element={<NewAssessmentPage />} />
            <Route path="assessments/:id" element={<AssessmentPage />} />
            <Route path="methods" element={<MethodsPage />} />
            <Route path="audit" element={<AuditPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </SessionProvider>
    </ToastProvider>
  );
}
