import { Link } from 'react-router-dom';
import { ArrowLeft, Shield } from 'lucide-react';

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-canvas py-10 px-4">
      <div className="max-w-3xl mx-auto bg-surface border border-border rounded-2xl p-8 shadow-sm">
        <Link to="/" className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink mb-6">
          <ArrowLeft size={15} />
          Back to ReUseX
        </Link>
        <div className="flex items-center gap-2.5 mb-4">
          <Shield size={22} className="text-brand" />
          <h1 className="text-2xl font-semibold text-ink">Privacy Policy</h1>
        </div>
        <p className="text-xs text-ink-muted mb-6">Last updated: December 2026</p>

        <div className="space-y-5 text-sm text-ink leading-relaxed">
          <section>
            <h2 className="font-semibold text-base mb-1.5">1. Information We Collect</h2>
            <p className="text-ink-muted">
              When you sign in with Google, ReUseX requests only your basic OpenID profile (name, email address,
              verified email status, and profile picture) and your unique Google subject identifier. We do not request
              access to your Google Drive, Gmail, Calendar, or Contacts, and we do not store Google OAuth access or
              refresh tokens.
            </p>
          </section>
          <section>
            <h2 className="font-semibold text-base mb-1.5">2. Session Cookies &amp; Security</h2>
            <p className="text-ink-muted">
              ReUseX uses server-managed <code className="bg-surface-muted px-1 rounded">HttpOnly</code> session
              cookies to keep you signed in securely across browser refreshes, along with a CSRF protection cookie.
              Sensitive authentication tokens are never stored in browser <code className="bg-surface-muted px-1 rounded">localStorage</code>.
            </p>
          </section>
          <section>
            <h2 className="font-semibold text-base mb-1.5">3. Campus Contact Privacy</h2>
            <p className="text-ink-muted">
              Your email address and optional phone number are hidden from public resource listings. Contact details
              are shared only between the lender and borrower after a borrowing request is approved or active.
            </p>
          </section>
          <section>
            <h2 className="font-semibold text-base mb-1.5">4. Data Retention &amp; Deletion</h2>
            <p className="text-ink-muted">
              Campus borrowing records, audit logs, and sustainability metrics are retained for institutional
              accountability. Contact your campus administrator to deactivate your account or request data export.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
