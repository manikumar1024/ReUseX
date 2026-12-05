import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowRight, Clock, Package, Search, Plus } from 'lucide-react';
import { impactApi, loanApi, resourceApi } from '../api';
import { useAuthStore } from '../store';

type DashboardLoan = {
  id: string;
  borrower_id: string;
  owner_id: string;
  resource_id: string;
  resource_title: string;
  status: string;
  requested_until: string | null;
};

function SummaryCard({ label, value, to }: { label: string; value: number | string; to: string }) {
  return (
    <Link to={to} className="rounded-xl border border-border bg-surface p-5 hover:border-brand/40 transition-colors">
      <p className="text-sm text-ink-muted">{label}</p>
      <p className="mt-2 text-3xl font-semibold tracking-tight">{value}</p>
      <span className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-brand">
        View <ArrowRight size={13} aria-hidden="true" />
      </span>
    </Link>
  );
}

export default function DashboardPage() {
  const { user } = useAuthStore();

  const { data: impactData, isLoading: impactLoading } = useQuery({
    queryKey: ['impact-campus'],
    queryFn: () => impactApi.campus().then((response) => response.data),
  });
  const { data: recentResources, isLoading: resourcesLoading } = useQuery({
    queryKey: ['resources-recent'],
    queryFn: () => resourceApi.list({ limit: '3', sort: 'newest' }).then((response) => response.data),
  });
  const { data: allLoansData, isLoading: loansLoading } = useQuery({
    queryKey: ['loans-dashboard-all'],
    queryFn: () => loanApi.list('all').then((response) => response.data),
  });
  const { data: myResourcesData, isLoading: myResourcesLoading } = useQuery({
    queryKey: ['my-resources-summary'],
    queryFn: () => resourceApi.listMine({ limit: '1' }).then((response) => response.data),
  });

  const loans = (allLoansData?.loans || []) as DashboardLoan[];
  const pendingRequests = loans.filter((loan) => loan.status === 'requested' && loan.owner_id === user?.id);
  const activeBorrowings = loans.filter(
    (loan) => loan.borrower_id === user?.id && ['active', 'overdue', 'return_requested'].includes(loan.status)
  );
  const impact = impactData?.summary;
  const recent = recentResources?.resources || [];

  return (
    <div className="max-w-6xl mx-auto p-5 sm:p-6 space-y-8">
      <section className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight">
            Welcome, {user?.name?.split(' ')[0] || 'back'}
          </h1>
          <p className="mt-1 text-sm text-ink-muted">Find something useful or share something with your campus.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/app/search" className="btn-outline">
            <Search size={16} aria-hidden="true" /> Discover
          </Link>
          <Link to="/app/share" className="btn-primary">
            <Plus size={16} aria-hidden="true" /> Share a resource
          </Link>
        </div>
      </section>

      {pendingRequests.length > 0 && (
        <section className="rounded-xl border border-warning/30 bg-warning/5 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="font-semibold text-ink">
              {pendingRequests.length} borrowing {pendingRequests.length === 1 ? 'request needs' : 'requests need'} your attention
            </h2>
            <p className="text-sm text-ink-muted mt-1">Review requests for resources you have listed.</p>
          </div>
          <Link to="/app/loans" className="btn-outline self-start sm:self-auto">Review requests</Link>
        </section>
      )}

      <section aria-label="Your activity" className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
        <SummaryCard label="Active borrowings" value={loansLoading ? '…' : activeBorrowings.length} to="/app/loans" />
        <SummaryCard label="Requests to review" value={loansLoading ? '…' : pendingRequests.length} to="/app/loans" />
        <SummaryCard label="Resources shared" value={myResourcesLoading ? '…' : myResourcesData?.total ?? 0} to="/app/resources" />
        <SummaryCard label="Campus loans completed" value={impactLoading ? '…' : impact?.loans_completed ?? 0} to="/app/impact" />
      </section>

      <section className="rounded-xl bg-brand text-white p-5 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold">Campus reuse</h2>
            <p className="text-sm text-white/75 mt-1">Completed borrowing and returns help keep useful resources in use.</p>
          </div>
          <Link to="/app/impact" className="text-sm text-white underline underline-offset-4">
            View impact details
          </Link>
        </div>
        <div className="grid grid-cols-2 gap-4 mt-6">
          <div>
            <p className="text-2xl font-semibold">{impactLoading ? '…' : impact?.resources_reused ?? 0}</p>
            <p className="text-xs text-white/70 mt-1">Resources reused</p>
          </div>
          <div>
            <p className="text-2xl font-semibold">{impactLoading ? '…' : impact?.loans_completed ?? 0}</p>
            <p className="text-xs text-white/70 mt-1">Completed loans</p>
          </div>
        </div>
        <p className="text-xs text-white/60 mt-5">Environmental and savings figures, where shown, are estimates.</p>
      </section>

      <section>
        <div className="flex items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-lg font-semibold">Recently shared</h2>
            <p className="text-sm text-ink-muted mt-1">Available resources from your campus community.</p>
          </div>
          <Link to="/app/search" className="inline-flex items-center gap-1 text-sm font-medium text-brand">
            Browse all <ArrowRight size={15} aria-hidden="true" />
          </Link>
        </div>

        {resourcesLoading ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3" role="status" aria-label="Loading recent resources">
            {[1, 2, 3].map((item) => <div key={item} className="h-24 rounded-xl border border-border bg-surface-muted animate-pulse" />)}
          </div>
        ) : recent.length > 0 ? (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {recent.map((resource: any) => (
              <Link
                key={resource.id}
                to={`/app/resources/${resource.id}`}
                className="rounded-xl border border-border bg-surface p-4 hover:border-brand/40 transition-colors"
              >
                <h3 className="font-medium line-clamp-2">{resource.title}</h3>
                <p className="mt-2 text-sm text-ink-muted">
                  {resource.category_name || resource.category_slug || 'General'}
                  {resource.location ? ` · ${resource.location}` : ''}
                </p>
              </Link>
            ))}
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-border p-6 text-center">
            <Package size={22} className="mx-auto text-ink-subtle" aria-hidden="true" />
            <p className="font-medium mt-2">No recent listings</p>
            <p className="text-sm text-ink-muted mt-1">Be the first to share something useful.</p>
            <Link to="/app/share" className="inline-flex items-center gap-1 mt-3 text-sm font-medium text-brand">
              Share a resource <ArrowRight size={14} aria-hidden="true" />
            </Link>
          </div>
        )}
      </section>

      {activeBorrowings.some((loan) => loan.requested_until) && (
        <section>
          <h2 className="text-lg font-semibold mb-3">Your returns</h2>
          <div className="space-y-2">
            {activeBorrowings.filter((loan) => loan.requested_until).slice(0, 3).map((loan) => (
              <Link key={loan.id} to="/app/loans" className="flex items-center justify-between gap-3 rounded-lg border border-border bg-surface p-3">
                <span className="min-w-0 truncate font-medium">{loan.resource_title}</span>
                <span className="shrink-0 inline-flex items-center gap-1 text-xs text-ink-muted">
                  <Clock size={13} aria-hidden="true" />
                  Due {new Date(loan.requested_until as string).toLocaleDateString()}
                </span>
              </Link>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
