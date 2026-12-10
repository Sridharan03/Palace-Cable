import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Bell,
  CalendarCheck,
  CalendarDays,
  CalendarRange,
  CheckSquare,
  CreditCard,
  Database,
  FileCheck,
  FileSpreadsheet,
  History,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Printer,
  Settings,
  ShieldAlert,
  Sparkles,
  Tv,
  Upload,
  UserCheck,
  UserPlus,
  Users,
  Wifi,
  X,
} from 'lucide-react';
import { BrandLogo } from '../../components/BrandLogo.tsx';
import { PWAInstallButton } from '../../components/PWAInstallButton.tsx';
import { useAuth } from '../../context/AuthContext.tsx';
import { apiFetch } from '../../lib/api.ts';
import { formatDateDDMMYYYY, formatMonthLabel, getISTParts } from '../../shared/date.ts';

export const OWNER_NAV_GROUPS = [
  {
    group: 'Overview',
    items: [
      { path: '/owner/dashboard', label: 'Dashboard', Icon: LayoutDashboard },
    ],
  },
  {
    group: 'Customers & Services',
    items: [
      { path: '/owner/cable-customers', label: 'Cable TV Customers', Icon: Tv },
      { path: '/owner/internet-customers', label: 'Internet Customers', Icon: Wifi },
      { path: '/owner/customers', label: 'All Customers', Icon: Users },
      { path: '/owner/customers/new', label: 'Add Customer', Icon: UserPlus },
      { path: '/owner/plans', label: 'Services & Plans', Icon: Tv },
    ],
  },
  {
    group: 'Collections & Ledger',
    items: [
      { path: '/owner/daily-collections', label: 'Daily Collections', Icon: CreditCard },
      { path: '/owner/payments', label: 'Payment History', Icon: History },
      { path: '/owner/monthly-accounts', label: 'Monthly Accounts', Icon: CalendarCheck },
      { path: '/owner/previous-monthly-accounts', label: 'Previous Monthly Accounts', Icon: CalendarRange },
      { path: '/owner/outstanding', label: 'Outstanding Payments', Icon: AlertCircle },
      { path: '/owner/historical-import', label: 'Historical Import', Icon: Upload },
      { path: '/owner/workers', label: 'Worker Monitoring', Icon: UserCheck },
    ],
  },
  {
    group: 'Month-End & Reports',
    items: [
      { path: '/owner/closing', label: 'Monthly Closing', Icon: FileCheck },
      { path: '/owner/approvals', label: 'Approval Center', Icon: CheckSquare },
      { path: '/owner/reports', label: 'Reports (PDF & Excel)', Icon: FileSpreadsheet },
      { path: '/owner/calendar', label: 'Indian Calendar', Icon: CalendarDays },
      { path: '/owner/receipts', label: 'Receipt Management', Icon: Printer },
    ],
  },
  {
    group: 'Administration',
    items: [
      { path: '/owner/whatsapp', label: 'WhatsApp & Support', Icon: MessageSquare },
      { path: '/owner/notifications', label: 'Notifications', Icon: Bell },
      { path: '/owner/audit-logs', label: 'Audit Logs', Icon: ShieldAlert },
      { path: '/owner/settings', label: 'Business Settings', Icon: Settings },
      { path: '/owner/users', label: 'User Management', Icon: Users },
      { path: '/owner/backup', label: 'Backup & Sheets Sync', Icon: Database },
    ],
  },
];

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
    apiFetch<{ unreadCount: number }>('/api/admin/notifications')
      .then((r) => setUnreadCount(r.unreadCount))
      .catch(() => {});
  }, [currentPath]);

  const allNavItems = OWNER_NAV_GROUPS.flatMap((g) => g.items);
  const activeItem =
    allNavItems.find((i) => currentPath === i.path) ||
    [...allNavItems]
      .sort((a, b) => b.path.length - a.path.length)
      .find((i) => currentPath.startsWith(i.path + '/'));

  const renderSidebar = () => (
    <div className="flex flex-col h-full bg-slate-900 text-slate-200 w-64">
      <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
        <div className="flex items-center gap-2.5 min-w-0">
          <BrandLogo size={30} dark />
          <div className="min-w-0">
            <p className="text-sm font-bold text-white truncate">{business?.businessName || 'CableNet Manager'}</p>
            <p className="text-[11px] text-slate-400">Owner Portal</p>
          </div>
        </div>
        <button type="button" onClick={() => setSidebarOpen(false)} className="lg:hidden text-slate-400 hover:text-white p-1">
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {OWNER_NAV_GROUPS.map((grp) => (
          <div key={grp.group}>
            <p className="px-3 text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1.5">
              {grp.group}
            </p>
            <div className="space-y-0.5">
              {grp.items.map((item) => {
                const Icon = item.Icon;
                const active = currentPath === item.path || (item.path !== '/owner/customers' && currentPath.startsWith(item.path + '/'));
                return (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => {
                      onNavigate(item.path);
                      setSidebarOpen(false);
                    }}
                    className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                      active ? 'bg-blue-700 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 truncate">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.path === '/owner/notifications' && unreadCount > 0 && (
                      <span className="font-mono text-[11px] font-bold text-amber-300">{unreadCount}</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="p-4 border-t border-slate-800 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-white truncate">{user?.fullName}</p>
          <p className="text-[11px] text-slate-400 truncate">{user?.email}</p>
        </div>
        <button
          type="button"
          onClick={logout}
          title="Sign Out"
          className="p-2 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden lg:block shrink-0">{renderSidebar()}</aside>

      {/* Mobile Drawer */}
      {sidebarOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-slate-900/50" onClick={() => setSidebarOpen(false)} />
          <div className="relative z-10">{renderSidebar()}</div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="no-print sticky top-0 z-30 bg-white border-b border-slate-200 px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              className="lg:hidden p-2 text-slate-600 hover:text-slate-900 rounded-lg border border-slate-200 cursor-pointer"
              aria-label="Open menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="font-semibold text-slate-900 truncate">{activeItem?.label || 'Owner Portal'}</span>
              <span className="hidden sm:inline text-slate-300">/</span>
              <span className="hidden sm:inline text-xs text-slate-500 whitespace-nowrap">
                {formatMonthLabel(ist.yearMonth)} · {formatDateDDMMYYYY(new Date())}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent('cablenet:open-ai'))}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 cursor-pointer whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">AI Assistant</span>
            </button>
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={() => onNavigate('/owner/notifications')}
              className="relative p-2 text-slate-600 hover:text-slate-900 rounded-lg hover:bg-slate-100 cursor-pointer"
              aria-label="Notifications"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-0.5 -right-0.5 px-1 min-w-[16px] text-center text-[10px] font-bold bg-red-600 text-white rounded-full">
                  {unreadCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={logout}
              className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">{children}</main>
      </div>
    </div>
  );
};
