import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  FileSpreadsheet,
  History,
  RefreshCw,
  Search,
  ShieldCheck,
  Tv,
  Upload,
  Wifi,
} from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { formatDateTimeIST, formatINR, formatMonthLabel } from '../../shared/date.ts';
import { StatusText } from '../../components/ui/StatusText.tsx';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog.tsx';

interface SourcesInfo {
  googleAuth: {
    configured: boolean;
    authMethod: string;
    serviceAccountEmail: string | null;
    readOnlyScope: string;
  };
  sources: {
    CABLE: {
      serviceType: 'CABLE';
      label: string;
      spreadsheetId: string;
      spreadsheetUrl: string;
      allowedMonths: string[];
      allowedMonthsLabel: string;
    };
    INTERNET: {
      serviceType: 'INTERNET';
      label: string;
      spreadsheetId: string;
      spreadsheetUrl: string;
      allowedMonths: string[];
      allowedMonthsLabel: string;
    };
  };
}

interface CandidateMatch {
  id: number;
  customerCode: string;
  name: string;
  mobile: string;
  area: string;
  setTopBoxNo: string | null;
  monthlyChargeRupees: number;
}

interface HistoricalEntry {
  id: number;
  rowNumber: number;
  sectionArea: string | null;
  rawCustomerName: string;
  rawBoxNo: string | null;
  rawPhone: string | null;
  rawPaymentCode: string | null;
  rawAmountCol: string | null;
  accountingMonth: string;
  monthHeader: string;
  rawMonthValue: string;
  serviceType: 'CABLE' | 'INTERNET';
  matchStatus: string;
  matchedCustomerId: number | null;
  matchedCustomer: {
    id: number;
    customerCode: string;
    name: string;
    mobile: string;
    area: string;
    status: string;
    setTopBoxNo: string | null;
  } | null;
  matchMethod: string | null;
  candidateMatchesJson: string | null;
  collectorTag: string | null;
  collectorName: string | null;
  interpretedStatus: 'PAID' | 'UNPAID' | 'DEACTIVATED' | 'NEEDS_REVIEW';
  amountSource: string;
  originalBillPaise: number;
  paidAmountPaise: number;
  remainingDuePaise: number;
  needsManualReview: boolean;
  reviewReason: string | null;
  isDeactivated: boolean;
  existingBillConflict: boolean;
  skipImport: boolean;
  importOutcome: string;
  notes: string | null;
}

interface BatchDetail {
  id: number;
  batchCode: string;
  sourceType: string;
  serviceType: 'CABLE' | 'INTERNET';
  spreadsheetId: string | null;
  sheetTabName: string | null;
  fileName: string | null;
  allowedMonths: string[];
  status: string;
  totalCustomerRows: number;
  totalMonthCells: number;
  matchedCustomers: number;
  unmatchedCustomers: number;
  duplicateCandidates: number;
  paidCellsCount: number;
  unpaidCellsCount: number;
  deactivatedCount: number;
  manualReviewCount: number;
  fallbackAmountCount: number;
  importedCount: number;
  skippedDuplicateCount: number;
  skippedManualCount: number;
  totalImportedPaise: number;
  totalOutstandingPaise: number;
  errorMessage: string | null;
  approvedAt: string | null;
  createdAt: string;
  createdBy?: { fullName: string } | null;
  approvedBy?: { fullName: string } | null;
  entries?: HistoricalEntry[];
}

interface SearchCustomerOption {
  id: number;
  customerCode: string;
  name: string;
  mobile: string;
  area: string;
  setTopBoxNo: string | null;
  cableEnabled: boolean;
  internetEnabled: boolean;
}

