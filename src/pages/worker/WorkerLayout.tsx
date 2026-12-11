import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Bell,
  CalendarCheck,
  History,
  Home,
  IndianRupee,
  LogOut,
  Menu,
  MessageSquare,
  Search,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import { BrandLogo } from '../../components/BrandLogo.tsx';
import { PWAInstallButton } from '../../components/PWAInstallButton.tsx';
import { useAuth } from '../../context/AuthContext.tsx';
import { apiFetch } from '../../lib/api.ts';

export const WORKER_NAV_ITEMS = [
  { path: '/worker/dashboard', label: 'Worker Dashboard', Icon: Home },
  { path: '/worker/pending', label: 'Monthly Pending', Icon: AlertCircle },
  { path: '/worker/collect', label: 'Record Collection', Icon: IndianRupee },
  { path: '/worker/search', label: 'Customer Search', Icon: Search },
  { path: '/worker/whatsapp', label: 'WhatsApp Pending', Icon: MessageSquare },
  { path: '/worker/today', label: "Today's Collections", Icon: CalendarCheck },
  { path: '/worker/history', label: 'Payment History', Icon: History },
  { path: '/worker/notifications', label: 'Notifications', Icon: Bell },
  { path: '/worker/profile', label: 'My Profile', Icon: User },
];

export const WorkerLayout: React.FC<{
  currentPath: string;
  onNavigate: (path: string) => void;
  children: React.ReactNode;
}> = ({ currentPath, onNavigate, children }) => {
  const { user, business, logout } = useAuth();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    apiFetch<{ unreadCount: number }>('/api/admin/notifications')
      .then((r) => setUnreadCount(r.unreadCount))
      .catch(() => {});
  }, [currentPath]);

  const activeLabel = WORKER_NAV_ITEMS.find((i) => currentPath.startsWith(i.path))?.label || 'Field Collection';

  const renderSidebarContent = () => (
    <div className="flex flex-col h-full bg-slate-900 text-slate-200 w-64">
      <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
        <div className="flex items-center gap-2.5 min-w-0">
          <BrandLogo size={30} dark />
          <div className="min-w-0">
            <p className="text-sm font-bold text-white truncate">{business?.businessName || 'CableNet Manager'}</p>
            <p className="text-[11px] text-slate-400">Field Worker Portal</p>
          </div>
        </div>
        <button type="button" onClick={() => setDrawerOpen(false)} className="lg:hidden text-slate-400 hover:text-white p-1">
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {WORKER_NAV_ITEMS.map((item) => {
          const Icon = item.Icon;
          const active = currentPath.startsWith(item.path);
          return (
            <button
              key={item.path}
              type="button"
              onClick={() => {
                onNavigate(item.path);
                setDrawerOpen(false);
              }}
              className={`w-full min-h-[44px] flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
                active ? 'bg-blue-700 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
              }`}
            >
              <span className="flex items-center gap-3">
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </span>
              {item.path === '/worker/notifications' && unreadCount > 0 && (
                <span className="font-mono text-xs font-bold text-amber-300">{unreadCount}</span>
              )}
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-slate-800 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-white truncate">{user?.fullName}</p>
          <p className="text-[11px] text-slate-400 truncate">@{user?.username}</p>
        </div>
        <button
          type="button"
          onClick={logout}
          className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg cursor-pointer"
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
      <aside className="no-print hidden lg:block shrink-0">{renderSidebarContent()}</aside>

      {/* Mobile Drawer */}
      {drawerOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/50" onClick={() => setDrawerOpen(false)} />
          <div className="relative z-10">{renderSidebarContent()}</div>
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col pb-20 lg:pb-0">
        {/* Compact Top Bar (<= 52px) */}
        <header className="no-print sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 h-[52px] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="lg:hidden min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-700 rounded-lg hover:bg-slate-100 cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="text-sm font-bold text-slate-900 truncate">{activeLabel}</span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent('cablenet:open-ai'))}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 cursor-pointer whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">AI</span>
            </button>
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={() => onNavigate('/worker/notifications')}
              className="relative min-w-[40px] min-h-[40px] flex items-center justify-center text-slate-700 rounded-lg hover:bg-slate-100 cursor-pointer"
              aria-label="Notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-red-600" />
              )}
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-6xl w-full mx-auto">{children}</main>

        {/* Mobile Bottom 5-Tab Thumb Bar */}
        <nav className="no-print lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200 grid grid-cols-5 h-16">
          {[
            { path: '/worker/dashboard', label: 'Home', Icon: Home },
            { path: '/worker/pending', label: 'Pending', Icon: AlertCircle },
            { path: '/worker/collect', label: 'Collect', Icon: IndianRupee },
            { path: '/worker/search', label: 'Search', Icon: Search },
            { path: '/worker/today', label: 'Today', Icon: CalendarCheck },
          ].map((tab) => {
            const Icon = tab.Icon;
            const active = currentPath.startsWith(tab.path);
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
                <span className="text-[11px]">{tab.label}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );
};
