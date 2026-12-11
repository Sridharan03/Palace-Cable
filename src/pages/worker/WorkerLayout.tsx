import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Bell,
  IndianRupee,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Tv,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import { BrandLogo } from '../../components/BrandLogo.tsx';
import { useAuth } from '../../context/AuthContext.tsx';
import { apiFetch } from '../../lib/api.ts';
import { formatDateDDMMYYYY, getISTParts } from '../../shared/date.ts';

export const WORKER_MAIN_NAV = [
  { path: '/worker/dashboard', label: 'Dashboard', Icon: LayoutDashboard },
  { path: '/worker/cable-customers', label: 'Cable TV', Icon: Tv },
  { path: '/worker/internet-customers', label: 'Internet', Icon: Wifi },
  { path: '/worker/search', label: 'All Customers', Icon: Users },
  { path: '/worker/collect', label: 'Collect Payment', Icon: IndianRupee },
  { path: '/worker/pending', label: 'Pending', Icon: AlertCircle },
  { path: '/worker/whatsapp', label: 'WhatsApp', Icon: MessageSquare },
] as const;

export const WORKER_MOBILE_NAV = [
  { path: '/worker/dashboard', label: 'Dashboard', Icon: LayoutDashboard },
  { path: '/worker/cable-customers', label: 'Cable TV', Icon: Tv },
  { path: '/worker/internet-customers', label: 'Internet', Icon: Wifi },
  { path: '/worker/collect', label: 'Collect', Icon: IndianRupee },
  { path: '/worker/pending', label: 'Pending', Icon: AlertCircle },
] as const;

function getWorkerActiveLabel(currentPath: string): string {
  if (currentPath.startsWith('/worker/cable-customers')) return 'Cable TV';
  if (currentPath.startsWith('/worker/internet-customers')) return 'Internet';
  if (currentPath.startsWith('/worker/search') || currentPath.startsWith('/worker/customers')) return 'All Customers';
  if (currentPath.startsWith('/worker/collect')) return 'Collect Payment';
  if (currentPath.startsWith('/worker/pending')) return 'Pending';
  if (currentPath.startsWith('/worker/whatsapp')) return 'WhatsApp';
  if (currentPath.startsWith('/worker/receipt')) return 'Payment Receipt';
  return 'Dashboard';
}

export const WorkerLayout: React.FC<{
  currentPath: string;
  onNavigate: (path: string) => void;
  children: React.ReactNode;
}> = ({ currentPath, onNavigate, children }) => {
  const { user, business, logout } = useAuth();
  const [drawerOpen, setDrawerOpen] = useState(false);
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

  const activeLabel = getWorkerActiveLabel(currentPath);

  const isNavActive = (path: string) => {
    if (path === '/worker/dashboard') return currentPath === '/worker/dashboard' || currentPath === '/worker';
    if (path === '/worker/cable-customers') return currentPath.startsWith('/worker/cable-customers');
    if (path === '/worker/internet-customers') return currentPath.startsWith('/worker/internet-customers');
    if (path === '/worker/search') {
      return currentPath.startsWith('/worker/search') || currentPath.startsWith('/worker/customers');
    }
    if (path === '/worker/whatsapp') return currentPath.startsWith('/worker/whatsapp');
    return currentPath.startsWith(path);
  };

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full bg-white border-r border-slate-200 w-60">
      <div className="px-5 h-14 border-b border-slate-200 flex items-center justify-between">
        <button
          type="button"
          onClick={() => {
            onNavigate('/worker/dashboard');
            setDrawerOpen(false);
          }}
          className="flex items-center gap-2.5 min-w-0 cursor-pointer text-left"
        >
          <BrandLogo size={28} />
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-900 truncate">
              {business?.businessName || 'CableNet Manager'}
            </p>
            <p className="text-[11px] text-slate-500">Field Worker</p>
          </div>
        </button>
        <button
          type="button"
          onClick={() => setDrawerOpen(false)}
          className="lg:hidden text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
          aria-label="Close navigation"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1">
        {WORKER_MAIN_NAV.map((item) => {
          const Icon = item.Icon;
          const active = isNavActive(item.path);
          return (
            <button
              key={item.path}
              type="button"
              onClick={() => {
                onNavigate(item.path);
                setDrawerOpen(false);
              }}
              className={`w-full min-h-[44px] flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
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

      <div className="p-4 border-t border-slate-200 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-slate-900 truncate">{user?.fullName}</p>
          <p className="text-[11px] text-slate-500 truncate">Worker Account</p>
        </div>
        <button
          type="button"
          onClick={logout}
          className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 rounded-lg cursor-pointer shrink-0"
          title="Sign Out"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden lg:block shrink-0 sticky top-0 h-screen">
        {renderSidebarContent()}
      </aside>

      {/* Mobile Drawer */}
      {drawerOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/40" onClick={() => setDrawerOpen(false)} />
          <div className="relative z-10 h-full">{renderSidebarContent()}</div>
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col pb-16 lg:pb-0">
        <header className="no-print sticky top-0 z-30 bg-white border-b border-slate-200 px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="lg:hidden p-2 text-slate-600 hover:text-slate-900 rounded-lg border border-slate-200 cursor-pointer shrink-0"
              aria-label="Open menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <span className="text-sm font-bold text-slate-900 truncate">{activeLabel}</span>
            <span className="hidden sm:inline text-slate-300">/</span>
            <span className="hidden sm:inline text-xs text-slate-500 font-mono whitespace-nowrap">
              {formatDateDDMMYYYY(new Date())} ({ist.yearMonth})
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => onNavigate('/worker/notifications')}
              aria-label="Notifications"
              title="Notifications"
              className={`relative p-2 rounded-lg border cursor-pointer shrink-0 ${
                currentPath.startsWith('/worker/notifications')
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
            {!currentPath.startsWith('/worker/collect') && (
              <button
                type="button"
                onClick={() => onNavigate('/worker/collect')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg cursor-pointer whitespace-nowrap shrink-0"
              >
                <IndianRupee className="w-3.5 h-3.5" />
                Collect Payment
              </button>
            )}
            <button
              type="button"
              onClick={logout}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-5xl w-full mx-auto">{children}</main>

        {/* Mobile Bottom 5-Tab Bar */}
        <nav className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white border-t border-slate-200 grid grid-cols-5 h-16">
          {WORKER_MOBILE_NAV.map((tab) => {
            const Icon = tab.Icon;
            const active = isNavActive(tab.path);
            return (
              <button
                key={tab.path}
                type="button"
                onClick={() => onNavigate(tab.path)}
                className={`flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
                  active ? 'text-blue-700 font-semibold' : 'text-slate-500'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="text-[11px] truncate">{tab.label}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );
};
