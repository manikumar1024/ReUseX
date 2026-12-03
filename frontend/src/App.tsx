import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Toaster } from 'react-hot-toast';
import { lazy, Suspense, useEffect } from 'react';
import { authApi } from './api';
import { useAuthStore } from './store';
import { ErrorBoundary } from './components/ErrorBoundary';
import AppLayout from './components/layout/AppLayout';

import LandingPage from './pages/LandingPage';
import LoginPage from './pages/LoginPage';
import OnboardingPage from './pages/OnboardingPage';
import DashboardPage from './pages/DashboardPage';

const SearchPage = lazy(() => import('./pages/SearchPage'));
const ResourceDetailPage = lazy(() => import('./pages/ResourceDetailPage'));
const PostNeedPage = lazy(() => import('./pages/PostNeedPage'));
const ShareResourcePage = lazy(() => import('./pages/ShareResourcePage'));
const MyLoansPage = lazy(() => import('./pages/MyLoansPage'));
const MyResourcesPage = lazy(() => import('./pages/MyResourcesPage'));
const ImpactPage = lazy(() => import('./pages/ImpactPage'));
const AdminDashboardPage = lazy(() => import('./pages/AdminDashboardPage'));
const KnowledgePage = lazy(() => import('./pages/KnowledgePage'));
const NotificationsPage = lazy(() => import('./pages/NotificationsPage'));
const ProfilePage = lazy(() => import('./pages/ProfilePage'));
const PrivacyPage = lazy(() => import('./pages/PrivacyPage'));
const TermsPage = lazy(() => import('./pages/TermsPage'));
const NotFoundPage = lazy(() => import('./pages/NotFoundPage'));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 30000,
      refetchOnWindowFocus: false,
    },
  },
});

function PageLoader() {
  return (
    <div className="flex items-center justify-center min-h-64" role="status" aria-label="Loading">
      <div className="w-6 h-6 border-2 border-border border-t-brand rounded-full animate-spin" />
    </div>
  );
}

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, authChecked, user } = useAuthStore();
  if (!authChecked) return <PageLoader />;
  if (!isAuthenticated || !user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function VerifiedMemberRoute({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, authChecked, user } = useAuthStore();
  if (!authChecked) return <PageLoader />;
  if (!isAuthenticated || !user) return <Navigate to="/login" replace />;
  if (!user.onboarding_completed || user.membership_status !== 'approved') {
    return <Navigate to="/onboarding" replace />;
  }
  return <>{children}</>;
}

function AdminRoute({ children }: { children: React.ReactNode }) {
  const { user } = useAuthStore();
  if (!['campus_admin', 'department_admin', 'faculty', 'lab_manager'].includes(user?.role || '')) {
    return <Navigate to="/app" replace />;
  }
  return <>{children}</>;
}

function AppIndexRedirect() {
  const { user } = useAuthStore();
  if (user?.role === 'campus_admin' && user.membership_status === 'approved' && user.institution_id) {
    return <Navigate to="/app/admin" replace />;
  }
  return <DashboardPage />;
}

function SessionHydrator() {
  const { setUser, clearAuth } = useAuthStore();

  useEffect(() => {
    let mounted = true;
    authApi
      .me()
      .then((res) => {
        if (mounted) setUser(res.data.user);
      })
      .catch(() => {
        if (mounted) clearAuth();
      });
    return () => {
      mounted = false;
    };
  }, [setUser, clearAuth]);

  return null;
}

export default function App() {
  return (
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        <SessionHydrator />
        <BrowserRouter>
          <Suspense fallback={<PageLoader />}>
            <Routes>
              <Route path="/" element={<LandingPage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/register" element={<Navigate to="/login" replace />} />
              <Route path="/privacy" element={<PrivacyPage />} />
              <Route path="/terms" element={<TermsPage />} />
              <Route
                path="/onboarding"
                element={
                  <ProtectedRoute>
                    <OnboardingPage />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/app"
                element={
                  <VerifiedMemberRoute>
                    <AppLayout />
                  </VerifiedMemberRoute>
                }
              >
                <Route index element={<AppIndexRedirect />} />
                <Route path="search" element={<SearchPage />} />
                <Route path="resources/:id" element={<ResourceDetailPage />} />
                <Route path="resources/:id/edit" element={<ShareResourcePage />} />
                <Route path="post-need" element={<PostNeedPage />} />
                <Route path="share" element={<ShareResourcePage />} />
                <Route path="loans" element={<MyLoansPage />} />
                <Route path="resources" element={<MyResourcesPage />} />
                <Route path="impact" element={<ImpactPage />} />
                <Route path="notifications" element={<NotificationsPage />} />
                <Route path="knowledge" element={<KnowledgePage />} />
                <Route path="profile" element={<ProfilePage />} />
                <Route
                  path="admin"
                  element={
                    <AdminRoute>
                      <AdminDashboardPage />
                    </AdminRoute>
                  }
                />
              </Route>
              <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </Suspense>
        </BrowserRouter>
        <Toaster
          position="top-right"
          toastOptions={{
            duration: 4000,
            style: {
              background: '#17211B',
              color: '#F7F7F4',
              borderRadius: '10px',
              fontSize: '13.5px',
              fontFamily: 'Inter, system-ui, sans-serif',
              boxShadow: '0 4px 12px rgba(23,33,27,0.15)',
            },
            success: { iconTheme: { primary: '#B7E35A', secondary: '#163C2A' } },
            error: { iconTheme: { primary: '#C94A4A', secondary: '#F7F7F4' } },
          }}
        />
      </QueryClientProvider>
    </ErrorBoundary>
  );
}
