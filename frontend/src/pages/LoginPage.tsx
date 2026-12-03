import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, ArrowLeft, CheckCircle2, Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import { authApi, getApiErrorMessage } from '../api';
import { useAuthStore } from '../store';

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (opts: {
            client_id: string;
            callback: (res: { credential?: string }) => void;
            ux_mode?: 'popup' | 'redirect';
          }) => void;
          renderButton: (el: HTMLElement, opts: Record<string, unknown>) => void;
        };
      };
    };
  }
}

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  OAUTH_CANCELLED: 'Google sign-in was cancelled. You can try again whenever you are ready.',
  OAUTH_CONFIG_ERROR: 'Google OAuth is not configured on this server yet. Contact your administrator.',
  OAUTH_STATE_MISSING: 'Your sign-in session expired or cookies are blocked. Please enable cookies and try again.',
  OAUTH_STATE_INVALID: 'Security check failed (state mismatch). Please try signing in again.',
  OAUTH_TOKEN_INVALID: 'Google could not verify your identity token. Please try again.',
  EMAIL_NOT_VERIFIED: 'Your Google account email is not verified. Please verify your email with Google first.',
  ACCOUNT_SUSPENDED: 'Your account has been suspended or deactivated. Contact your campus administrator.',
  ACCOUNT_CONFLICT: 'This email is already linked to a different Google account.',
  ADMIN_LINK_REQUIRED: 'This existing account requires administrator verification before linking to Google.',
  SESSION_EXPIRED: 'Your session has expired. Please sign in again.',
};

