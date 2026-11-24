import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { Alert, Badge, Button, EmptyState, Loading, ModeBadge, StatusBadge, Tabs, type TabDef } from '../components/ui';
import { MODE_LABELS } from '../engine/types';
import { errorMessage } from '../lib/util';
import { canReview } from '../services/permissions';
import { runAssessment } from '../services/runs';
import { useUser } from '../state/session';
import { useToast } from '../state/toast';
import AuditTab from './assessment/AuditTab';
import DataTab from './assessment/DataTab';
import GateTab from './assessment/GateTab';
import OverviewTab from './assessment/OverviewTab';
import PriorityTab from './assessment/PriorityTab';
import ReportTab from './assessment/ReportTab';
import ResultsTab from './assessment/ResultsTab';
import ReviewTab from './assessment/ReviewTab';
import { useWorkspace, type Workspace } from './assessment/useWorkspace';

type TabId = 'overview' | 'data' | 'gate' | 'results' | 'priority' | 'review' | 'report' | 'audit';
const TAB_IDS: TabId[] = ['overview', 'data', 'gate', 'results', 'priority', 'review', 'report', 'audit'];

export interface TabProps {
  ws: Workspace;
  goTo: (tab: TabId) => void;
  runNow: () => Promise<void>;
  running: boolean;
}

export default function AssessmentPage() {
  const { id = '' } = useParams();
  const user = useUser();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const requested = params.get('tab') as TabId | null;
  const tab: TabId = requested && TAB_IDS.includes(requested) ? requested : 'overview';
  const { workspace: ws, error, notFound } = useWorkspace(id, user);
  const [running, setRunning] = useState(false);

  const goTo = (t: TabId) => {
    const next = new URLSearchParams(params);
    next.set('tab', t);
    setParams(next, { replace: true });
  };

  if (notFound) {
    return (
      <div className="page">
        <EmptyState title="Assessment not found" action={<Link to="/">Back to assessments</Link>}>
          No assessment with ID {id} exists.
        </EmptyState>
      </div>
    );
  }
  if (error && !ws) {
    return (
      <div className="page">
        <Alert tone="error" title="The assessment could not be loaded">
          {error}
        </Alert>
      </div>
    );
  }
  if (!ws) return <Loading label="Loading assessment…" />;

  const a = ws.assessment;
  const runNow = async () => {
    setRunning(true);
    try {
      const result = await runAssessment(user, a, ws.records, ws.methods);
      toast.success(`Assessment run complete: ${MODE_LABELS[result.summary.mode]}.`);
      await ws.reload();
      goTo('gate');
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setRunning(false);
    }
  };

  const quarantined = ws.records.filter((r) => r.status === 'quarantined').length;
  const comments = ws.review.filter((r) => r.action === 'comment' || r.action === 'returned').length;
  const tabs: TabDef<TabId>[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'data', label: 'Laboratory data', badge: quarantined ? <Badge tone="red">{quarantined}</Badge> : undefined },
    { id: 'gate', label: 'Gate & tracing' },
    { id: 'results', label: 'Results & uncertainty' },
    { id: 'priority', label: 'Priority & retest' },
    { id: 'review', label: 'Review', badge: comments ? <Badge tone="blue">{comments}</Badge> : undefined },
    { id: 'report', label: 'Evidence report', badge: a.reports.length ? <Badge>{a.reports.length}</Badge> : undefined },
    { id: 'audit', label: 'Audit trail' },
  ];
  const props: TabProps = { ws, goTo, runNow, running };

  return (
    <div className="page">
      <div className="breadcrumb">
        <Link to="/">Assessments</Link> / <span className="mono">{a.id}</span>
      </div>
      <div className="page-header">
        <div>
          <h1 className="page-title">{a.title}</h1>
          <div className="row mt-8">
            <span className="mono strong">{a.id}</span>
            <StatusBadge status={a.status} />
            <ModeBadge mode={a.mode} />
            <span className="small muted">
              Lot {a.standard.lotId} · prepared by {a.createdByName}
            </span>
          </div>
        </div>
        <div className="row">
          {ws.canEdit && (
            <Button onClick={runNow} loading={running} disabled={!ws.records.some((r) => r.recordType === 'cds' && r.status === 'accepted')}>
              {a.lastRun ? 'Re-run assessment' : 'Run assessment'}
            </Button>
          )}
          {canReview(user, a) && (
            <Button variant="success" onClick={() => goTo('review')}>
              Review and sign off
            </Button>
          )}
        </div>
      </div>

      {ws.stale && ws.canEdit && (
        <div className="mt-8" style={{ marginBottom: 16 }}>
          <Alert tone="warning" title="Inputs have changed since the last run">
            Results shown are from the previous run. Run the assessment again so the results, rankings and report reflect the current data.
          </Alert>
        </div>
      )}
      {ws.stale && !ws.canEdit && a.status === 'awaiting_review' && (
        <div style={{ marginBottom: 16 }}>
          <Alert tone="warning">Registry or data inputs changed after submission. The results shown are those of the submitted run.</Alert>
        </div>
      )}
      {error && (
        <div style={{ marginBottom: 16 }}>
          <Alert tone="error">{error}</Alert>
        </div>
      )}

      <Tabs tabs={tabs} active={tab} onChange={goTo} />
      {tab === 'overview' && <OverviewTab {...props} />}
      {tab === 'data' && <DataTab {...props} />}
      {tab === 'gate' && <GateTab {...props} />}
      {tab === 'results' && <ResultsTab {...props} />}
      {tab === 'priority' && <PriorityTab {...props} />}
      {tab === 'review' && <ReviewTab {...props} />}
      {tab === 'report' && <ReportTab {...props} />}
      {tab === 'audit' && <AuditTab {...props} />}
    </div>
  );
}
