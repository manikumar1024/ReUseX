import { useState } from 'react';
import { Outlet, NavLink, useNavigate } from 'react-router-dom';
import { useAuthStore, useNotificationStore, type User as AuthUser } from '../../store';
import { useQuery } from '@tanstack/react-query';
import { authApi, notificationApi } from '../../api';
import {
  LayoutDashboard,
  Search,
  Layers,
  Package,
  PackagePlus,
  Bell,
  LogOut,
  Settings,
  X,
  Menu,
  User,
} from 'lucide-react';
import clsx from 'clsx';

const NAV_ITEMS = [
  { to: '/app', icon: LayoutDashboard, label: 'Dashboard', end: true },
  { to: '/app/search', icon: Search, label: 'Discover' },
  { to: '/app/share', icon: PackagePlus, label: 'Share Resource' },
  { to: '/app/resources', icon: Package, label: 'My Resources' },
  { to: '/app/loans', icon: Layers, label: 'My Loans' },
  { to: '/app/notifications', icon: Bell, label: 'Notifications' },
  { to: '/app/profile', icon: User, label: 'Profile' },
];

const ADMIN_ITEMS = [{ to: '/app/admin', icon: Settings, label: 'Admin Panel' }];

function Logo({ darkText = false }: { darkText?: boolean }) {
  return (
    <div className="flex items-center gap-2.5 select-none">
      <div className="w-7 h-7 bg-accent rounded-md flex items-center justify-center flex-shrink-0">
        <span className="text-brand font-bold text-xs leading-none">RX</span>
      </div>
      <span className={clsx('font-semibold text-[15px] tracking-tight', darkText ? 'text-ink' : 'text-white')}>
        ReUseX
      </span>
    </div>
  );
}

interface NavItemProps {
  to: string;
  icon: React.ElementType;
  label: string;
  end?: boolean;
  badge?: number;
  onNavigate?: () => void;
}

function SidebarNavItem({ to, icon: Icon, label, end, badge, onNavigate }: NavItemProps) {
  return (
    <NavLink
      to={to}
      end={end}
      onClick={onNavigate}
      className={({ isActive }) =>
        clsx(
          'flex items-center gap-2.5 px-3 py-2 rounded-lg text-[13.5px] font-medium transition-all duration-150',
          isActive ? 'bg-white/15 text-white' : 'text-white/70 hover:bg-white/10 hover:text-white'
        )
      }
    >
      <Icon size={16} className="flex-shrink-0" />
      <span className="flex-1 min-w-0 truncate">{label}</span>
      {badge != null && badge > 0 && (
        <span className="ml-auto px-1.5 min-w-[18px] h-[18px] bg-accent text-brand text-[10px] font-bold rounded-full flex items-center justify-center">
          {badge > 99 ? '99+' : badge}
        </span>
      )}
    </NavLink>
  );
}

interface SidebarContentProps {
  user: AuthUser | null;
  isStaff: boolean;
  unreadCount: number;
  onCloseMobile: () => void;
  onLogout: () => void;
}

function SidebarContent({ user, isStaff, unreadCount, onCloseMobile, onLogout }: SidebarContentProps) {
  return (
    <div className="flex flex-col h-full">
      <div className="px-4 pt-5 pb-4 border-b border-white/10">
        <div className="flex items-center justify-between">
          <Logo />
          <button
            type="button"
            className="lg:hidden text-white/60 hover:text-white p-1"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
          >
            <X size={16} />
          </button>
        </div>
        {user?.institution_name && (
          <p className="mt-2 text-[11px] text-white/55 truncate">{user.institution_name}</p>
        )}
      </div>

      <nav className="flex-1 px-2 py-3 overflow-y-auto space-y-0.5" aria-label="Main Navigation">
        {NAV_ITEMS.map((item) => (
          <SidebarNavItem
            key={item.to}
            to={item.to}
            icon={item.icon}
            label={item.label}
            end={item.end}
            badge={item.to === '/app/notifications' ? unreadCount : undefined}
            onNavigate={onCloseMobile}
          />
        ))}

        {isStaff && (
          <>
            <div className="px-3 pt-5 pb-1.5">
              <span className="text-white/35 text-[10px] uppercase tracking-widest font-semibold">
                Administration
              </span>
            </div>
            {ADMIN_ITEMS.map((item) => (
              <SidebarNavItem
                key={item.to}
                to={item.to}
                icon={item.icon}
                label={item.label}
                onNavigate={onCloseMobile}
              />
            ))}
          </>
        )}
      </nav>

      <div className="px-3 py-3 border-t border-white/10">
        <div className="flex items-center gap-2.5">
          <NavLink
            to="/app/profile"
            onClick={onCloseMobile}
            className="flex items-center gap-2.5 flex-1 min-w-0 group hover:opacity-90 transition-opacity"
            title="View & Edit Profile"
          >
            <div className="w-7 h-7 rounded-full bg-accent/20 flex items-center justify-center flex-shrink-0 group-hover:ring-1 group-hover:ring-accent">
              <span className="text-accent text-xs font-semibold">
                {user?.name?.charAt(0).toUpperCase() || 'U'}
              </span>
            </div>
            <div className="flex-1 min-w-0">
              <div className="text-white text-[13px] font-medium truncate leading-tight group-hover:text-accent transition-colors">
                {user?.name}
              </div>
              <div className="text-white/50 text-[11px] capitalize truncate">
                {user?.role?.replace(/_/g, ' ')}
              </div>
            </div>
          </NavLink>
          <button
            type="button"
            onClick={onLogout}
            className="text-white/50 hover:text-white p-1.5 transition-colors rounded-md"
            title="Sign out"
            aria-label="Sign out"
          >
            <LogOut size={14} />
          </button>
        </div>
      </div>
    </div>
  );
}

