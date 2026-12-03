import { create } from 'zustand';

export interface User {
  id: string;
  email: string;
  name: string;
  role: 'student' | 'faculty' | 'department_admin' | 'lab_manager' | 'club_org' | 'campus_admin';
  department_id: string | null;
  department_name?: string | null;
  institution_id?: string | null;
  institution_name?: string | null;
  membership_status?: 'pending' | 'approved' | 'rejected' | 'suspended' | null;
  onboarding_completed?: boolean;
  is_verified?: boolean;
  avatar_url?: string | null;
  bio?: string | null;
  contact_number?: string | null;
  building?: string | null;
  room_number?: string | null;
  reliability_score?: number;
  response_rate?: number;
  total_loans?: number;
  successful_returns?: number;
}

interface AuthState {
  user: User | null;
  isAuthenticated: boolean;
  authChecked: boolean;
  setUser: (user: User | null) => void;
  setAuthChecked: (checked: boolean) => void;
  updateUser: (updates: Partial<User>) => void;
  clearAuth: () => void;
}

export const useAuthStore = create<AuthState>((set) => ({
  user: null,
  isAuthenticated: false,
  authChecked: false,
  setUser: (user) =>
    set({
      user,
      isAuthenticated: Boolean(user),
      authChecked: true,
    }),
  setAuthChecked: (checked) => set({ authChecked: checked }),
  updateUser: (updates) =>
    set((state) => ({
      user: state.user ? { ...state.user, ...updates } : null,
    })),
  clearAuth: () =>
    set({
      user: null,
      isAuthenticated: false,
      authChecked: true,
    }),
}));

interface NotificationState {
  unreadCount: number;
  setUnreadCount: (count: number) => void;
  decrement: () => void;
  reset: () => void;
}

export const useNotificationStore = create<NotificationState>((set) => ({
  unreadCount: 0,
  setUnreadCount: (count) => set({ unreadCount: count }),
  decrement: () => set((s) => ({ unreadCount: Math.max(0, s.unreadCount - 1) })),
  reset: () => set({ unreadCount: 0 }),
}));
