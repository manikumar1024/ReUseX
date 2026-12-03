import axios from 'axios';
import { useAuthStore } from '../store';

const DEFAULT_API_BASE = import.meta.env.PROD ? '/api' : 'http://localhost:4000/api';
export const API_BASE = (import.meta.env.VITE_API_URL || DEFAULT_API_BASE).replace(/\/+$/, '');
export const API_ORIGIN = API_BASE.startsWith('http') ? API_BASE.replace(/\/api$/, '') : '';

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

export function getApiErrorMessage(err: unknown, fallback = 'Something went wrong. Please try again.'): string {
  const axiosErr = err as { response?: { data?: { error?: string | { message?: string }; message?: string } }; message?: string };
  const data = axiosErr?.response?.data;
  if (typeof data?.error === 'string') return data.error;
  if (data?.error && typeof data.error === 'object' && typeof data.error.message === 'string') {
    return data.error.message;
  }
  if (typeof data?.message === 'string') return data.message;
  if (axiosErr?.message === 'Network Error') {
    return 'Unable to reach the server. Please check your connection and try again.';
  }
  return fallback;
}

export const api = axios.create({
  baseURL: API_BASE,
  timeout: 30000,
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
});

// Attach CSRF token on state-changing requests
api.interceptors.request.use((config) => {
  const method = (config.method || 'get').toUpperCase();
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const csrf = readCookie('reusex_csrf');
    if (csrf) {
      config.headers['X-CSRF-Token'] = csrf;
    }
  }
  return config;
});

// Handle 401 session expiration cleanly
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      const reqUrl = String(error.config?.url || '');
      useAuthStore.getState().clearAuth();
      const publicPaths = ['/', '/login', '/privacy', '/terms'];
      if (!reqUrl.includes('/auth/me') && !publicPaths.includes(window.location.pathname)) {
        window.location.href = '/login?auth_error=SESSION_EXPIRED';
      }
    }
    return Promise.reject(error);
  }
);

// ── Auth ─────────────────────────────────────────────────────────
export const authApi = {
  config: () => api.get('/auth/config'),
  institutions: () => api.get('/auth/institutions'),
  googleStartUrl: (redirect = '/app') => `${API_BASE}/auth/google/start?redirect=${encodeURIComponent(redirect)}`,
  googleToken: (credential: string) => api.post('/auth/google/token', { credential }),
  linkLegacy: (password: string) => api.post('/auth/migrate-legacy', { password }),
  completeOnboarding: (data: Record<string, unknown>) => api.post('/auth/onboarding', data),
  logout: () => api.post('/auth/logout'),
  me: () => api.get('/auth/me'),
  updateMe: (data: Record<string, unknown>) => api.patch('/auth/me', data),
};

// ── Resources ────────────────────────────────────────────────────
export const resourceApi = {
  list: (params?: Record<string, string>) => api.get('/resources', { params }),
  listMine: (params?: Record<string, string>) => api.get('/resources/mine', { params }),
  listSaved: () => api.get('/resources/saved'),
  get: (id: string) => api.get(`/resources/${id}`),
  create: (data: FormData | Record<string, unknown>) =>
    api.post('/resources', data, {
      headers: data instanceof FormData ? { 'Content-Type': 'multipart/form-data' } : {},
    }),
  update: (id: string, data: Record<string, unknown>) => api.patch(`/resources/${id}`, data),
  delete: (id: string) => api.delete(`/resources/${id}`),
  request: (id: string, data: Record<string, unknown>) => api.post(`/resources/${id}/request`, data),
  save: (id: string) => api.post(`/resources/${id}/save`),
  unsave: (id: string) => api.delete(`/resources/${id}/save`),
  report: (id: string, data: { reason: string; details?: string }) => api.post(`/resources/${id}/report`, data),
  getQR: (id: string) => api.get(`/resources/${id}/qr`),
  categories: () => api.get('/resources/categories'),
};

