import React, { useState } from 'react';
import {
  BackupRestorePage,
  BusinessSettingsPage,
  UserManagementPage,
} from './SettingsAndUsersPages.tsx';
import { ServicePlansPage } from './ServicePlansPage.tsx';
import { HistoricalImportPage } from './HistoricalImportPage.tsx';
import { WhatsAppPage } from './WhatsAppPage.tsx';
import { WorkerMonitoringPage } from './WorkerMonitoringPage.tsx';
import { AuditLogsPage } from './NotificationsAndAuditPages.tsx';

type SettingsTab =
  | 'sync'
  | 'business'
  | 'users'
  | 'plans'
  | 'workers'
  | 'whatsapp'
  | 'import'
  | 'audit';

const TABS: Array<{ id: SettingsTab; label: string }> = [
  { id: 'sync', label: 'Google Sheets & Backup' },
  { id: 'business', label: 'Business Settings' },
  { id: 'users', label: 'Users' },
  { id: 'plans', label: 'Service Plans' },
  { id: 'workers', label: 'Worker Sessions' },
  { id: 'whatsapp', label: 'WhatsApp' },
  { id: 'import', label: 'Historical Import' },
  { id: 'audit', label: 'Audit Logs' },
];

export const OwnerSettingsHub: React.FC<{
  initialTab?: SettingsTab;
  onNavigate: (path: string) => void;
  onUpdated?: () => void;
}> = ({ initialTab = 'sync', onNavigate, onUpdated }) => {
  const [tab, setTab] = useState<SettingsTab>(initialTab);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Settings &amp; Sync</h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Manage spreadsheet reporting, database backups, business profile, staff accounts, and advanced tools.
        </p>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-1.5 flex flex-wrap items-center gap-1">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-3 py-1.5 text-xs font-semibold rounded-lg cursor-pointer whitespace-nowrap transition-colors ${
              tab === t.id
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div>
        {tab === 'sync' && <BackupRestorePage />}
        {tab === 'business' && <BusinessSettingsPage onUpdated={onUpdated} />}
        {tab === 'users' && <UserManagementPage />}
        {tab === 'plans' && <ServicePlansPage />}
        {tab === 'workers' && <WorkerMonitoringPage />}
        {tab === 'whatsapp' && <WhatsAppPage />}
        {tab === 'import' && <HistoricalImportPage onNavigate={onNavigate} />}
        {tab === 'audit' && <AuditLogsPage />}
      </div>
    </div>
  );
};
