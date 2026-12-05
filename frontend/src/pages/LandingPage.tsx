import { ArrowRight, BookOpen, Laptop, Wrench } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuthStore } from '../store';

const RESOURCES = [
  { label: 'Books', icon: BookOpen, color: 'bg-amber-50 text-amber-800' },
  { label: 'Electronics', icon: Laptop, color: 'bg-blue-50 text-blue-800' },
  { label: 'Tools & equipment', icon: Wrench, color: 'bg-emerald-50 text-emerald-800' },
];

export default function LandingPage() {
  const { isAuthenticated, authChecked, user } = useAuthStore();
  const destination = !isAuthenticated || !authChecked
    ? '/login'
    : user?.onboarding_completed && user.membership_status === 'approved'
      ? user.role === 'campus_admin' ? '/app/admin' : '/app'
      : '/onboarding';
  const headerAction = !isAuthenticated
    ? 'Sign in'
    : destination === '/onboarding'
      ? 'Check status'
      : 'Open ReUseX';

  return (
    <div className="min-h-screen bg-canvas text-ink flex flex-col">
      <header className="border-b border-border bg-surface">
        <nav className="max-w-content mx-auto px-5 sm:px-8 h-16 flex items-center justify-between" aria-label="Main navigation">
          <Link to="/" className="flex items-center gap-2.5" aria-label="ReUseX home">
            <span className="w-8 h-8 rounded-lg bg-brand text-accent font-bold text-xs flex items-center justify-center">RX</span>
            <span className="font-semibold tracking-tight">ReUseX</span>
          </Link>
          <Link to={destination} className="btn-ghost">
            {headerAction}
          </Link>
        </nav>
      </header>

      <main className="flex-1">
        <section className="max-w-content mx-auto px-5 sm:px-8 py-16 sm:py-24 lg:py-28 grid lg:grid-cols-[1.15fr_0.85fr] gap-12 lg:gap-16 items-center">
          <div className="max-w-2xl">
            <p className="text-sm font-semibold text-success mb-4">Campus resource sharing</p>
            <h1 className="text-4xl sm:text-5xl lg:text-6xl font-semibold tracking-tight leading-[1.06] text-ink">
              Share more.
              <span className="block text-brand">Waste less.</span>
            </h1>
            <p className="mt-6 max-w-xl text-base sm:text-lg text-ink-muted leading-relaxed">
              Discover, borrow and share useful resources with your campus community. Give good things another life.
            </p>
            <div className="mt-8">
              <Link to={destination} className="btn-primary btn-lg">
                Get started
                <ArrowRight size={17} aria-hidden="true" />
              </Link>
            </div>
          </div>

          <div className="relative max-w-md w-full mx-auto lg:ml-auto" aria-label="Examples of resources students can share">
            <div className="absolute -inset-5 max-sm:hidden rounded-3xl bg-surface-muted rotate-3" aria-hidden="true" />
            <div className="relative rounded-2xl border border-border bg-surface p-5 sm:p-7 shadow-sm">
              <p className="text-xs font-semibold uppercase tracking-wider text-ink-subtle mb-4">Useful things, shared locally</p>
              <div className="space-y-3">
                {RESOURCES.map(({ label, icon: Icon, color }) => (
                  <div key={label} className="flex items-center gap-4 rounded-xl border border-border p-4">
                    <span className={`w-11 h-11 rounded-xl flex items-center justify-center ${color}`}>
                      <Icon size={20} aria-hidden="true" />
                    </span>
                    <span className="font-medium text-ink">{label}</span>
                  </div>
                ))}
              </div>
              <p className="mt-5 text-sm text-ink-muted">Find what you need. Share what you no longer use.</p>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border bg-surface">
        <div className="max-w-content mx-auto px-5 sm:px-8 py-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-sm">
          <span className="text-ink-muted">© {new Date().getFullYear()} ReUseX</span>
          <nav className="flex items-center gap-5 text-ink-muted" aria-label="Footer navigation">
            <Link to="/privacy" className="hover:text-ink">Privacy</Link>
            <Link to="/terms" className="hover:text-ink">Terms</Link>
            <a href="https://github.com/manikumar1024/ReUseX" target="_blank" rel="noreferrer" className="hover:text-ink">
              GitHub
            </a>
          </nav>
        </div>
      </footer>
    </div>
  );
}
