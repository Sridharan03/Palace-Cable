import React, { useEffect, useState } from 'react';
import { Bell, CheckCheck, Shield, Trash2 } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { formatDateTimeIST } from '../../shared/date.ts';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog.tsx';

interface NotificationRow {
  id: number;
  title: string;
  message: string;
  category: string;
  isRead: boolean;
  linkPath: string | null;
  createdAt: string;
}

function notifyBellRefresh() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('cablenet:notifications-updated'));
  }
}

export const NotificationsPage: React.FC<{ onNavigate?: (route: string) => void }> = ({ onNavigate }) => {
  const [items, setItems] = useState<NotificationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [confirmDeleteAll, setConfirmDeleteAll] = useState(false);
  const [deletingAll, setDeletingAll] = useState(false);

  const load = () => {
    setLoading(true);
    apiFetch<{ notifications: NotificationRow[] }>('/api/admin/notifications')
      .then((r) => setItems(r.notifications))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
  }, []);

  const markRead = async (id: number, linkPath: string | null) => {
    await apiFetch(`/api/admin/notifications/${id}/read`, { method: 'POST' });
    notifyBellRefresh();
    if (linkPath && onNavigate) onNavigate(linkPath);
    else load();
  };

  const markAll = async () => {
    await apiFetch('/api/admin/notifications/read-all', { method: 'POST' });
    notifyBellRefresh();
    load();
  };

  const deleteNotification = async (id: number, e: React.MouseEvent) => {
    e.stopPropagation();
    setDeletingId(id);
    try {
      await apiFetch(`/api/admin/notifications/${id}`, { method: 'DELETE' });
      setItems((prev) => prev.filter((item) => item.id !== id));
      notifyBellRefresh();
    } finally {
      setDeletingId(null);
    }
  };

  const deleteAllNotifications = async () => {
    setDeletingAll(true);
    try {
      await apiFetch('/api/admin/notifications', { method: 'DELETE' });
      setItems([]);
      setConfirmDeleteAll(false);
      notifyBellRefresh();
    } finally {
      setDeletingAll(false);
    }
  };

  return (
    <div className="space-y-5 max-w-4xl">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Notifications Center</h1>
          <p className="text-xs text-slate-500 mt-0.5">Real-time operational alerts for collections, approvals, and backups</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={items.length === 0}
            onClick={markAll}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer disabled:opacity-40"
          >
            <CheckCheck className="w-4 h-4" />
            Mark All Read
          </button>
          <button
            type="button"
            disabled={items.length === 0}
            onClick={() => setConfirmDeleteAll(true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-red-700 bg-white border border-red-300 rounded-lg hover:bg-red-50 cursor-pointer disabled:opacity-40"
          >
            <Trash2 className="w-4 h-4" />
            Delete All
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
        {loading ? (
          <div className="p-8 text-center text-xs text-slate-500">Loading notifications...</div>
        ) : items.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-500">
            <Bell className="w-7 h-7 text-slate-300 mx-auto mb-2" />
            No notifications yet.
          </div>
        ) : (
          items.map((n) => (
            <div
              key={n.id}
              onClick={() => markRead(n.id, n.linkPath)}
              className={`p-4 flex items-start justify-between gap-4 cursor-pointer hover:bg-slate-50 ${
                n.isRead ? 'opacity-75' : 'bg-blue-50/30'
              }`}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-semibold text-blue-700">{n.category}</span>
                  <span className="text-slate-300">·</span>
                  <span className="font-mono text-slate-500">{formatDateTimeIST(n.createdAt)}</span>
                </div>
                <p className="text-sm font-semibold text-slate-900 mt-1">{n.title}</p>
                <p className="text-xs text-slate-600 mt-0.5">{n.message}</p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {!n.isRead && (
                  <span className="text-[11px] font-semibold text-blue-700">Unread</span>
                )}
                <button
                  type="button"
                  disabled={deletingId === n.id}
                  onClick={(e) => deleteNotification(n.id, e)}
                  title="Delete notification"
                  aria-label="Delete notification"
                  className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded-lg border border-transparent hover:border-red-200 cursor-pointer disabled:opacity-40"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      <ConfirmDialog
        open={confirmDeleteAll}
        title="Delete All Notifications"
        description="Remove all notifications from your inbox? This only removes the alerts and does not affect saved payment records."
        confirmLabel="Delete All"
        variant="danger"
        loading={deletingAll}
        onConfirm={deleteAllNotifications}
        onCancel={() => setConfirmDeleteAll(false)}
      />
    </div>
  );
};

interface AuditLogRow {
  id: number;
  eventId: string;
  userRole: string;
  actionType: string;
  entityType: string;
  entityId: string;
  previousDataJson: string | null;
  newDataJson: string | null;
  reason: string | null;
  createdAt: string;
  user: { fullName: string; username: string } | null;
}

export const AuditLogsPage: React.FC = () => {
  const [logs, setLogs] = useState<AuditLogRow[]>([]);
  const [actionType, setActionType] = useState('ALL');
  const [entityType, setEntityType] = useState('ALL');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    const q = new URLSearchParams({ actionType, entityType, page: String(page), pageSize: '40' });
    apiFetch<{ logs: AuditLogRow[]; totalPages: number }>(`/api/admin/audit-logs?${q.toString()}`)
      .then((res) => {
        setLogs(res.logs);
        setTotalPages(Math.max(1, res.totalPages));
      })
      .finally(() => setLoading(false));
  }, [actionType, entityType, page]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Security &amp; Financial Audit Logs</h1>
          <p className="text-xs text-slate-500 mt-0.5">Append-only owner audit trail of sensitive mutations and approvals</p>
        </div>

        <div className="flex items-center gap-2">
          <select value={entityType} onChange={(e) => { setEntityType(e.target.value); setPage(1); }} className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg">
            <option value="ALL">All Entities</option>
            <option value="Payment">Payment</option>
            <option value="Customer">Customer</option>
            <option value="MonthlyClosing">Monthly Closing</option>
            <option value="Invoice">Invoice / Adjustment</option>
            <option value="User">User</option>
            <option value="BusinessSettings">Settings</option>
            <option value="BackupRecord">Backup</option>
          </select>
          <select value={actionType} onChange={(e) => { setActionType(e.target.value); setPage(1); }} className="px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg">
            <option value="ALL">All Actions</option>
            <option value="PAYMENT_CREATED">Payment Created</option>
            <option value="PAYMENT_CORRECTED">Payment Corrected</option>
            <option value="PAYMENT_VOIDED">Payment Voided</option>
            <option value="PAYMENT_FLAGGED">Payment Flagged</option>
            <option value="ADJUSTMENT_CREATED">Adjustment Created</option>
            <option value="MONTHLY_APPROVED">Monthly Approved</option>
            <option value="MONTHLY_FINALIZED">Monthly Finalized</option>
            <option value="EXCEL_EXPORTED">Excel Exported</option>
            <option value="PRICE_CHANGED">Price Changed</option>
            <option value="CUSTOMERS_IMPORTED">Customers Imported</option>
          </select>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
            <tr>
              <th className="px-4 py-2.5 font-semibold">Timestamp (IST)</th>
              <th className="px-4 py-2.5 font-semibold">Actor</th>
              <th className="px-4 py-2.5 font-semibold">Action</th>
              <th className="px-4 py-2.5 font-semibold">Entity</th>
              <th className="px-4 py-2.5 font-semibold">Details / Reason</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr><td colSpan={5} className="px-4 py-8 text-center text-slate-500">Loading audit logs...</td></tr>
            ) : logs.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                  <Shield className="w-6 h-6 text-slate-300 mx-auto mb-1" />
                  No audit events match filter.
                </td>
              </tr>
            ) : (
              logs.map((l) => (
                <tr key={l.id} className="hover:bg-slate-50 align-top">
                  <td className="px-4 py-2.5 font-mono text-slate-600 whitespace-nowrap tabular-nums">
                    <div>{formatDateTimeIST(l.createdAt)}</div>
                    <div className="text-[10px] text-slate-400">{l.eventId}</div>
                  </td>
                  <td className="px-4 py-2.5 whitespace-nowrap">
                    <span className="font-medium text-slate-900">{l.user?.fullName || 'System'}</span>
                    <div className="text-[11px] text-slate-500">{l.userRole}</div>
                  </td>
                  <td className="px-4 py-2.5 font-mono font-semibold text-slate-800 whitespace-nowrap">{l.actionType}</td>
                  <td className="px-4 py-2.5 font-mono text-slate-600 whitespace-nowrap">{l.entityType} #{l.entityId}</td>
                  <td className="px-4 py-2.5 max-w-md">
                    {l.reason && <p className="font-medium text-slate-800">{l.reason}</p>}
                    {l.previousDataJson && (
                      <p className="text-[11px] font-mono text-slate-500 truncate">Prev: {l.previousDataJson}</p>
                    )}
                    {l.newDataJson && (
                      <p className="text-[11px] font-mono text-slate-600 truncate">New: {l.newDataJson}</p>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="flex justify-end gap-2 text-xs">
          <button type="button" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="px-3 py-1.5 bg-white border border-slate-300 rounded-lg disabled:opacity-40 cursor-pointer">Previous</button>
          <button type="button" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)} className="px-3 py-1.5 bg-white border border-slate-300 rounded-lg disabled:opacity-40 cursor-pointer">Next</button>
        </div>
      )}
    </div>
  );
};
