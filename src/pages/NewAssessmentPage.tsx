import { Link, Navigate, useNavigate } from 'react-router-dom';
import AssessmentFormFields from '../components/AssessmentFormFields';
import { Card } from '../components/ui';
import { createAssessment, emptyAssessmentForm } from '../services/assessments';
import { useUser } from '../state/session';
import { useToast } from '../state/toast';

export default function NewAssessmentPage() {
  const user = useUser();
  const navigate = useNavigate();
  const toast = useToast();
  if (user.role !== 'analyst') return <Navigate to="/" replace />;
  return (
    <div className="page" style={{ maxWidth: 980 }}>
      <div className="breadcrumb">
        <Link to="/">Assessments</Link> / New assessment
      </div>
      <div className="page-header">
        <div>
          <h1 className="page-title">New assessment</h1>
          <div className="page-subtitle">A unique assessment ID is generated when you save. You can edit these details until the assessment is submitted for review.</div>
        </div>
      </div>
      <Card>
        <AssessmentFormFields
          initial={emptyAssessmentForm()}
          submitLabel="Create assessment"
          onCancel={() => navigate('/')}
          onSubmit={async (form) => {
            const a = await createAssessment(user, form);
            toast.success(`Assessment ${a.id} created.`);
            navigate(`/assessments/${a.id}?tab=data`);
          }}
        />
      </Card>
    </div>
  );
}
