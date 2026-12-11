import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Bell,
  FileSpreadsheet,
  IndianRupee,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Settings,
  Tv,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import { BrandLogo } from '../../components/BrandLogo.tsx';
import { useAuth } from '../../context/AuthContext.tsx';
import { apiFetch } from '../../lib/api.ts';
import { formatDateDDMMYYYY, formatMonthLabel, getISTParts } from '../../shared/date.ts';

export const OWNER_MAIN_NAV = [
  { path: '/owner/dashboard', label: 'Dashboard', Icon: LayoutDashboard },
  { path: '/owner/cable-customers', label: 'Cable TV', Icon: Tv },
  { path: '/owner/internet-customers', label: 'Internet', Icon: Wifi },
  { path: '/owner/customers', label: 'All Customers', Icon: Users },
  { path: '/owner/collect', label: 'Collect Payment', Icon: IndianRupee },
  { path: '/owner/outstanding', label: 'Pending', Icon: AlertCircle },
  { path: '/owner/whatsapp', label: 'WhatsApp', Icon: MessageSquare },
  { path: '/owner/reports', label: 'Reports', Icon: FileSpreadsheet },
] as const;

export const OWNER_MOBILE_NAV = [
  { path: '/owner/dashboard', label: 'Dashboard', Icon: LayoutDashboard },
  { path: '/owner/cable-customers', label: 'Cable TV', Icon: Tv },
  { path: '/owner/internet-customers', label: 'Internet', Icon: Wifi },
  { path: '/owner/collect', label: 'Collect', Icon: IndianRupee },
  { path: '/owner/outstanding', label: 'Pending', Icon: AlertCircle },
] as const;

const SETTINGS_PATHS = [
  '/owner/settings',
  '/owner/backup',
  '/owner/users',
  '/owner/plans',
  '/owner/historical-import',
  '/owner/workers',
  '/owner/audit-logs',
  '/owner/notifications',
  '/owner/calendar',
  '/owner/previous-monthly-accounts',
  '/owner/monthly-accounts',
];

function getActiveSectionLabel(currentPath: string): string {
  if (currentPath.startsWith('/owner/cable-customers')) return 'Cable TV';
  if (currentPath.startsWith('/owner/internet-customers')) return 'Internet';
  if (currentPath.startsWith('/owner/customers')) return 'All Customers';
  if (currentPath.startsWith('/owner/collect')) return 'Collect Payment';
  if (currentPath.startsWith('/owner/outstanding')) return 'Pending';
  if (currentPath.startsWith('/owner/whatsapp')) return 'WhatsApp';
  if (
    currentPath.startsWith('/owner/reports') ||
    currentPath.startsWith('/owner/closing') ||
    currentPath.startsWith('/owner/approvals') ||
    currentPath.startsWith('/owner/payments') ||
    currentPath.startsWith('/owner/daily-collections') ||
    currentPath.startsWith('/owner/receipt')
  ) {
    return 'Reports';
  }
  if (SETTINGS_PATHS.some((p) => currentPath.startsWith(p))) return 'Settings';
  return 'Dashboard';
}

