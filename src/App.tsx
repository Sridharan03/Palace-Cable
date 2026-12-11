import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from './context/AuthContext.tsx';
import { OfflineIndicator } from './components/PWAInstallButton.tsx';
import { AIAgentWidget } from './components/AIAgentWidget.tsx';
import { ReceiptView } from './components/ReceiptView.tsx';
import { CustomerStatementView } from './components/CustomerStatementView.tsx';
import { LoginPage } from './pages/auth/LoginPage.tsx';
import { ForgotPasswordPage } from './pages/auth/ForgotPasswordPage.tsx';
import { ResetPasswordPage } from './pages/auth/ResetPasswordPage.tsx';
import { OwnerLayout } from './pages/owner/OwnerLayout.tsx';
import { OwnerDashboard } from './pages/owner/OwnerDashboard.tsx';
import { CustomersPage } from './pages/owner/CustomersPage.tsx';
import { CustomerFormPage } from './pages/owner/CustomerFormPage.tsx';
import { CustomerDetailPage } from './pages/owner/CustomerDetailPage.tsx';
import { ExcelImportWizard } from './pages/owner/ExcelImportWizard.tsx';
import { HistoricalImportPage } from './pages/owner/HistoricalImportPage.tsx';
import { ServicePlansPage } from './pages/owner/ServicePlansPage.tsx';
import { PaymentsRegisterPage } from './pages/owner/PaymentsPages.tsx';
import { MonthlyAccountsPage, OutstandingPaymentsPage, PreviousMonthlyAccountsPage } from './pages/owner/LedgerPages.tsx';
import { WorkerMonitoringPage } from './pages/owner/WorkerMonitoringPage.tsx';
import { ClosingAndReportsPage } from './pages/owner/ClosingAndReportsPage.tsx';
import { IndianCalendarPage } from './pages/owner/IndianCalendarPage.tsx';
import { AuditLogsPage, NotificationsPage } from './pages/owner/NotificationsAndAuditPages.tsx';
import {
  BackupRestorePage,
  UserManagementPage,
} from './pages/owner/SettingsAndUsersPages.tsx';
import { OwnerSettingsHub } from './pages/owner/OwnerSettingsHub.tsx';
import { WhatsAppPage } from './pages/owner/WhatsAppPage.tsx';
import { CollectPaymentPage } from './pages/shared/CollectPaymentPage.tsx';
import { WorkerLayout } from './pages/worker/WorkerLayout.tsx';
import { WorkerDashboard } from './pages/worker/WorkerDashboard.tsx';
import {
  WorkerCustomerDetail,
  WorkerCustomerSearch,
  WorkerPendingCollections,
} from './pages/worker/WorkerCustomersPages.tsx';
import { WorkerRecordPaymentPage } from './pages/worker/WorkerRecordPaymentPage.tsx';
import { WorkerCollectionsListPage, WorkerProfilePage } from './pages/worker/WorkerHistoryAndProfilePages.tsx';

function getCurrentFullRoute(): string {
  return `${window.location.pathname}${window.location.search}`;
}