// ── Requirements ─────────────────────────────────────────────────
export const requirementApi = {
  create: (data: Record<string, unknown>) => api.post('/requirements', data),
  list: () => api.get('/requirements'),
  getMatches: (id: string, refresh?: boolean) => api.get(`/requirements/${id}/matches`, { params: { refresh } }),
};

// ── Search ───────────────────────────────────────────────────────
export const searchApi = {
  search: (q: string, filters?: Record<string, string>) => api.get('/search', { params: { q, ...filters } }),
  semantic: (q: string, filters?: Record<string, unknown>) => api.post('/search/semantic', { q, ...filters }),
};

// ── Loans ────────────────────────────────────────────────────────
export const loanApi = {
  list: (type?: string, status?: string) => api.get('/loans', { params: { type, status } }),
  get: (id: string) => api.get(`/loans/${id}`),
  update: (id: string, action: string, notes?: string) => api.patch(`/loans/${id}`, { action, notes }),
  handover: (id: string, qrCode: string) => api.post(`/loans/${id}/handover`, { qr_code: qrCode }),
  requestReturn: (id: string) => api.post(`/loans/${id}/return-request`),
  return: (id: string, qrCode: string, note?: string) =>
    api.post(`/loans/${id}/return`, { qr_code: qrCode, condition_note: note }),
};

// ── AI ───────────────────────────────────────────────────────────
export const aiApi = {
  extractRequirement: (query: string) => api.post('/ai/extract-requirement', { query }),
  classifyResource: (text: string) => api.post('/ai/classify-resource', { text }),
};

// ── RAG ──────────────────────────────────────────────────────────
export const ragApi = {
  query: (question: string) => api.post('/rag/query', { question }),
};

// ── Notifications ────────────────────────────────────────────────
export const notificationApi = {
  list: (unreadOnly?: boolean) => api.get('/notifications', { params: { unread_only: unreadOnly } }),
  markRead: (id: string) => api.patch(`/notifications/${id}/read`),
  markAllRead: () => api.patch('/notifications/read-all'),
};

// ── Impact ───────────────────────────────────────────────────────
export const impactApi = {
  campus: () => api.get('/impact'),
  personal: () => api.get('/impact/my'),
  trend: () => api.get('/impact/trend'),
};

// ── Admin ────────────────────────────────────────────────────────
export const adminApi = {
  analytics: () => api.get('/admin/analytics'),
  underutilized: () => api.get('/admin/underutilized'),
  users: (params?: Record<string, string>) => api.get('/admin/users', { params }),
  updateUser: (id: string, data: Record<string, unknown>) => api.patch(`/admin/users/${id}`, data),
  circularityScore: () => api.get('/admin/circularity-score'),
  memberships: (status = 'pending') => api.get('/admin/memberships', { params: { status } }),
  reviewMembership: (id: string, data: { status: string; role?: string; notes?: string }) =>
    api.patch(`/admin/memberships/${id}`, data),
  reports: (status = 'open') => api.get('/admin/reports', { params: { status } }),
  reviewReport: (id: string, data: { status: string; resolution_notes?: string; resource_action?: string }) =>
    api.patch(`/admin/reports/${id}`, data),
  overdueLoans: () => api.get('/admin/overdue-loans'),
  auditLogs: () => api.get('/admin/audit-logs'),
  createCategory: (data: Record<string, unknown>) => api.post('/admin/categories', data),
  createDepartment: (data: Record<string, unknown>) => api.post('/admin/departments', data),
  knowledgeBase: () => api.get('/admin/knowledge-base'),
  addDocument: (data: Record<string, unknown>) => api.post('/admin/knowledge-base', data),
};

// ── Stats ────────────────────────────────────────────────────────
export const statsApi = {
  platform: () => api.get('/stats'),
};

// ── Users ────────────────────────────────────────────────────────
export const userApi = {
  getProfile: (id: string) => api.get(`/users/${id}`),
  submitReview: (data: Record<string, unknown>) => api.post('/users/reviews', data),
};