export const OwnerLayout: React.FC<{
  currentPath: string;
  onNavigate: (path: string) => void;
  children: React.ReactNode;
}> = ({ currentPath, onNavigate, children }) => {
  const { user, business, logout } = useAuth();
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const ist = getISTParts();

  useEffect(() => {
    let active = true;
    const fetchUnread = () => {
      apiFetch<{ unreadCount: number }>('/api/admin/notifications')
        .then((r) => {
          if (active) setUnreadCount(r.unreadCount || 0);
        })
        .catch(() => {});
    };
    fetchUnread();
    window.addEventListener('cablenet:notifications-updated', fetchUnread);
    return () => {
      active = false;
      window.removeEventListener('cablenet:notifications-updated', fetchUnread);
    };
  }, [currentPath]);

  const activeLabel = getActiveSectionLabel(currentPath);

  const isNavActive = (path: string) => {
    if (path === '/owner/dashboard') return currentPath === '/owner/dashboard' || currentPath === '/owner';
    if (path === '/owner/cable-customers') return currentPath.startsWith('/owner/cable-customers');
    if (path === '/owner/internet-customers') return currentPath.startsWith('/owner/internet-customers');
    if (path === '/owner/customers') return currentPath.startsWith('/owner/customers');
    if (path === '/owner/collect') return currentPath.startsWith('/owner/collect');
    if (path === '/owner/outstanding') return currentPath.startsWith('/owner/outstanding');
    if (path === '/owner/whatsapp') return currentPath.startsWith('/owner/whatsapp');
    if (path === '/owner/reports') {
      return (
        currentPath.startsWith('/owner/reports') ||
        currentPath.startsWith('/owner/closing') ||
        currentPath.startsWith('/owner/approvals') ||
        currentPath.startsWith('/owner/payments') ||
        currentPath.startsWith('/owner/daily-collections') ||
        currentPath.startsWith('/owner/receipt')
      );
    }
    return currentPath.startsWith(path);
  };

  const isSettingsActive = SETTINGS_PATHS.some((p) => currentPath.startsWith(p));

  const renderSidebar = () => (
    <div className="flex flex-col h-full bg-white border-r border-slate-200 w-60">
      <div className="px-5 h-14 border-b border-slate-200 flex items-center justify-between">
        <button
          type="button"
          onClick={() => {
            onNavigate('/owner/dashboard');
            setSidebarOpen(false);
          }}
          className="flex items-center gap-2.5 min-w-0 cursor-pointer text-left"
        >
          <BrandLogo size={28} />
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-900 truncate">
              {business?.businessName || 'CableNet Manager'}
            </p>
            <p className="text-[11px] text-slate-500">Owner</p>
          </div>
        </button>
        <button
          type="button"
          onClick={() => setSidebarOpen(false)}
          className="lg:hidden text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
          aria-label="Close navigation"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1">
        {OWNER_MAIN_NAV.map((item) => {
          const Icon = item.Icon;
          const active = isNavActive(item.path);
          return (
            <button
              key={item.path}
              type="button"
              onClick={() => {
                onNavigate(item.path);
                setSidebarOpen(false);
              }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                active
                  ? 'bg-blue-700 text-white'
                  : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="px-3 py-3 border-t border-slate-200 space-y-1">
        <button
          type="button"
          onClick={() => {
            onNavigate('/owner/settings');
            setSidebarOpen(false);
          }}
          className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
            isSettingsActive
              ? 'bg-slate-900 text-white'
              : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
          }`}
        >
          <Settings className="w-4 h-4 shrink-0" />
          <span>Settings &amp; Sync</span>
        </button>

        <div className="pt-2 mt-2 border-t border-slate-100 px-2 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-900 truncate">{user?.fullName}</p>
            <p className="text-[11px] text-slate-500 truncate">Owner Account</p>
          </div>
          <button
            type="button"
            onClick={logout}
            title="Sign Out"
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg cursor-pointer shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden lg:block shrink-0 sticky top-0 h-screen">
        {renderSidebar()}
      </aside>

      {/* Mobile Drawer */}
      {sidebarOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => setSidebarOpen(false)} />
          <div className="relative z-10 h-full">{renderSidebar()}</div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col pb-16 lg:pb-0">
        <header className="no-print sticky top-0 z-30 bg-white border-b border-slate-200 px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 text-slate-600 hover:text-slate-900 rounded-lg border border-slate-200 cursor-pointer shrink-0"
              aria-label="Open menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-sm font-bold text-slate-900 truncate">{activeLabel}</span>
              <span className="hidden sm:inline text-slate-300">/</span>
              <span className="hidden sm:inline text-xs text-slate-500 whitespace-nowrap font-mono">
                {formatMonthLabel(ist.yearMonth)} · {formatDateDDMMYYYY(new Date())}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('/owner/notifications')}
              aria-label="Notifications"
              title="Notifications & Approval Alerts"
              className={`relative p-2 rounded-lg border cursor-pointer shrink-0 ${
                currentPath.startsWith('/owner/notifications')
                  ? 'bg-blue-50 border-blue-200 text-blue-700'
                  : 'border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50'
              }`}
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold flex items-center justify-center tabular-nums">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
            </button>
            {!currentPath.startsWith('/owner/collect') && (
              <button
                type="button"
                onClick={() => onNavigate('/owner/collect')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
              >
                <IndianRupee className="w-3.5 h-3.5" />
                Collect Payment
              </button>
            )}
            <button
              type="button"
              onClick={logout}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-6xl w-full mx-auto">{children}</main>

        {/* Mobile Bottom 5-Section Bar */}
        <nav className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white border-t border-slate-200 grid grid-cols-5 h-16">
          {OWNER_MOBILE_NAV.map((item) => {
            const Icon = item.Icon;
            const active = isNavActive(item.path);
            return (
              <button
                key={item.path}
                type="button"
                onClick={() => onNavigate(item.path)}
                className={`flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
                  active ? 'text-blue-700 font-semibold' : 'text-slate-500'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[11px] truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );
};