function parseNumericParam(segment: string | undefined): number | null {
  if (!segment) return null;
  const n = Number(segment);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export default function App() {
  const { user, loading, dbError, isMockDb, refreshSession } = useAuth();
  const [route, setRoute] = useState<string>(getCurrentFullRoute);

  const navigate = useCallback((target: string, replace = false) => {
    const normalized = target.startsWith('/') ? target : `/${target}`;
    if (normalized === getCurrentFullRoute()) return;
    if (replace) {
      window.history.replaceState(null, '', normalized);
    } else {
      window.history.pushState(null, '', normalized);
    }
    setRoute(normalized);
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  useEffect(() => {
    const onPopState = () => setRoute(getCurrentFullRoute());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const [pathname, searchString] = route.split('?');
  const searchParams = new URLSearchParams(searchString || '');

  useEffect(() => {
    if (loading) return;
    if (!user) {
      if (pathname !== '/login' && pathname !== '/forgot-password' && pathname !== '/reset-password' && pathname !== '/') {
        navigate('/login', true);
      }
      return;
    }

    if (user.role === 'OWNER' && !pathname.startsWith('/owner')) {
      navigate('/owner/dashboard', true);
    } else if (user.role === 'WORKER' && !pathname.startsWith('/worker')) {
      navigate('/worker/dashboard', true);
    }
  }, [loading, user, pathname, navigate]);

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="bg-white border border-slate-200 rounded-xl px-6 py-5 shadow-sm text-sm font-medium text-slate-600">
          Loading CableNet Manager...
        </div>
      </div>
    );
  }

  if (!user) {
    if (pathname === '/forgot-password') {
      return (
        <>
          <ForgotPasswordPage
            onBackLogin={() => navigate('/login')}
            onNavigateReset={() => navigate('/reset-password')}
          />
          <OfflineIndicator />
        </>
      );
    }
    if (pathname === '/reset-password') {
      return (
        <>
          <ResetPasswordPage onBackLogin={() => navigate('/login')} />
          <OfflineIndicator />
        </>
      );
    }
    return (
      <>
        <LoginPage onNavigateForgot={() => navigate('/forgot-password')} />
        <OfflineIndicator />
      </>
    );
  }

  const segments = pathname.split('/').filter(Boolean);

  if (user.role === 'OWNER') {
    const renderOwnerContent = () => {
      if (pathname === '/owner/customers/new') {
        const svcParam = (searchParams.get('service') || 'ALL').toUpperCase();
        const initialService = svcParam === 'CABLE' || svcParam === 'INTERNET' ? svcParam : 'ALL';
        const backPath =
          initialService === 'CABLE'
            ? '/owner/cable-customers'
            : initialService === 'INTERNET'
            ? '/owner/internet-customers'
            : '/owner/customers';
        return (
          <CustomerFormPage
            initialService={initialService}
            onSaved={(id) => navigate(`/owner/customers/${id}`)}
            onCancel={() => navigate(backPath)}
          />
        );
      }

      if (pathname === '/owner/customers/import') {
        const svcParam = (searchParams.get('service') || 'ALL').toUpperCase();
        const initialService = svcParam === 'CABLE' || svcParam === 'INTERNET' ? svcParam : 'ALL';
        const backPath =
          initialService === 'CABLE'
            ? '/owner/cable-customers'
            : initialService === 'INTERNET'
            ? '/owner/internet-customers'
            : '/owner/customers';
        return (
          <ExcelImportWizard
            initialService={initialService}
            onBack={() => navigate(backPath)}
            onComplete={(importedMode) =>
              navigate(
                importedMode === 'CABLE'
                  ? '/owner/cable-customers'
                  : importedMode === 'INTERNET'
                  ? '/owner/internet-customers'
                  : backPath
              )
            }
          />
        );
      }

      if (segments[0] === 'owner' && segments[1] === 'customers' && segments[3] === 'edit') {
        const cid = parseNumericParam(segments[2]);
        if (cid) {
          return (
            <CustomerFormPage
              customerId={cid}
              onSaved={(id) => navigate(`/owner/customers/${id}`)}
              onCancel={() => navigate(`/owner/customers/${cid}`)}
            />
          );
        }
      }

      if (segments[0] === 'owner' && segments[1] === 'customers' && segments.length === 3) {
        const cid = parseNumericParam(segments[2]);
        if (cid) {
          return <CustomerDetailPage customerId={cid} onNavigate={navigate} />;
        }
      }

      if (pathname === '/owner/cable-customers') {
        return <CustomersPage key="cable" initialService="CABLE" onNavigate={navigate} />;
      }

      if (pathname === '/owner/internet-customers') {
        return <CustomersPage key="internet" initialService="INTERNET" onNavigate={navigate} />;
      }

      if (pathname === '/owner/customers') {
        const svcParam = (searchParams.get('service') || 'ALL').toUpperCase();
        const initialService = svcParam === 'CABLE' || svcParam === 'INTERNET' ? svcParam : 'ALL';
        return <CustomersPage key={`all-${initialService}`} initialService={initialService} onNavigate={navigate} />;
      }

      if (segments[0] === 'owner' && segments[1] === 'collect' && segments.length === 3) {
        const cid = parseNumericParam(segments[2]);
        const svcParam = (searchParams.get('service') || '').toUpperCase();
        const initialService = svcParam === 'CABLE' || svcParam === 'INTERNET' ? svcParam : undefined;
        return (
          <CollectPaymentPage
            role="OWNER"
            initialCustomerId={cid || undefined}
            initialService={initialService}
            onNavigate={navigate}
          />
        );
      }

      if (pathname === '/owner/collect') {
        const svcParam = (searchParams.get('service') || '').toUpperCase();
        const initialService = svcParam === 'CABLE' || svcParam === 'INTERNET' ? svcParam : undefined;
        return <CollectPaymentPage role="OWNER" initialService={initialService} onNavigate={navigate} />;
      }

      if (pathname === '/owner/plans') {
        return <ServicePlansPage />;
      }

      if (pathname === '/owner/daily-collections') {
        return (
          <PaymentsRegisterPage
            mode="daily"
            onOpenReceipt={(id) => navigate(`/owner/receipt/${id}`)}
            onNavigate={navigate}
          />
        );
      }

      if (pathname === '/owner/payments') {
        return (
          <PaymentsRegisterPage
            mode="history"
            onOpenReceipt={(id) => navigate(`/owner/receipt/${id}`)}
            onNavigate={navigate}
          />
        );
      }

      if (pathname === '/owner/receipts') {
        return (
          <PaymentsRegisterPage
            mode="receipts"
            onOpenReceipt={(id) => navigate(`/owner/receipt/${id}`)}
            onNavigate={navigate}
          />
        );
      }

      if (segments[0] === 'owner' && segments[1] === 'receipt' && segments.length === 3) {
        const pid = parseNumericParam(segments[2]);
        if (pid) {
          return <ReceiptView paymentId={pid} onBack={() => window.history.back()} />;
        }
      }

      if (pathname === '/owner/monthly-accounts') {
        return (
          <MonthlyAccountsPage
            initialMonth={searchParams.get('month') || undefined}
            onNavigate={navigate}
            onOpenStatement={(customerId, month) =>
              navigate(`/owner/statement/${customerId}?month=${encodeURIComponent(month)}`)
            }
          />
        );
      }

      if (pathname === '/owner/previous-monthly-accounts') {
        return (
          <PreviousMonthlyAccountsPage
            initialMonth={searchParams.get('month') || 'ALL'}
            onNavigate={navigate}
            onOpenStatement={(customerId, month) =>
              navigate(`/owner/statement/${customerId}?month=${encodeURIComponent(month)}`)
            }
          />
        );
      }

      if (segments[0] === 'owner' && segments[1] === 'statement' && segments.length === 3) {
        const cid = parseNumericParam(segments[2]);
        if (cid) {
          return (
            <CustomerStatementView
              customerId={cid}
              initialMonth={searchParams.get('month') || undefined}
              onBack={() => window.history.back()}
            />
          );
        }
      }

      if (pathname === '/owner/outstanding') {
        const svcParam = (searchParams.get('service') || 'ALL').toUpperCase();
        const initialService = svcParam === 'CABLE' || svcParam === 'INTERNET' ? svcParam : 'ALL';
        return (
          <OutstandingPaymentsPage
            initialService={initialService}
            onNavigate={navigate}
            onOpenStatement={(customerId, month) =>
              navigate(`/owner/statement/${customerId}?month=${encodeURIComponent(month)}`)
            }
            onPaymentRecorded={(paymentId) => navigate(`/owner/receipt/${paymentId}`)}
          />
        );
      }

      if (pathname === '/owner/historical-import') {
        return <HistoricalImportPage onNavigate={navigate} />;
      }

      if (pathname === '/owner/workers') {
        return <WorkerMonitoringPage />;
      }

      if (pathname === '/owner/closing') {
        return <ClosingAndReportsPage initialTab="closing" />;
      }

      if (pathname === '/owner/approvals') {
        return <ClosingAndReportsPage initialTab="approvals" />;
      }

      if (pathname === '/owner/reports') {
        return <ClosingAndReportsPage initialTab="reports" />;
      }

      if (pathname === '/owner/calendar') {
        return <IndianCalendarPage onNavigate={navigate} />;
      }

      if (pathname === '/owner/notifications') {
        return <NotificationsPage onNavigate={navigate} />;
      }

      if (pathname === '/owner/whatsapp') {
        return <WhatsAppPage />;
      }

      if (pathname === '/owner/audit-logs') {
        return <AuditLogsPage />;
      }

      if (pathname === '/owner/settings') {
        const validTabs = ['sync', 'business', 'users', 'plans', 'workers', 'whatsapp', 'import', 'audit'] as const;
        const tabParam = searchParams.get('tab') || 'sync';
        const initialTab = (validTabs as readonly string[]).includes(tabParam)
          ? (tabParam as (typeof validTabs)[number])
          : 'sync';
        return <OwnerSettingsHub initialTab={initialTab} onNavigate={navigate} onUpdated={refreshSession} />;
      }

      if (pathname === '/owner/users') {
        return <UserManagementPage />;
      }

      if (pathname === '/owner/backup') {
        return <BackupRestorePage />;
      }

      return <OwnerDashboard onNavigate={navigate} />;
    };

    return (
      <>
        <OwnerLayout currentPath={pathname} onNavigate={navigate}>
          {isMockDb && !dbError && (
            <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900">
              <p className="font-semibold">Temporary Preview Mode (PostgreSQL Not Connected)</p>
              <p className="mt-0.5 text-amber-800">
                Changes made here are stored in temporary preview memory. Set DATABASE_URL to your production PostgreSQL database for permanent storage.
              </p>
            </div>
          )}
          {dbError && (
            <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="font-semibold text-red-900">PostgreSQL Database Connection Lost</p>
                <p className="mt-0.5 text-red-700">{dbError}</p>
              </div>
              <button
                type="button"
                onClick={() => refreshSession()}
                className="px-3 py-1.5 font-semibold text-red-900 bg-white border border-red-300 rounded-lg hover:bg-red-100 cursor-pointer shrink-0"
              >
                Retry Connection
              </button>
            </div>
          )}
          {renderOwnerContent()}
        </OwnerLayout>
        <AIAgentWidget currentPath={pathname} onNavigate={navigate} />
        <OfflineIndicator />
      </>
    );
  }

  // Worker Portal
  const renderWorkerContent = () => {
    if (pathname === '/worker/cable-customers') {
      return <WorkerCustomerSearch key="worker-cable" initialService="CABLE" onNavigate={navigate} />;
    }

    if (pathname === '/worker/internet-customers') {
      return <WorkerCustomerSearch key="worker-internet" initialService="INTERNET" onNavigate={navigate} />;
    }

    if (pathname === '/worker/search') {
      const svcParam = (searchParams.get('service') || 'ALL').toUpperCase();
      const initialService = svcParam === 'CABLE' || svcParam === 'INTERNET' ? svcParam : 'ALL';
      return <WorkerCustomerSearch key={`worker-${initialService}`} initialService={initialService} onNavigate={navigate} />;
    }

    if (segments[0] === 'worker' && segments[1] === 'customers' && segments.length === 3) {
      const cid = parseNumericParam(segments[2]);
      if (cid) {
        return <WorkerCustomerDetail customerId={cid} onNavigate={navigate} />;
      }
    }

    if (segments[0] === 'worker' && segments[1] === 'collect' && segments.length === 3) {
      const cid = parseNumericParam(segments[2]);
      const svcParam = (searchParams.get('service') || 'ALL').toUpperCase();
      const initialService = svcParam === 'CABLE' || svcParam === 'INTERNET' ? svcParam : 'ALL';
      return <WorkerRecordPaymentPage initialCustomerId={cid || undefined} initialService={initialService} onNavigate={navigate} />;
    }

    if (pathname === '/worker/collect') {
      const svcParam = (searchParams.get('service') || 'ALL').toUpperCase();
      const initialService = svcParam === 'CABLE' || svcParam === 'INTERNET' ? svcParam : 'ALL';
      return <WorkerRecordPaymentPage initialService={initialService} onNavigate={navigate} />;
    }

    if (segments[0] === 'worker' && segments[1] === 'receipt' && segments.length === 3) {
      const pid = parseNumericParam(segments[2]);
      if (pid) {
        return <ReceiptView paymentId={pid} onBack={() => navigate('/worker/today')} />;
      }
    }

    if (pathname === '/worker/today') {
      return (
        <WorkerCollectionsListPage
          mode="today"
          onOpenReceipt={(id) => navigate(`/worker/receipt/${id}`)}
          onRecordReplacement={() => navigate('/worker/collect')}
        />
      );
    }

    if (pathname === '/worker/history') {
      return (
        <WorkerCollectionsListPage
          mode="history"
          onOpenReceipt={(id) => navigate(`/worker/receipt/${id}`)}
          onRecordReplacement={() => navigate('/worker/collect')}
        />
      );
    }

    if (pathname === '/worker/pending') {
      const svcParam = (searchParams.get('service') || 'ALL').toUpperCase();
      const initialService = svcParam === 'CABLE' || svcParam === 'INTERNET' ? svcParam : 'ALL';
      return <WorkerPendingCollections initialService={initialService} onNavigate={navigate} />;
    }

    if (pathname === '/worker/whatsapp') {
      return <WhatsAppPage />;
    }

    if (pathname === '/worker/notifications') {
      return <NotificationsPage onNavigate={navigate} />;
    }

    if (pathname === '/worker/profile') {
      return <WorkerProfilePage />;
    }

    return <WorkerDashboard onNavigate={navigate} />;
  };

  return (
    <>
      <WorkerLayout currentPath={pathname} onNavigate={navigate}>
        {isMockDb && !dbError && (
          <div className="mb-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900">
            <p className="font-semibold">Temporary Preview Mode (PostgreSQL Not Connected)</p>
            <p className="mt-0.5 text-amber-800">
              Data entered in this preview is temporary. Production deployments require DATABASE_URL (PostgreSQL).
            </p>
          </div>
        )}
        {dbError && (
          <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-semibold text-red-900">PostgreSQL Database Connection Lost</p>
              <p className="mt-0.5 text-red-700">{dbError}</p>
            </div>
            <button
              type="button"
              onClick={() => refreshSession()}
              className="px-3 py-1.5 font-semibold text-red-900 bg-white border border-red-300 rounded-lg hover:bg-red-100 cursor-pointer shrink-0"
            >
              Retry Connection
            </button>
          </div>
        )}
        {renderWorkerContent()}
      </WorkerLayout>
      <AIAgentWidget currentPath={pathname} onNavigate={navigate} />
      <OfflineIndicator />
    </>
  );
}