export default function LoginPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { isAuthenticated, user, setUser } = useAuthStore();

  const [authConfig, setAuthConfig] = useState<{
    google_oauth_enabled: boolean;
    google_gis_enabled: boolean;
    google_client_id: string | null;
  } | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const urlErrCode = searchParams.get('auth_error');
  const urlErrMsg = searchParams.get('message');
  const [errorMsg, setErrorMsg] = useState<string | null>(() =>
    urlErrCode ? AUTH_ERROR_MESSAGES[urlErrCode] || urlErrMsg || 'Sign-in could not be completed. Please try again.' : null
  );

  // Legacy account ownership verification state
  const [linkEmail, setLinkEmail] = useState<string | null>(
    searchParams.get('link_required') === 'true' ? searchParams.get('email') || 'your existing account' : null
  );
  const [legacyPassword, setLegacyPassword] = useState('');

  const gisButtonRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isAuthenticated && user) {
      navigate(user.onboarding_completed === false ? '/onboarding' : '/app', { replace: true });
    }
  }, [isAuthenticated, user, navigate]);

  useEffect(() => {
    let mounted = true;
    authApi
      .config()
      .then((res) => {
        if (mounted) setAuthConfig(res.data);
      })
      .catch(() => {
        if (mounted) setErrorMsg('Unable to reach the authentication server. Please check your connection.');
      })
      .finally(() => {
        if (mounted) setLoadingConfig(false);
      });
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    const clientId = authConfig?.google_client_id || import.meta.env.VITE_GOOGLE_CLIENT_ID;
    if (!clientId || !gisButtonRef.current || !window.google?.accounts?.id) return;

    window.google.accounts.id.initialize({
      client_id: clientId,
      callback: async (response) => {
        if (!response.credential) {
          setErrorMsg('Google sign-in popup was closed before completing.');
          return;
        }
        setSubmitting(true);
        setErrorMsg(null);
        try {
          const res = await authApi.googleToken(response.credential);
          if (res.data.link_required) {
            setLinkEmail(res.data.email);
            return;
          }
          setUser(res.data.user);
          toast.success('Signed in with Google');
          navigate(res.data.user.onboarding_completed === false ? '/onboarding' : '/app', { replace: true });
        } catch (err) {
          setErrorMsg(getApiErrorMessage(err, 'Google sign-in failed. Please try again.'));
        } finally {
          setSubmitting(false);
        }
      },
    });

    gisButtonRef.current.innerHTML = '';
    window.google.accounts.id.renderButton(gisButtonRef.current, {
      theme: 'outline',
      size: 'large',
      width: 340,
      text: 'continue_with',
      shape: 'rectangular',
    });
  }, [authConfig, navigate, setUser]);

  const handleOAuthRedirect = () => {
    setErrorMsg(null);
    window.location.href = authApi.googleStartUrl('/app');
  };

  const handleLegacyLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!legacyPassword) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await authApi.linkLegacy(legacyPassword);
      setUser(res.data.user);
      toast.success('Existing account securely linked to Google!');
      navigate(res.data.user.onboarding_completed === false ? '/onboarding' : '/app', { replace: true });
    } catch (err) {
      setErrorMsg(getApiErrorMessage(err, 'Could not verify account password.'));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas flex flex-col justify-between p-6">
      <div className="max-w-5xl w-full mx-auto">
        <Link
          to="/"
          className="inline-flex items-center gap-2 text-sm text-ink-muted hover:text-ink transition-colors"
        >
          <ArrowLeft size={16} />
          Back to ReUseX
        </Link>
      </div>

      <main className="max-w-md w-full mx-auto my-8 bg-surface border border-border rounded-2xl p-8 shadow-sm">
        <div className="flex items-center gap-2.5 mb-6">
          <div className="w-9 h-9 rounded-lg bg-brand text-accent flex items-center justify-center font-bold text-base">
            R
          </div>
          <div>
            <span className="text-lg font-semibold text-ink tracking-tight">ReUseX</span>
            <p className="text-xs text-ink-muted">Campus Resource Sharing Platform</p>
          </div>
        </div>

        {linkEmail ? (
          <div>
            <div className="flex items-center gap-2 text-brand mb-2">
              <Lock size={18} />
              <h1 className="text-xl font-semibold text-ink">Link Existing Account</h1>
            </div>
            <p className="text-sm text-ink-muted mb-5">
              An account already exists for <strong className="text-ink">{linkEmail}</strong>. Enter your previous
              password once to prove ownership and bind your Google account.
            </p>
            <form onSubmit={handleLegacyLink} className="space-y-4">
              <div>
                <label htmlFor="legacy-password" className="block text-sm font-medium text-ink mb-1.5">
                  Existing Account Password
                </label>
                <input
                  id="legacy-password"
                  type="password"
                  required
                  value={legacyPassword}
                  onChange={(e) => setLegacyPassword(e.target.value)}
                  placeholder="Enter your previous password"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-border bg-canvas text-ink text-sm focus:outline-none focus:ring-2 focus:ring-brand/30 focus:border-brand"
                />
              </div>
              {errorMsg && (
                <div role="alert" className="p-3 rounded-lg bg-danger/10 border border-danger/20 text-danger text-sm flex gap-2">
                  <AlertCircle size={16} className="flex-shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}
              <button
                type="submit"
                disabled={submitting}
                className="w-full py-2.5 px-4 rounded-lg bg-brand text-white text-sm font-medium hover:bg-brand-light disabled:opacity-60 transition-colors"
              >
                {submitting ? 'Verifying...' : 'Verify & Link Google Account'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setLinkEmail(null);
                  setLegacyPassword('');
                  setErrorMsg(null);
                }}
                className="w-full py-2 text-xs text-ink-muted hover:text-ink"
              >
                Cancel and use a different Google account
              </button>
            </form>
          </div>
        ) : (
          <div>
            <h1 className="text-2xl font-semibold text-ink mb-2">Sign in to ReUseX</h1>
            <p className="text-sm text-ink-muted mb-6">
              Use your Google account to sign in or create your campus profile. Institutional membership is verified
              after sign-in.
            </p>

            {errorMsg && (
              <div
                role="alert"
                className="mb-5 p-3.5 rounded-xl bg-danger/10 border border-danger/20 text-danger text-sm flex items-start gap-2.5"
              >
                <AlertCircle size={17} className="flex-shrink-0 mt-0.5" />
                <div className="flex-1">
                  <p>{errorMsg}</p>
                </div>
              </div>
            )}

            {loadingConfig ? (
              <div className="py-8 flex flex-col items-center gap-2 text-sm text-ink-muted">
                <RefreshCw size={18} className="animate-spin text-brand" />
                <span>Checking authentication configuration...</span>
              </div>
            ) : (
              <div className="space-y-4">
                {authConfig?.google_oauth_enabled && (
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={handleOAuthRedirect}
                    className="w-full flex items-center justify-center gap-3 px-4 py-3 rounded-xl border border-border-strong bg-surface hover:bg-surface-muted text-ink font-medium text-sm transition-colors shadow-xs disabled:opacity-60"
                  >
                    <svg className="w-5 h-5" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="#4285F4"
                        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                      />
                    </svg>
                    <span>{submitting ? 'Signing in...' : 'Continue with Google'}</span>
                  </button>
                )}

                {authConfig?.google_gis_enabled && (
                  <div className="flex flex-col items-center">
                    <div ref={gisButtonRef} className="min-h-[40px]" />
                  </div>
                )}

                {!authConfig?.google_oauth_enabled && !authConfig?.google_gis_enabled && (
                  <div className="p-4 rounded-xl bg-warning/10 border border-warning/25 text-sm text-ink">
                    <p className="font-medium mb-1">Google Sign-In Not Configured</p>
                    <p className="text-ink-muted text-xs">
                      Set <code className="bg-surface-muted px-1 rounded">GOOGLE_CLIENT_ID</code> and{' '}
                      <code className="bg-surface-muted px-1 rounded">GOOGLE_CLIENT_SECRET</code> in the backend
                      environment to enable Google authentication.
                    </p>
                  </div>
                )}
              </div>
            )}

            <div className="mt-6 pt-5 border-t border-border-subtle space-y-2.5 text-xs text-ink-muted">
              <div className="flex items-center gap-2">
                <ShieldCheck size={14} className="text-success flex-shrink-0" />
                <span>Server-managed HttpOnly session cookies (no tokens in localStorage)</span>
              </div>
              <div className="flex items-center gap-2">
                <CheckCircle2 size={14} className="text-success flex-shrink-0" />
                <span>Requests only basic Google profile, email, and OpenID identity</span>
              </div>
            </div>
          </div>
        )}
      </main>

      <footer className="max-w-5xl w-full mx-auto text-center text-xs text-ink-muted flex items-center justify-center gap-4">
        <Link to="/privacy" className="hover:text-ink underline-offset-2 hover:underline">
          Privacy Policy
        </Link>
        <span>&middot;</span>
        <Link to="/terms" className="hover:text-ink underline-offset-2 hover:underline">
          Terms &amp; Sharing Guidelines
        </Link>
      </footer>
    </div>
  );
}
