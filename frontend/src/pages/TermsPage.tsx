import { Link } from 'react-router-dom';
import { ArrowLeft, FileText } from 'lucide-react';

export default function TermsPage() {
  return (
    <div className="min-h-screen bg-canvas py-10 px-4">
      <div className="max-w-3xl mx-auto bg-surface border border-border rounded-2xl p-8 shadow-sm">
        <Link to="/" className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-ink mb-6">
          <ArrowLeft size={15} />
          Back to ReUseX
        </Link>
        <div className="flex items-center gap-2.5 mb-4">
          <FileText size={22} className="text-brand" />
          <h1 className="text-2xl font-semibold text-ink">Terms &amp; Resource-Sharing Guidelines</h1>
        </div>
        <p className="text-xs text-ink-muted mb-6">Last updated: December 2026</p>

        <div className="space-y-5 text-sm text-ink leading-relaxed">
          <section>
            <h2 className="font-semibold text-base mb-1.5">1. Institutional Eligibility</h2>
            <p className="text-ink-muted">
              ReUseX is intended exclusively for verified students, faculty, and staff of participating institutions.
              Misrepresenting your institutional affiliation or role may result in account suspension.
            </p>
          </section>
          <section>
            <h2 className="font-semibold text-base mb-1.5">2. Permitted &amp; Prohibited Resources</h2>
            <p className="text-ink-muted">
              Permitted items include textbooks, study materials, scientific calculators, lab equipment, electronics,
              tools, and sports gear. Hazardous materials, controlled substances, weapons, stolen goods, and unsafe
              electrical equipment are strictly prohibited.
            </p>
          </section>
          <section>
            <h2 className="font-semibold text-base mb-1.5">3. Borrowing &amp; Handover Responsibilities</h2>
            <p className="text-ink-muted">
              Borrowers must inspect items at handover, confirm handover via QR or verification code, use equipment
              responsibly, and return items on or before the agreed return date in the same condition.
            </p>
          </section>
          <section>
            <h2 className="font-semibold text-base mb-1.5">4. Reporting &amp; Moderation</h2>
            <p className="text-ink-muted">
              Members may report misleading, unsafe, or prohibited listings using the Report button on any resource
              detail page. Campus administrators review reports and may remove listings or suspend accounts.
            </p>
          </section>
        </div>
      </div>
    </div>
  );
}