export default function AppLayout() {
  const { user, clearAuth } = useAuthStore();
  const { unreadCount, setUnreadCount } = useNotificationStore();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);

  const isStaff = ['campus_admin', 'department_admin'].includes(user?.role || '');

  useQuery({
    queryKey: ['notifications-count'],
    queryFn: async () => {
      const res = await notificationApi.list(true);
      setUnreadCount(res.data.unread_count || 0);
      return res.data;
    },
    refetchInterval: 30000,
  });

  const handleLogout = async () => {
    await authApi.logout().catch(() => {});
    clearAuth();
    navigate('/', { replace: true });
  };

  return (
    <div className="flex h-screen bg-canvas overflow-hidden">
      <aside className="hidden lg:flex w-56 flex-shrink-0 bg-brand flex-col h-full">
        <SidebarContent
          user={user}
          isStaff={isStaff}
          unreadCount={unreadCount}
          onCloseMobile={() => setMobileOpen(false)}
          onLogout={handleLogout}
        />
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-black/40"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation menu"
          />
          <aside id="mobile-navigation" role="dialog" aria-modal="true" aria-label="Mobile navigation" className="absolute left-0 top-0 bottom-0 w-56 bg-brand flex flex-col">
            <SidebarContent
              user={user}
              isStaff={isStaff}
              unreadCount={unreadCount}
              onCloseMobile={() => setMobileOpen(false)}
              onLogout={handleLogout}
            />
          </aside>
        </div>
      )}

      <div className="flex-1 flex flex-col overflow-hidden min-w-0">
        <header className="flex lg:hidden items-center justify-between px-4 h-12 bg-surface border-b border-border flex-shrink-0">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="text-ink-muted hover:text-ink p-1"
            aria-label="Open navigation"
            aria-expanded={mobileOpen}
            aria-controls="mobile-navigation"
          >
            <Menu size={20} />
          </button>
          <Logo darkText />
          <NavLink
            to="/app/notifications"
            className="relative p-1 text-ink-muted hover:text-ink"
            aria-label="Notifications"
          >
            <Bell size={18} />
            {unreadCount > 0 && (
              <span className="absolute top-0 right-0 w-3.5 h-3.5 bg-accent text-brand text-[9px] font-bold rounded-full flex items-center justify-center">
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </NavLink>
        </header>

        <header className="hidden lg:flex items-center justify-between px-6 h-12 bg-surface border-b border-border flex-shrink-0">
          <div className="text-sm text-ink-muted">
            Welcome back, <span className="text-ink font-medium">{user?.name?.split(' ')[0]}</span>
          </div>
          <div className="flex items-center gap-2">
            <NavLink
              to="/app/notifications"
              className="relative p-2 text-ink-muted hover:text-ink rounded-lg hover:bg-surface-muted transition-colors"
              aria-label="Notifications"
            >
              <Bell size={16} />
              {unreadCount > 0 && (
                <span className="absolute top-1.5 right-1.5 w-3.5 h-3.5 bg-accent text-brand text-[9px] font-bold rounded-full flex items-center justify-center">
                  {unreadCount > 9 ? '9+' : unreadCount}
                </span>
              )}
            </NavLink>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
