import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Building2, CheckCircle2, Clock, LogOut, ShieldAlert } from 'lucide-react';
import toast from 'react-hot-toast';
import { authApi, getApiErrorMessage } from '../api';
import { useAuthStore } from '../store';

interface Institution {
  id: string;
  name: string;
  slug: string;
  allowed_domains: string[];
  require_domain_match: boolean;
}

interface Department {
  id: string;
  name: string;
  code: string;
  building: string | null;
  institution_id: string | null;
}

export default function OnboardingPage() {
  const navigate = useNavigate();
  const { user, setUser, clearAuth } = useAuthStore();

  const [institutions, setInstitutions] = useState<Institution[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);

  const [name, setName] = useState(user?.name || '');
  const [institutionId, setInstitutionId] = useState(user?.institution_id || '');
  const [departmentId, setDepartmentId] = useState(user?.department_id || '');
  const [requestedRole, setRequestedRole] = useState<'student' | 'faculty' | 'lab_manager' | 'club_org'>('student');
  const [institutionalEmail, setInstitutionalEmail] = useState(user?.email || '');
  const [building, setBuilding] = useState(user?.building || '');
  const [roomNumber, setRoomNumber] = useState(user?.room_number || '');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    authApi
      .institutions()
      .then((res) => {
        const insts: Institution[] = res.data.institutions || [];
        const depts: Department[] = res.data.departments || [];
        setInstitutions(insts);
        setDepartments(depts);
        if (!institutionId && insts.length > 0) {
          setInstitutionId(insts[0].id);
        }
      })
      .catch(() => toast.error('Could not load campus institutions'))
      .finally(() => setLoading(false));
  }, [institutionId]);

  const filteredDepts = departments.filter((d) => !d.institution_id || d.institution_id === institutionId);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!institutionId) {
      toast.error('Please select your institution');
      return;
    }
    setSubmitting(true);
    try {
      const res = await authApi.completeOnboarding({
        name,
        institution_id: institutionId,
        department_id: departmentId || null,
        requested_role: requestedRole,
        institutional_email: institutionalEmail || null,
        building: building || null,
        room_number: roomNumber || null,
        notes: notes || null,
      });
      setUser(res.data.user);
      toast.success(res.data.message || 'Onboarding saved!');
      if (res.data.membership_status === 'approved') {
        navigate('/app', { replace: true });
      }
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Could not complete onboarding'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = async () => {
    await authApi.logout().catch(() => {});
    clearAuth();
    navigate('/login', { replace: true });
  };

  const handleCheckApprovalStatus = async () => {
    setCheckingStatus(true);
    try {
      const res = await authApi.me();
      const refreshedUser = res.data.user;
      setUser(refreshedUser);
      if (refreshedUser.membership_status === 'approved' && refreshedUser.onboarding_completed) {
        navigate(refreshedUser.role === 'campus_admin' ? '/app/admin' : '/app', { replace: true });
        return;
      }
      toast('Your membership is still awaiting approval.');
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Could not refresh your membership status'));
    } finally {
      setCheckingStatus(false);
    }
  };

  if (user?.onboarding_completed && user?.membership_status === 'pending') {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-surface border border-border rounded-2xl p-8 shadow-sm">
          <div className="w-12 h-12 rounded-full bg-warning/15 text-warning flex items-center justify-center mb-4">
            <Clock size={24} />
          </div>
          <h1 className="text-2xl font-semibold text-ink mb-2">Membership Verification Pending</h1>
          <p className="text-sm text-ink-muted mb-5">
            Thank you, <strong className="text-ink">{user.name}</strong>. Your campus membership request for{' '}
            <strong className="text-ink">{user.institution_name || 'your institution'}</strong> is awaiting review by a
            campus administrator because your Google email domain did not automatically match or you requested a staff
            role.
          </p>
          <div className="p-4 rounded-xl bg-surface-muted text-xs text-ink-muted space-y-1.5 mb-6">
            <p>
              <strong>Signed in as:</strong> {user.email}
            </p>
            <p>
              <strong>Status:</strong> Pending institutional approval
            </p>
          </div>
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={handleCheckApprovalStatus}
              disabled={checkingStatus}
              className="px-4 py-2.5 rounded-lg bg-brand text-white text-sm font-medium hover:bg-brand-light transition-colors disabled:opacity-60"
            >
              {checkingStatus ? 'Checking...' : 'Check Approval Status'}
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink"
            >
              <LogOut size={15} />
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (user?.membership_status === 'rejected' || user?.membership_status === 'suspended') {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-surface border border-border rounded-2xl p-8 shadow-sm">
          <div className="w-12 h-12 rounded-full bg-danger/15 text-danger flex items-center justify-center mb-4">
            <ShieldAlert size={24} />
          </div>
          <h1 className="text-2xl font-semibold text-ink mb-2">Institutional Access Restricted</h1>
          <p className="text-sm text-ink-muted mb-6">
            Your campus membership is currently marked as <strong>{user.membership_status}</strong>. Please contact your
            campus administrator if you believe this is an error.
          </p>
          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-border text-sm font-medium text-ink hover:bg-surface-muted"
          >
            <LogOut size={15} />
            Sign out
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-canvas py-10 px-4">
      <div className="max-w-xl mx-auto bg-surface border border-border rounded-2xl p-8 shadow-sm">
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-brand text-accent flex items-center justify-center">
              <Building2 size={18} />
            </div>
            <div>
              <h1 className="text-xl font-semibold text-ink">Complete Your Campus Profile</h1>
              <p className="text-xs text-ink-muted">Signed in as {user?.email}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="text-xs text-ink-muted hover:text-ink inline-flex items-center gap-1"
          >
            <LogOut size={13} />
            Sign out
          </button>
        </div>

        {loading ? (
          <p className="text-sm text-ink-muted py-6">Loading campus directory...</p>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="onboard-name" className="block text-sm font-medium text-ink mb-1">
                Full Name
              </label>
              <input
                id="onboard-name"
                type="text"
                required
                minLength={2}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg border border-border bg-canvas text-sm focus:outline-none focus:ring-2 focus:ring-brand/30"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="onboard-inst" className="block text-sm font-medium text-ink mb-1">
                  Institution / Campus
                </label>
                <select
                  id="onboard-inst"
                  required
                  value={institutionId}
                  onChange={(e) => {
                    setInstitutionId(e.target.value);
                    setDepartmentId('');
                  }}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-border bg-canvas text-sm focus:outline-none focus:ring-2 focus:ring-brand/30"
                >
                  {institutions.map((inst) => (
                    <option key={inst.id} value={inst.id}>
                      {inst.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="onboard-dept" className="block text-sm font-medium text-ink mb-1">
                  Department (optional)
                </label>
                <select
                  id="onboard-dept"
                  value={departmentId}
                  onChange={(e) => setDepartmentId(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-border bg-canvas text-sm focus:outline-none focus:ring-2 focus:ring-brand/30"
                >
                  <option value="">Select department</option>
                  {filteredDepts.map((dept) => (
                    <option key={dept.id} value={dept.id}>
                      {dept.name} ({dept.code})
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="onboard-role" className="block text-sm font-medium text-ink mb-1">
                  Campus Role
                </label>
                <select
                  id="onboard-role"
                  value={requestedRole}
                  onChange={(e) => setRequestedRole(e.target.value as typeof requestedRole)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-border bg-canvas text-sm focus:outline-none focus:ring-2 focus:ring-brand/30"
                >
                  <option value="student">Student / Member</option>
                  <option value="club_org">Student Club / Organization</option>
                  <option value="faculty">Faculty (Requires Admin Approval)</option>
                  <option value="lab_manager">Lab Manager (Requires Admin Approval)</option>
                </select>
              </div>

              <div>
                <label htmlFor="onboard-email" className="block text-sm font-medium text-ink mb-1">
                  Institutional Email (if different)
                </label>
                <input
                  id="onboard-email"
                  type="email"
                  value={institutionalEmail}
                  onChange={(e) => setInstitutionalEmail(e.target.value)}
                  placeholder="name@university.edu"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-border bg-canvas text-sm focus:outline-none focus:ring-2 focus:ring-brand/30"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="onboard-building" className="block text-sm font-medium text-ink mb-1">
                  Building / Hostel (optional)
                </label>
                <input
                  id="onboard-building"
                  type="text"
                  value={building}
                  onChange={(e) => setBuilding(e.target.value)}
                  placeholder="e.g. Science Block"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-border bg-canvas text-sm focus:outline-none focus:ring-2 focus:ring-brand/30"
                />
              </div>
              <div>
                <label htmlFor="onboard-room" className="block text-sm font-medium text-ink mb-1">
                  Room / Lab (optional)
                </label>
                <input
                  id="onboard-room"
                  type="text"
                  value={roomNumber}
                  onChange={(e) => setRoomNumber(e.target.value)}
                  placeholder="e.g. Lab 204"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-border bg-canvas text-sm focus:outline-none focus:ring-2 focus:ring-brand/30"
                />
              </div>
            </div>

            <div>
              <label htmlFor="onboard-notes" className="block text-sm font-medium text-ink mb-1">
                Verification Note (optional, for manual approval)
              </label>
              <textarea
                id="onboard-notes"
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Student ID, department office, or faculty contact for verification"
                className="w-full px-3.5 py-2 rounded-lg border border-border bg-canvas text-sm focus:outline-none focus:ring-2 focus:ring-brand/30"
              />
            </div>

            <div className="p-3.5 rounded-xl bg-surface-soft text-xs text-ink flex items-start gap-2">
              <CheckCircle2 size={15} className="text-brand flex-shrink-0 mt-0.5" />
              <span>
                Student accounts with an approved institutional email domain are verified automatically. Privileged
                roles (Faculty, Lab Manager) always require administrator approval.
              </span>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 rounded-xl bg-brand text-white text-sm font-medium hover:bg-brand-light disabled:opacity-60 transition-colors"
            >
              {submitting ? 'Saving Profile...' : 'Continue to ReUseX'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
