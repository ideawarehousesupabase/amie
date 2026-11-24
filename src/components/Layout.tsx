import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { LOCAL_TEST_MODE } from '../data';
import { listAssessments } from '../services/assessments';
import { ROLE_LABELS } from '../services/types';
import { useSession, useUser } from '../state/session';
import { Button } from './ui';

/** Fired after review actions so the review-queue count refreshes immediately. */
export const QUEUE_CHANGED_EVENT = 'amie:queue-changed';

export default function Layout() {
  const user = useUser();
  const { logout } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const [awaiting, setAwaiting] = useState<number | null>(null);
  const [queueVersion, setQueueVersion] = useState(0);

  useEffect(() => {
    const bump = () => setQueueVersion((v) => v + 1);
    window.addEventListener(QUEUE_CHANGED_EVENT, bump);
    return () => window.removeEventListener(QUEUE_CHANGED_EVENT, bump);
  }, []);

  useEffect(() => {
    if (user.role !== 'reviewer') return;
    listAssessments()
      .then((list) => setAwaiting(list.filter((a) => a.status === 'awaiting_review').length))
      .catch(() => setAwaiting(null));
  }, [user.role, location.pathname, location.search, queueVersion]);

  const reviewQueue = location.pathname === '/' && new URLSearchParams(location.search).get('status') === 'awaiting_review';

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="sidebar-brand">
          <div className="wordmark">AMIE</div>
          <div className="tagline">Analytical Measurement Impact Engine</div>
        </div>
        <nav>
          <NavLink to="/" end className={({ isActive }) => `nav-link ${isActive && !reviewQueue ? 'active' : ''}`}>
            Assessments
          </NavLink>
          {user.role === 'reviewer' && (
            <NavLink to="/?status=awaiting_review" className={() => `nav-link ${reviewQueue ? 'active' : ''}`}>
              Review queue
              {!!awaiting && <span className="nav-count">{awaiting}</span>}
            </NavLink>
          )}
          <NavLink to="/methods" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
            Calculation methods
          </NavLink>
          <NavLink to="/audit" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
            Audit trail
          </NavLink>
        </nav>
        <div className="sidebar-footer">
          <div className="user-name">{user.name}</div>
          <div className="user-role">
            {ROLE_LABELS[user.role]} · {user.email}
          </div>
          <Button
            variant="secondary"
            size="sm"
            block
            onClick={async () => {
              await logout();
              navigate('/login');
            }}
          >
            Sign out
          </Button>
        </div>
      </aside>
      <div className="main">
        {LOCAL_TEST_MODE && (
          <div className="test-banner">Local test mode: data is stored in this browser only and is not sent to Firebase.</div>
        )}
        <Outlet />
      </div>
    </div>
  );
}