export const HistoricalImportPage: React.FC<{ onNavigate: (route: string) => void }> = ({ onNavigate }) => {
  const [sourcesInfo, setSourcesInfo] = useState<SourcesInfo | null>(null);
  const [batches, setBatches] = useState<BatchDetail[]>([]);
  const [activeBatch, setActiveBatch] = useState<BatchDetail | null>(null);
  const [sheetWarnings, setSheetWarnings] = useState<string[]>([]);

  const [cableSheetId, setCableSheetId] = useState('');
  const [cableTabName, setCableTabName] = useState('');
  const [internetSheetId, setInternetSheetId] = useState('');
  const [internetTabName, setInternetTabName] = useState('');

  const [uploadService, setUploadService] = useState<'CABLE' | 'INTERNET'>('CABLE');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadTabName, setUploadTabName] = useState('');

  const [busySource, setBusySource] = useState<string | null>(null);
  const [approving, setApproving] = useState(false);
  const [confirmApproveOpen, setConfirmApproveOpen] = useState(false);
  const [autoCreateUnmatched, setAutoCreateUnmatched] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  // Preview filters
  const [filterMonth, setFilterMonth] = useState('ALL');
  const [filterStatus, setFilterStatus] = useState('ALL');
  const [filterCollector, setFilterCollector] = useState('ALL');
  const [filterIssue, setFilterIssue] = useState('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Customer picker / inline edit modal
  const [editingEntry, setEditingEntry] = useState<HistoricalEntry | null>(null);
  const [custSearch, setCustSearch] = useState('');
  const [custResults, setCustResults] = useState<SearchCustomerOption[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | null>(null);
  const [applyToRow, setApplyToRow] = useState(true);
  const [editStatus, setEditStatus] = useState<'PAID' | 'UNPAID' | 'DEACTIVATED' | 'NEEDS_REVIEW'>('PAID');
  const [editBillRupees, setEditBillRupees] = useState('');
  const [editPaidRupees, setEditPaidRupees] = useState('');
  const [editCollector, setEditCollector] = useState<'' | 'B' | 'N'>('');
  const [editSkip, setEditSkip] = useState(false);
  const [savingEntry, setSavingEntry] = useState(false);

  const loadInitial = async (autoOpenLatest = false) => {
    try {
      const [src, bList] = await Promise.all([
        apiFetch<SourcesInfo>('/api/historical-import/sources'),
        apiFetch<{ batches: BatchDetail[] }>('/api/historical-import/batches'),
      ]);
      setSourcesInfo(src);
      setCableSheetId((prev) => prev || src.sources.CABLE.spreadsheetId);
      setInternetSheetId((prev) => prev || src.sources.INTERNET.spreadsheetId);
      setBatches(bList.batches || []);
      if (autoOpenLatest && bList.batches?.length > 0) {
        const latest = bList.batches[0];
        const res = await apiFetch<{ batch: BatchDetail }>(`/api/historical-import/batches/${latest.id}`);
        setActiveBatch(res.batch);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load historical import workspace');
    }
  };

  useEffect(() => {
    loadInitial(true);
  }, []);

  const loadBatch = async (id: number) => {
    setError('');
    try {
      const res = await apiFetch<{ batch: BatchDetail }>(`/api/historical-import/batches/${id}`);
      setActiveBatch(res.batch);
      setFilterMonth('ALL');
      setFilterStatus('ALL');
      setFilterCollector('ALL');
      setFilterIssue('ALL');
      setSearchQuery('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load batch');
    }
  };

  const handleFetchGoogleSheet = async (serviceType: 'CABLE' | 'INTERNET') => {
    setBusySource(serviceType);
    setError('');
    setSuccess('');
    setSheetWarnings([]);
    try {
      const spreadsheetId = serviceType === 'CABLE' ? cableSheetId : internetSheetId;
      const sheetTabName = (serviceType === 'CABLE' ? cableTabName : internetTabName).trim() || undefined;
      const res = await apiFetch<{
        batch: BatchDetail;
        warnings?: string[];
        sheetMeta?: { spreadsheetTitle: string; selectedTab: string };
      }>('/api/historical-import/google-sheets/fetch', {
        method: 'POST',
        body: JSON.stringify({ serviceType, spreadsheetId, sheetTabName }),
      });
      setActiveBatch(res.batch);
      setSheetWarnings(res.warnings || []);
      setSuccess(
        `Read-only preview ready for ${serviceType} (${res.sheetMeta?.spreadsheetTitle || 'Google Sheet'} · Tab: ${res.sheetMeta?.selectedTab || 'Sheet1'}). Review rows before clicking Approve & Import.`
      );
      await loadInitial();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Sheets fetch failed');
    } finally {
      setBusySource(null);
    }
  };

  const handleUploadPreview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadFile) {
      setError('Select an .xlsx or .csv file first.');
      return;
    }
    setBusySource('UPLOAD');
    setError('');
    setSuccess('');
    setSheetWarnings([]);
    try {
      const fd = new FormData();
      fd.append('file', uploadFile);
      fd.append('serviceType', uploadService);
      if (uploadTabName.trim()) fd.append('sheetTabName', uploadTabName.trim());

      const res = await fetch('/api/historical-import/upload/preview', {
        method: 'POST',
        credentials: 'include',
        body: fd,
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error || 'Upload preview failed');
      setActiveBatch(json.batch);
      setSheetWarnings(json.warnings || []);
      setSuccess(`Preview generated from "${uploadFile.name}" (${uploadService}). Review before approving import.`);
      await loadInitial();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload preview failed');
    } finally {
      setBusySource(null);
    }
  };

  const openEditor = async (entry: HistoricalEntry) => {
    setEditingEntry(entry);
    setSelectedCustomerId(entry.matchedCustomerId);
    setApplyToRow(true);
    setEditStatus(entry.interpretedStatus);
    setEditBillRupees(String(entry.originalBillPaise / 100));
    setEditPaidRupees(String(entry.paidAmountPaise / 100));
    setEditCollector((entry.collectorTag as '' | 'B' | 'N') || '');
    setEditSkip(entry.skipImport);
    setCustSearch(entry.rawCustomerName);
    try {
      const res = await apiFetch<{ customers: SearchCustomerOption[] }>(
        `/api/customers?search=${encodeURIComponent(entry.rawCustomerName)}&service=${entry.serviceType}&pageSize=12`
      );
      setCustResults(res.customers || []);
    } catch {
      setCustResults([]);
    }
  };

  const searchCustomers = async (q: string, serviceType: 'CABLE' | 'INTERNET') => {
    setCustSearch(q);
    try {
      const res = await apiFetch<{ customers: SearchCustomerOption[] }>(
        `/api/customers?search=${encodeURIComponent(q)}&service=${serviceType}&pageSize=15`
      );
      setCustResults(res.customers || []);
    } catch {
      setCustResults([]);
    }
  };

  const handleSaveEntryEdit = async () => {
    if (!activeBatch || !editingEntry) return;
    setSavingEntry(true);
    setError('');
    try {
      await apiFetch(`/api/historical-import/batches/${activeBatch.id}/entries/${editingEntry.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          matchedCustomerId: selectedCustomerId,
          applyCustomerMatchToSameRow: applyToRow,
          interpretedStatus: editStatus,
          originalBillRupees: Math.max(0, Number(editBillRupees || 0)),
          paidAmountRupees: Math.max(0, Number(editPaidRupees || 0)),
          collectorTag: editCollector || null,
          skipImport: editSkip,
        }),
      });
      setEditingEntry(null);
      await loadBatch(activeBatch.id);
      await loadInitial();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save entry correction');
    } finally {
      setSavingEntry(false);
    }
  };

  const handleToggleSkip = async (entry: HistoricalEntry) => {
    if (!activeBatch || activeBatch.status === 'COMPLETED') return;
    try {
      await apiFetch(`/api/historical-import/batches/${activeBatch.id}/entries/${entry.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ skipImport: !entry.skipImport }),
      });
      await loadBatch(activeBatch.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update row');
    }
  };

  const handleApproveImport = async () => {
    if (!activeBatch) return;
    setApproving(true);
    setConfirmApproveOpen(false);
    setError('');
    setSuccess('');
    try {
      const res = await apiFetch<{
        batch: BatchDetail;
        importedCount: number;
        skippedDuplicateCount: number;
        skippedManualCount: number;
        totalImportedPaidPaise: number;
        totalImportedOutstandingPaise: number;
      }>(`/api/historical-import/batches/${activeBatch.id}/approve`, {
        method: 'POST',
        body: JSON.stringify({ approved: true, autoCreateUnmatched }),
      });
      setSuccess(
        `Historical import ${res.batch.batchCode} completed and stored permanently: ${res.importedCount} bill(s) imported (${formatINR(res.totalImportedPaidPaise)} paid, ${formatINR(res.totalImportedOutstandingPaise)} unpaid due). Pending balances only change when a payment is recorded.`
      );
      await loadBatch(activeBatch.id);
      await loadInitial();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed — transaction rolled back cleanly');
    } finally {
      setApproving(false);
    }
  };

  const filteredEntries = useMemo(() => {
    const list = activeBatch?.entries || [];
    const q = searchQuery.trim().toLowerCase();
    return list.filter((e) => {
      if (filterMonth !== 'ALL' && e.accountingMonth !== filterMonth) return false;
      if (filterStatus !== 'ALL' && e.interpretedStatus !== filterStatus) return false;
      if (filterCollector === 'B' && e.collectorTag !== 'B') return false;
      if (filterCollector === 'N' && e.collectorTag !== 'N') return false;
      if (filterCollector === 'NONE' && e.collectorTag) return false;
      if (filterIssue === 'NEEDS_REVIEW' && !e.needsManualReview) return false;
      if (filterIssue === 'UNMATCHED' && e.matchStatus !== 'UNMATCHED' && e.matchStatus !== 'DUPLICATE_CANDIDATE')
        return false;
      if (filterIssue === 'FALLBACK' && e.amountSource !== 'CUSTOMER_MONTHLY_FALLBACK') return false;
      if (filterIssue === 'CONFLICT' && !e.existingBillConflict) return false;
      if (!q) return true;
      return (
        e.rawCustomerName.toLowerCase().includes(q) ||
        (e.rawBoxNo || '').toLowerCase().includes(q) ||
        (e.rawPhone || '').toLowerCase().includes(q) ||
        (e.matchedCustomer?.name || '').toLowerCase().includes(q) ||
        (e.matchedCustomer?.customerCode || '').toLowerCase().includes(q)
      );
    });
  }, [activeBatch, filterMonth, filterStatus, filterCollector, filterIssue, searchQuery]);

  const readyToImportCount = useMemo(() => {
    return (activeBatch?.entries || []).filter(
      (e) =>
        !e.skipImport &&
        !e.needsManualReview &&
        !e.existingBillConflict &&
        (e.matchedCustomerId || (autoCreateUnmatched && e.matchStatus === 'UNMATCHED')) &&
        e.matchStatus !== 'DUPLICATE_CANDIDATE'
    ).length;
  }, [activeBatch, autoCreateUnmatched]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Historical Billing &amp; Payment Import (Jun–Nov 2026)</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Read-only Google Sheets sync &amp; Excel/CSV preview before importing historical Cable (Aug–Nov) &amp; Internet (Jun–Nov) accounts.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('/owner/previous-monthly-accounts')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 cursor-pointer"
          >
            Open Previous Monthly Accounts
          </button>
          <button
            type="button"
            onClick={() => onNavigate('/owner/reports')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-700" />
            Open Historical Reports &amp; Excel
          </button>
        </div>
      </div>

      {/* Google Service Account Status Banner */}
      {sourcesInfo && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-3 ${
            sourcesInfo.googleAuth.configured
              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
              : 'bg-blue-50/70 border-blue-200 text-slate-800'
          }`}
        >
          <div className="space-y-0.5">
            <p className="font-semibold flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-blue-700" />
              {sourcesInfo.googleAuth.configured
                ? `Google Sheets Service Account Connected (${sourcesInfo.googleAuth.authMethod}) · Read-Only Scope`
                : 'Google Sheets Read-Only Link Mode Active (Public Link / Upload Supported)'}
            </p>
            <p className="text-[11px] opacity-90">
              {sourcesInfo.googleAuth.configured
                ? `Using read-only access (${sourcesInfo.googleAuth.readOnlyScope}). Share both Google Sheets as Viewer with ${sourcesInfo.googleAuth.serviceAccountEmail || 'the service account email'}. Source sheets are never modified.`
                : 'Sheets shared as "Anyone with the link → Viewer" load directly via Refresh & Preview below. For private sheets, configure GOOGLE_SERVICE_ACCOUNT_EMAIL & GOOGLE_PRIVATE_KEY on the server or upload exported .xlsx / .csv files.'}
            </p>
          </div>
          <span className="font-mono text-[11px] font-semibold">Read-Only Preview Mode</span>
        </div>
      )}

      {error && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs text-red-800 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}
      {success && (
        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-xs text-emerald-900 flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{success}</span>
        </div>
      )}

      {/* Dual Google Sheets Source Cards + Excel Upload */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Source 1: Cable TV */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center">
                <Tv className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900">Source 1: Cable TV Sheet</h2>
                <p className="text-[11px] text-slate-500">Aug, Sept, Oct &amp; Nov 2026 only</p>
              </div>
            </div>
            {sourcesInfo && (
              <a
                href={sourcesInfo.sources.CABLE.spreadsheetUrl}
                target="_blank"
                rel="noreferrer"
                className="text-[11px] font-semibold text-blue-700 hover:underline inline-flex items-center gap-1"
              >
                Open <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
          <div className="space-y-2 text-xs">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Google Spreadsheet ID / URL</label>
              <input
                type="text"
                value={cableSheetId}
                onChange={(e) => setCableSheetId(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-[11px]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Tab Name (optional — defaults to 1st tab)</label>
              <input
                type="text"
                value={cableTabName}
                onChange={(e) => setCableTabName(e.target.value)}
                placeholder="e.g. Sheet1"
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs"
              />
            </div>
            <p className="text-[11px] text-slate-500">
              June &amp; July Cable columns are automatically excluded.
            </p>
          </div>
          <button
            type="button"
            disabled={busySource !== null}
            onClick={() => handleFetchGoogleSheet('CABLE')}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busySource === 'CABLE' ? 'animate-spin' : ''}`} />
            {busySource === 'CABLE' ? 'Reading Cable Sheet...' : 'Refresh & Preview Cable Sheet'}
          </button>
        </div>

        {/* Source 2: Internet */}
        <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-lg bg-indigo-50 text-indigo-700 flex items-center justify-center">
                <Wifi className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-slate-900">Source 2: Internet Sheet</h2>
                <p className="text-[11px] text-slate-500">Jun, Jul, Aug, Sept, Oct &amp; Nov 2026</p>
              </div>
            </div>
            {sourcesInfo && (
              <a
                href={sourcesInfo.sources.INTERNET.spreadsheetUrl}
                target="_blank"
                rel="noreferrer"
                className="text-[11px] font-semibold text-blue-700 hover:underline inline-flex items-center gap-1"
              >
                Open <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
          <div className="space-y-2 text-xs">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Google Spreadsheet ID / URL</label>
              <input
                type="text"
                value={internetSheetId}
                onChange={(e) => setInternetSheetId(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono text-[11px]"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Tab Name (optional — defaults to 1st tab)</label>
              <input
                type="text"
                value={internetTabName}
                onChange={(e) => setInternetTabName(e.target.value)}
                placeholder="e.g. Sheet1"
                className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs"
              />
            </div>
            <p className="text-[11px] text-slate-500">
              Supports <span className="font-mono">Paid / P / DA / B / N / Blank / Numeric</span>.
            </p>
          </div>
          <button
            type="button"
            disabled={busySource !== null}
            onClick={() => handleFetchGoogleSheet('INTERNET')}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-white bg-indigo-700 rounded-lg hover:bg-indigo-800 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busySource === 'INTERNET' ? 'animate-spin' : ''}`} />
            {busySource === 'INTERNET' ? 'Reading Internet Sheet...' : 'Refresh & Preview Internet Sheet'}
          </button>
        </div>

        {/* Alternative: Excel / CSV File Upload */}
        <form onSubmit={handleUploadPreview} className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center">
              <Upload className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">Excel / CSV File Upload</h2>
              <p className="text-[11px] text-slate-500">Upload .xlsx, .xls, or .csv for preview</p>
            </div>
          </div>
          <div className="space-y-2 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Service Type</label>
                <select
                  value={uploadService}
                  onChange={(e) => setUploadService(e.target.value as 'CABLE' | 'INTERNET')}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white text-xs"
                >
                  <option value="CABLE">Cable (Aug–Nov)</option>
                  <option value="INTERNET">Internet (Jun–Nov)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">Sheet Tab (Excel)</label>
                <input
                  type="text"
                  value={uploadTabName}
                  onChange={(e) => setUploadTabName(e.target.value)}
                  placeholder="First tab"
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">Select Spreadsheet File</label>
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                className="w-full text-xs text-slate-600 file:mr-2 file:py-1 file:px-2.5 file:rounded-md file:border file:border-slate-300 file:bg-slate-50 file:text-xs file:font-semibold"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={busySource !== null || !uploadFile}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer disabled:opacity-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            {busySource === 'UPLOAD' ? 'Parsing Spreadsheet...' : 'Parse & Preview File'}
          </button>
        </form>
      </div>

      {/* Warnings Banner */}
      {sheetWarnings.length > 0 && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-xs text-amber-900 space-y-1">
          {sheetWarnings.map((w, idx) => (
            <p key={idx}>• {w}</p>
          ))}
        </div>
      )}

      {/* Active Batch Preview & Approval Workspace */}
      {activeBatch && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-4">
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="text-base font-bold text-slate-900">
                  Import Preview: {activeBatch.batchCode}
                </h2>
                <StatusText status={activeBatch.status} />
                <span className="font-mono text-xs text-slate-600">
                  {activeBatch.serviceType} · {activeBatch.sourceType}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                {activeBatch.fileName || activeBatch.spreadsheetId} · Allowed months:{' '}
                {(activeBatch.allowedMonths || []).map(formatMonthLabel).join(', ')}
              </p>
            </div>

            {activeBatch.status !== 'COMPLETED' && (
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoCreateUnmatched}
                    onChange={(e) => setAutoCreateUnmatched(e.target.checked)}
                  />
                  Auto-create unmatched customers &amp; store pending dues permanently
                </label>
                <button
                  type="button"
                  disabled={approving || readyToImportCount === 0}
                  onClick={() => setConfirmApproveOpen(true)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 cursor-pointer disabled:opacity-50"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  {approving ? 'Importing...' : `Approve & Save Permanently (${readyToImportCount} ready)`}
                </button>
              </div>
            )}
          </div>

          {/* 10 Summary Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
              <p className="text-slate-500">Customer Rows</p>
              <p className="font-mono text-base font-bold text-slate-900 tabular-nums mt-0.5">{activeBatch.totalCustomerRows}</p>
              <p className="text-[11px] text-slate-500">{activeBatch.totalMonthCells} monthly bills</p>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
              <p className="text-slate-500">Matched / Unmatched</p>
              <p className="font-mono text-base font-bold tabular-nums mt-0.5">
                <span className="text-emerald-700">{activeBatch.matchedCustomers}</span>
                {' / '}
                <span className={activeBatch.unmatchedCustomers + activeBatch.duplicateCandidates > 0 ? 'text-red-700' : 'text-slate-700'}>
                  {activeBatch.unmatchedCustomers} ({activeBatch.duplicateCandidates} dup)
                </span>
              </p>
              <p className="text-[11px] text-slate-500">Existing DB accounts</p>
            </div>
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-lg p-3">
              <p className="text-emerald-700">Paid / Fallback P</p>
              <p className="font-mono text-base font-bold text-emerald-800 tabular-nums mt-0.5">
                {activeBatch.paidCellsCount} paid
              </p>
              <p className="text-[11px] text-emerald-700">{activeBatch.fallbackAmountCount} via monthly fallback</p>
            </div>
            <div className="bg-amber-50/70 border border-amber-200 rounded-lg p-3">
              <p className="text-amber-800">Unpaid / Manual Review</p>
              <p className="font-mono text-base font-bold text-amber-900 tabular-nums mt-0.5">
                {activeBatch.unpaidCellsCount} unpaid
              </p>
              <p className="text-[11px] text-amber-800">
                {activeBatch.manualReviewCount} review · {activeBatch.deactivatedCount} DA
              </p>
            </div>
            <div className="bg-red-50/70 border border-red-200 rounded-lg p-3">
              <p className="text-red-700">Historical Unpaid Due</p>
              <p className="font-mono text-base font-bold text-red-800 tabular-nums mt-0.5">
                {formatINR(activeBatch.totalOutstandingPaise)}
              </p>
              <p className="text-[11px] text-red-700">Adds to cumulative balance</p>
            </div>
          </div>

          {/* Filters */}
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search customer, box no, phone..."
                className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <select
              value={filterMonth}
              onChange={(e) => setFilterMonth(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="ALL">All Months</option>
              {(activeBatch.allowedMonths || []).map((m) => (
                <option key={m} value={m}>{formatMonthLabel(m)}</option>
              ))}
            </select>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="ALL">All Statuses</option>
              <option value="PAID">Paid</option>
              <option value="UNPAID">Unpaid (Blank)</option>
              <option value="DEACTIVATED">Deactivated (DA)</option>
              <option value="NEEDS_REVIEW">Needs Manual Review</option>
            </select>
            <select
              value={filterCollector}
              onChange={(e) => setFilterCollector(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="ALL">All Collectors</option>
              <option value="B">Balaji (B)</option>
              <option value="N">Nitheesh (N)</option>
              <option value="NONE">No Collector Tag</option>
            </select>
            <select
              value={filterIssue}
              onChange={(e) => setFilterIssue(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="ALL">All Records ({activeBatch.entries?.length || 0})</option>
              <option value="NEEDS_REVIEW">Needs Review ({activeBatch.manualReviewCount})</option>
              <option value="UNMATCHED">Unmatched / Duplicate Candidates</option>
              <option value="FALLBACK">Fallback Monthly Charge Used</option>
              <option value="CONFLICT">Existing DB Conflicts</option>
            </select>
          </div>

          {/* Preview Entries Table */}
          <div className="overflow-x-auto border border-slate-200 rounded-lg max-h-[540px] overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0 z-10">
                <tr>
                  <th className="px-3 py-2 font-semibold">Row / Sheet Info</th>
                  <th className="px-3 py-2 font-semibold">DB Customer Match</th>
                  <th className="px-3 py-2 font-semibold">Month</th>
                  <th className="px-3 py-2 font-semibold">Cell / Pay / Amt</th>
                  <th className="px-3 py-2 font-semibold">Collector</th>
                  <th className="px-3 py-2 font-semibold text-right">Bill / Paid / Due</th>
                  <th className="px-3 py-2 font-semibold">Status &amp; Source</th>
                  <th className="px-3 py-2 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredEntries.slice(0, 300).map((e) => {
                  const rowBlocked = e.needsManualReview || !e.matchedCustomerId || e.existingBillConflict;
                  return (
                    <tr
                      key={e.id}
                      className={`align-top ${
                        e.skipImport
                          ? 'bg-slate-50/70 opacity-60'
                          : e.needsManualReview
                          ? 'bg-amber-50/40'
                          : e.existingBillConflict
                          ? 'bg-red-50/30'
                          : 'hover:bg-slate-50'
                      }`}
                    >
                      <td className="px-3 py-2">
                        <div className="font-semibold text-slate-900">
                          #{e.rowNumber} · {e.rawCustomerName}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {e.sectionArea ? `${e.sectionArea} · ` : ''}
                          {e.rawBoxNo ? `Box ${e.rawBoxNo} · ` : ''}
                          {e.rawPhone || 'No phone'}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        {e.matchedCustomer ? (
                          <div>
                            <div className="font-semibold text-slate-900">
                              {e.matchedCustomer.customerCode} · {e.matchedCustomer.name}
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono">
                              {e.matchedCustomer.area} · {e.matchMethod}
                            </div>
                          </div>
                        ) : (
                          <div className="text-red-700 font-semibold">
                            {e.matchStatus === 'DUPLICATE_CANDIDATE' ? 'Multiple Name Candidates' : 'Unmatched Customer'}
                            {e.candidateMatchesJson && (
                              <span className="block text-[10px] font-normal text-slate-600">
                                {(JSON.parse(e.candidateMatchesJson) as CandidateMatch[])
                                  .slice(0, 3)
                                  .map((c) => `${c.customerCode} (${c.area})`)
                                  .join(', ')}
                              </span>
                            )}
                          </div>
                        )}
                        {e.existingBillConflict && (
                          <span className="block text-[10px] font-semibold text-red-700 mt-0.5">
                            Duplicate conflict — will skip
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap font-medium text-slate-800">
                        {formatMonthLabel(e.accountingMonth)}
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] text-slate-700">
                        <div>
                          Cell: <strong>{e.rawMonthValue || '(blank)'}</strong>
                        </div>
                        <div className="text-slate-500">
                          Pay: {e.rawPaymentCode || '—'} · Amt: {e.rawAmountCol || '—'}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-slate-700 whitespace-nowrap">
                        {e.collectorName ? `${e.collectorName} (${e.collectorTag})` : '—'}
                      </td>
                      <td className="px-3 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                        <div className="text-slate-900">Bill {formatINR(e.originalBillPaise)}</div>
                        <div className="text-emerald-700">Paid {formatINR(e.paidAmountPaise)}</div>
                        {e.remainingDuePaise > 0 && (
                          <div className="text-red-700 font-bold">Due {formatINR(e.remainingDuePaise)}</div>
                        )}
                      </td>
                      <td className="px-3 py-2 max-w-[230px]">
                        <StatusText status={e.interpretedStatus} />
                        <p className="text-[11px] text-slate-600 mt-0.5">
                          {e.reviewReason || e.notes || e.amountSource}
                        </p>
                        {e.importOutcome !== 'PENDING' && (
                          <p className="text-[10px] font-mono font-semibold text-blue-700 mt-0.5">
                            Outcome: {e.importOutcome}
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap">
                        {activeBatch.status !== 'COMPLETED' && (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditor(e)}
                              className={`px-2 py-1 text-[11px] font-semibold rounded border cursor-pointer ${
                                rowBlocked
                                  ? 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'
                                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
                              }`}
                            >
                              Resolve / Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => handleToggleSkip(e)}
                              className="px-2 py-1 text-[11px] font-medium text-slate-600 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer"
                            >
                              {e.skipImport ? 'Include' : 'Skip'}
                            </button>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {filteredEntries.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                      No rows match the selected filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          {filteredEntries.length > 300 && (
            <p className="text-[11px] text-slate-500">
              Showing first 300 of {filteredEntries.length} matching rows. Narrow filters above to inspect remaining rows.
            </p>
          )}
        </div>
      )}

      {/* Import Batch Log */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2">
          <History className="w-4 h-4 text-slate-600" />
          <h3 className="text-sm font-semibold text-slate-900">Historical Import Batch Log</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Batch Code</th>
                <th className="px-4 py-2.5 font-semibold">Service &amp; Source</th>
                <th className="px-4 py-2.5 font-semibold">Status</th>
                <th className="px-4 py-2.5 font-semibold text-right">Imported / Skipped</th>
                <th className="px-4 py-2.5 font-semibold text-right">Paid / Unpaid Due</th>
                <th className="px-4 py-2.5 font-semibold">Timestamp (IST)</th>
                <th className="px-4 py-2.5 font-semibold text-right">Inspect</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {batches.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-6 text-center text-slate-500">
                    No historical import batches yet. Fetch from Google Sheets or upload an Excel/CSV file above.
                  </td>
                </tr>
              ) : (
                batches.map((b) => (
                  <tr key={b.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-mono font-semibold text-slate-900">{b.batchCode}</td>
                    <td className="px-4 py-2.5">
                      <span className="font-semibold text-slate-800">{b.serviceType}</span> · {b.sourceType}
                      <span className="block text-[11px] text-slate-500 truncate max-w-[260px]">
                        {b.fileName || b.spreadsheetId}
                      </span>
                    </td>
                    <td className="px-4 py-2.5"><StatusText status={b.status} /></td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      {b.importedCount} imported · {b.skippedDuplicateCount} dup · {b.skippedManualCount} skipped
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums">
                      <span className="text-emerald-700">{formatINR(b.totalImportedPaise)}</span>
                      {' / '}
                      <span className="text-red-700">{formatINR(b.totalOutstandingPaise)}</span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-500">
                      {formatDateTimeIST(b.approvedAt || b.createdAt)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => loadBatch(b.id)}
                        className="px-2.5 py-1 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded hover:bg-blue-100 cursor-pointer"
                      >
                        Open
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Inline Entry Resolution Modal */}
      {editingEntry && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl max-w-xl w-full p-5 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Resolve Entry — {editingEntry.rawCustomerName} ({formatMonthLabel(editingEntry.accountingMonth)})
                </h3>
                <p className="text-xs text-slate-500 font-mono">
                  Raw cell: "{editingEntry.rawMonthValue || '(blank)'}" · Pay col: "{editingEntry.rawPaymentCode || '—'}" · Amount col: "{editingEntry.rawAmountCol || '—'}"
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingEntry(null)}
                className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                Close
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Match Existing {editingEntry.serviceType} Customer
                </label>
                <div className="flex gap-2 mb-2">
                  <input
                    type="text"
                    value={custSearch}
                    onChange={(e) => searchCustomers(e.target.value, editingEntry.serviceType)}
                    placeholder="Search customer name, box no, mobile..."
                    className="flex-1 px-3 py-1.5 border border-slate-300 rounded-lg"
                  />
                </div>
                <select
                  value={selectedCustomerId ?? ''}
                  onChange={(e) => setSelectedCustomerId(e.target.value ? Number(e.target.value) : null)}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">-- Leave Unmatched --</option>
                  {custResults.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.customerCode} · {c.name} ({c.area}) · {c.setTopBoxNo ? `Box ${c.setTopBoxNo}` : c.mobile}
                    </option>
                  ))}
                </select>
                <label className="mt-1.5 inline-flex items-center gap-2 text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={applyToRow}
                    onChange={(e) => setApplyToRow(e.target.checked)}
                  />
                  Apply matched customer to all months in spreadsheet row #{editingEntry.rowNumber}
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-100">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Status</label>
                  <select
                    value={editStatus}
                    onChange={(e) => setEditStatus(e.target.value as typeof editStatus)}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="PAID">Paid</option>
                    <option value="UNPAID">Unpaid</option>
                    <option value="DEACTIVATED">Deactivated (DA)</option>
                    <option value="NEEDS_REVIEW">Needs Manual Review</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Collector</label>
                  <select
                    value={editCollector}
                    onChange={(e) => setEditCollector(e.target.value as '' | 'B' | 'N')}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">None / Direct</option>
                    <option value="B">Balaji (B)</option>
                    <option value="N">Nitheesh (N)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Original Monthly Bill (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={editBillRupees}
                    onChange={(e) => setEditBillRupees(e.target.value)}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Paid Amount (₹)</label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={editPaidRupees}
                    onChange={(e) => setEditPaidRupees(e.target.value)}
                    className="w-full px-3 py-1.5 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-slate-700 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={editSkip}
                  onChange={(e) => setEditSkip(e.target.checked)}
                />
                Skip this entry during import
              </label>
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setEditingEntry(null)}
                className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingEntry}
                onClick={handleSaveEntryEdit}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer disabled:opacity-50"
              >
                {savingEntry ? 'Saving...' : 'Save Correction'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Owner Approval Confirm Dialog */}
      <ConfirmDialog
        open={confirmApproveOpen}
        title={`Approve & Execute Historical ${activeBatch?.serviceType || ''} Import`}
        description={`Ready to import ${readyToImportCount} validated historical bill(s) from batch ${activeBatch?.batchCode || ''} inside a single database transaction. Duplicate periods, unresolved manual-review records, and unmatched rows will be skipped safely without altering existing customer records or payments.`}
        confirmLabel="Approve & Import Now"
        loading={approving}
        onConfirm={handleApproveImport}
        onCancel={() => setConfirmApproveOpen(false)}
      />
    </div>
  );
};
