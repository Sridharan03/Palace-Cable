import React, { useState } from 'react';
import { ArrowLeft, CheckCircle2, Download, FileSpreadsheet, Layers, Tv, Upload, Wifi } from 'lucide-react';
import { apiFetch, downloadFile } from '../../lib/api.ts';

type ImportServiceMode = 'AUTO' | 'CABLE' | 'INTERNET';

interface ValidatedRow {
  rowIndex: number;
  customerCode: string;
  existingCustomerId?: number | null;
  existingCustomerCode?: string | null;
  name: string;
  mobile: string;
  alternateMobile: string;
  address: string;
  area: string;
  status: string;
  cableEnabled: boolean;
  cableChargeRupees: number;
  setTopBoxNo?: string;
  internetEnabled: boolean;
  internetChargeRupees: number;
  internetUsername?: string;
  internetPlanName?: string;
  internetSpeed?: string;
  openingBalanceRupees: number;
  pendingMonths?: number;
  errors: string[];
  warnings: string[];
  isDuplicate: boolean;
  skip: boolean;
}

const APP_FIELDS = [
  { key: 'customerCode', label: 'Customer ID (optional)' },
  { key: 'name', label: 'Customer Name *' },
  { key: 'mobile', label: 'Mobile Number (10 digits or blank)' },
  { key: 'alternateMobile', label: 'Alternate Mobile' },
  { key: 'address', label: 'Full Address' },
  { key: 'area', label: 'Area / Locality' },
  { key: 'status', label: 'Customer Status' },
  { key: 'cableEnabled', label: 'Cable Enabled (YES/NO)' },
  { key: 'cableCharge', label: 'Cable Charge (₹)' },
  { key: 'setTopBoxNo', label: 'Set-Top Box / Box No' },
  { key: 'cableConnectionNo', label: 'Cable Connection No' },
  { key: 'internetEnabled', label: 'Internet Enabled (YES/NO)' },
  { key: 'internetCharge', label: 'Internet Charge (₹)' },
  { key: 'internetUsername', label: 'Internet Username / PPPoE' },
  { key: 'internetPlanName', label: 'Internet Plan Name' },
  { key: 'internetSpeed', label: 'Internet Speed' },
  { key: 'openingBalance', label: 'Pending / Opening Balance (₹)' },
  { key: 'pendingMonths', label: 'Pending Months Count (e.g. 1, 2, 3)' },
  { key: 'whatsappConsent', label: 'WhatsApp Opt-In (optional, default NO)' },
  { key: 'remarks', label: 'Remarks' },
];

function computeAutoMapping(headers: string[], mode: ImportServiceMode): Record<string, string> {
  const autoMap: Record<string, string> = {};
  for (const f of APP_FIELDS) {
    const match = headers.find((h) => {
      const hl = h.toLowerCase().replace(/[^a-z0-9]/g, '');
      const kl = f.key.toLowerCase();
      if (hl.includes(kl)) return true;
      if (f.key === 'mobile' && (hl.includes('phone') || hl.includes('contact') || hl === 'mob' || hl.includes('cell'))) return true;
      if (f.key === 'customerCode' && (hl.includes('customerid') || hl === 'id' || hl === 'code' || hl === 'slno')) return true;
      if (f.key === 'name' && (hl === 'name' || hl.includes('customername') || hl.includes('subscriber'))) return true;
      if (f.key === 'area' && (hl.includes('locality') || hl.includes('zone') || hl.includes('ward'))) return true;
      if (f.key === 'setTopBoxNo' && (hl.includes('box') || hl.includes('stb') || hl.includes('settop'))) return true;
      if (
        f.key === 'pendingMonths' &&
        (hl.includes('pendingmonth') || hl.includes('monthspending') || hl.includes('duemonth') || hl === 'months')
      ) {
        return true;
      }
      if (
        f.key === 'openingBalance' &&
        (hl.includes('pendingamount') ||
          hl.includes('pendingbalance') ||
          hl.includes('pendingdue') ||
          hl === 'pending' ||
          hl.includes('outstanding') ||
          hl.includes('arrear') ||
          hl.includes('dueamount') ||
          hl === 'due' ||
          hl.includes('balance'))
      ) {
        return true;
      }
      if (
        f.key === 'internetUsername' &&
        (hl.includes('username') || hl.includes('userid') || hl.includes('pppoe') || hl.includes('login') || hl.includes('mac'))
      ) {
        return true;
      }
      if (f.key === 'internetPlanName' && (hl.includes('plan') || hl.includes('package') || hl.includes('tariff'))) {
        return true;
      }
      if (f.key === 'internetSpeed' && (hl.includes('speed') || hl.includes('mbps') || hl.includes('bandwidth'))) {
        return true;
      }
      if (
        mode === 'INTERNET' &&
        f.key === 'internetCharge' &&
        (hl === 'amount' || hl === 'amt' || hl.includes('charge') || hl.includes('fee') || hl.includes('monthly') || hl.includes('bill') || hl.includes('rate'))
      ) {
        return true;
      }
      if (
        mode === 'CABLE' &&
        f.key === 'cableCharge' &&
        (hl === 'amount' || hl === 'amt' || hl.includes('charge') || hl.includes('fee') || hl.includes('monthly') || hl.includes('bill') || hl.includes('rate'))
      ) {
        return true;
      }
      return false;
    });
    if (match) autoMap[f.key] = match;
  }
  return autoMap;
}

export const ExcelImportWizard: React.FC<{
  initialService?: 'ALL' | 'CABLE' | 'INTERNET';
  onBack: () => void;
  onComplete: (importedMode?: ImportServiceMode) => void;
}> = ({ initialService = 'ALL', onBack, onComplete }) => {
  const defaultMode: ImportServiceMode =
    initialService === 'CABLE' ? 'CABLE' : initialService === 'INTERNET' ? 'INTERNET' : 'AUTO';
  const [importServiceMode, setImportServiceMode] = useState<ImportServiceMode>(defaultMode);
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [filename, setFilename] = useState('');
  const [headers, setHeaders] = useState<string[]>([]);
  const [rawRows, setRawRows] = useState<Record<string, string>[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [validatedRows, setValidatedRows] = useState<ValidatedRow[]>([]);
  const [updateExistingPending, setUpdateExistingPending] = useState(true);
  const [summary, setSummary] = useState<{ totalRows: number; imported: number; updatedExisting?: number; skipped: number; duplicates: number; invalid: number } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleModeChange = (nextMode: ImportServiceMode) => {
    setImportServiceMode(nextMode);
    if (headers.length > 0) {
      setMapping(computeAutoMapping(headers, nextMode));
    }
  };

  const handleFileUpload = async (file: File) => {
    setError('');
    setLoading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiFetch<{ filename: string; headers: string[]; rows: Record<string, string>[] }>(
        '/api/customers/import/parse',
        { method: 'POST', body: fd }
      );
      setFilename(res.filename);
      setHeaders(res.headers);
      setRawRows(res.rows);
      setMapping(computeAutoMapping(res.headers, importServiceMode));
      setStep(2);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse spreadsheet');
    } finally {
      setLoading(false);
    }
  };

  const handleValidate = async () => {
    setError('');
    if (!mapping.name) {
      setError('Please map the Customer Name column before continuing.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch<{ rows: ValidatedRow[] }>('/api/customers/import/validate', {
        method: 'POST',
        body: JSON.stringify({ mapping, rows: rawRows, importServiceMode }),
      });
      setValidatedRows(res.rows);
      setStep(3);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Validation failed');
    } finally {
      setLoading(false);
    }
  };

  const updateCell = (idx: number, field: keyof ValidatedRow, value: unknown) => {
    setValidatedRows((prev) =>
      prev.map((r, i) => {
        if (i !== idx) return r;
        const next = { ...r, [field]: value };
        const errs: string[] = [];
        if (!next.name || next.name.trim().length < 2) errs.push('Missing customer name');
        const mobTrim = (next.mobile || '').trim();
        const mobDigits = mobTrim.replace(/\D/g, '');
        if (mobTrim && mobTrim.toLowerCase() !== 'not provided' && mobDigits.length !== 10) {
          errs.push('Mobile must be 10 digits or Not Provided');
        }
        if (next.cableChargeRupees < 0 || next.internetChargeRupees < 0) errs.push('Negative charges invalid');
        const nextSkip =
          field === 'skip'
            ? Boolean(value)
            : errs.length > 0
            ? next.skip
            : false;
        return { ...next, errors: errs, skip: nextSkip };
      })
    );
  };

  const handleCommit = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ summary: typeof summary }>('/api/customers/import/commit', {
        method: 'POST',
        body: JSON.stringify({ rows: validatedRows, importServiceMode, updateExistingPending }),
      });
      setSummary(res.summary);
      setStep(4);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setLoading(false);
    }
  };

  const readyCount = validatedRows.filter((r) => !r.skip && r.errors.length === 0).length;
  const errorCount = validatedRows.filter((r) => r.errors.length > 0).length;

  const templateServiceQuery = importServiceMode === 'AUTO' ? 'ALL' : importServiceMode;
  const templateFileName =
    importServiceMode === 'INTERNET'
      ? 'CableNet_Internet_Import_Template.xlsx'
      : importServiceMode === 'CABLE'
      ? 'CableNet_Cable_Import_Template.xlsx'
      : 'CableNet_Customer_Import_Template.xlsx';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="p-2 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 text-slate-700" />
          </button>
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              {importServiceMode === 'INTERNET'
                ? 'Import Internet Broadband Customers'
                : importServiceMode === 'CABLE'
                ? 'Import Cable TV Customers'
                : 'Excel / CSV Customer Import Wizard'}
            </h1>
            <p className="text-xs text-slate-500">Step {step} of 4 · Safely import XLSX or CSV customer spreadsheets</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => downloadFile(`/api/customers/import-template?service=${templateServiceQuery}`, templateFileName)}
          className="inline-flex items-center gap-2 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
        >
          <Download className="w-4 h-4" />
          Download {importServiceMode === 'INTERNET' ? 'Internet' : importServiceMode === 'CABLE' ? 'Cable' : 'Combined'} Template
        </button>
      </div>

      {/* Dataset Type Selector */}
      {step <= 2 && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
          <p className="text-xs font-semibold text-slate-700 uppercase tracking-wider">1. Which customer dataset are you uploading?</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {[
              {
                id: 'CABLE' as const,
                title: 'Cable TV Customers Only',
                desc: 'All rows imported strictly as Cable TV subscribers',
                Icon: Tv,
              },
              {
                id: 'INTERNET' as const,
                title: 'Internet Broadband Only',
                desc: 'All rows imported strictly as Internet subscribers',
                Icon: Wifi,
              },
              {
                id: 'AUTO' as const,
                title: 'Combined (Cable & Internet)',
                desc: 'Auto-detects Cable and/or Internet columns per row',
                Icon: Layers,
              },
            ].map((opt) => {
              const Icon = opt.Icon;
              const active = importServiceMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleModeChange(opt.id)}
                  className={`p-3 rounded-xl border text-left transition-colors cursor-pointer flex items-start gap-2.5 ${
                    active
                      ? opt.id === 'INTERNET'
                        ? 'bg-blue-50 border-blue-600 text-blue-950'
                        : 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="w-4 h-4 mt-0.5 shrink-0" />
                  <div>
                    <p className="text-xs font-bold">{opt.title}</p>
                    <p className={`text-[11px] mt-0.5 ${active && opt.id !== 'INTERNET' ? 'text-slate-300' : 'text-slate-500'}`}>
                      {opt.desc}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {error && <div className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-700">{error}</div>}

      {step === 1 && (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
          <FileSpreadsheet className="w-10 h-10 text-emerald-700 mx-auto mb-3" />
          <h2 className="text-base font-semibold text-slate-900">
            Upload {importServiceMode === 'INTERNET' ? 'Internet Broadband' : importServiceMode === 'CABLE' ? 'Cable TV' : 'Customer'} Spreadsheet
          </h2>
          <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
            Upload your Excel (.xlsx) or CSV (.csv) spreadsheet. Existing Cable TV and Internet customers are never overwritten silently.
          </p>
          <label className="mt-6 inline-flex items-center gap-2 px-5 py-2.5 bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold rounded-lg cursor-pointer">
            <Upload className="w-4 h-4" />
            <span>{loading ? 'Reading Spreadsheet...' : 'Choose XLSX or CSV File'}</span>
            <input
              type="file"
              accept=".xlsx,.csv"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleFileUpload(file);
              }}
            />
          </label>
        </div>
      )}

      {step === 2 && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Map Columns ({filename}) —{' '}
              <span className="text-blue-700">
                {importServiceMode === 'INTERNET' ? 'Internet Broadband Mode' : importServiceMode === 'CABLE' ? 'Cable TV Mode' : 'Combined Mode'}
              </span>
            </h2>
            <p className="text-xs text-slate-500">{rawRows.length} rows detected · Match spreadsheet headers to CableNet fields</p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {APP_FIELDS.map((field) => (
              <div key={field.key}>
                <label className="block text-xs font-medium text-slate-700 mb-1">{field.label}</label>
                <select
                  value={mapping[field.key] || ''}
                  onChange={(e) => setMapping((prev) => ({ ...prev, [field.key]: e.target.value }))}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
                >
                  <option value="">— Ignore / Not Mapped —</option>
                  {headers.map((h) => (
                    <option key={h} value={h}>{h}</option>
                  ))}
                </select>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button type="button" onClick={() => setStep(1)} className="px-4 py-2 text-sm border border-slate-300 rounded-lg cursor-pointer">
              Back
            </button>
            <button
              type="button"
              disabled={loading}
              onClick={handleValidate}
              className="px-5 py-2 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 cursor-pointer"
            >
              {loading ? 'Validating...' : 'Validate & Preview →'}
            </button>
          </div>
        </div>
      )}

      {step === 3 && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-sm">
                <span className="font-semibold text-emerald-700">{readyCount} ready to import</span>
                <span className="mx-2 text-slate-300">·</span>
                <span className="font-semibold text-red-700">{errorCount} with errors (skipped or editable below)</span>
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={updateExistingPending}
                  onChange={(e) => setUpdateExistingPending(e.target.checked)}
                />
                Permanently save pending dues for matching existing customers (only changes when payment is recorded)
              </label>
            </div>
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => setStep(2)} className="px-3 py-2 text-xs border border-slate-300 rounded-lg cursor-pointer">
                Remap Columns
              </button>
              <button
                type="button"
                disabled={loading || readyCount === 0}
                onClick={handleCommit}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer"
              >
                {loading ? 'Importing...' : `Confirm & Save ${readyCount} Rows`}
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto max-h-[500px]">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 sticky top-0">
                <tr>
                  <th className="px-3 py-2 font-semibold">#</th>
                  <th className="px-3 py-2 font-semibold">Skip</th>
                  <th className="px-3 py-2 font-semibold">ID</th>
                  <th className="px-3 py-2 font-semibold">Name</th>
                  <th className="px-3 py-2 font-semibold">Mobile</th>
                  <th className="px-3 py-2 font-semibold">Area</th>
                  <th className="px-3 py-2 font-semibold">Service</th>
                  <th className="px-3 py-2 font-semibold">Cable ₹</th>
                  <th className="px-3 py-2 font-semibold">Net ₹</th>
                  <th className="px-3 py-2 font-semibold">Pending ₹ / Mo</th>
                  <th className="px-3 py-2 font-semibold">Validation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {validatedRows.map((r, idx) => (
                  <tr key={r.rowIndex} className={r.errors.length > 0 ? 'bg-red-50/40' : ''}>
                    <td className="px-3 py-2 font-mono text-slate-500">{r.rowIndex}</td>
                    <td className="px-3 py-2">
                      <input
                        type="checkbox"
                        checked={r.skip}
                        onChange={(e) => updateCell(idx, 'skip', e.target.checked)}
                      />
                    </td>
                    <td className="px-3 py-2 font-mono">{r.existingCustomerCode || r.customerCode || 'Auto'}</td>
                    <td className="px-3 py-2">
                      <input
                        type="text"
                        value={r.name}
                        onChange={(e) => updateCell(idx, 'name', e.target.value)}
                        className="px-2 py-1 border border-slate-200 rounded w-36"
                      />
                    </td>
                    <td className="px-3 py-2">
                      <input
                        type="text"
                        value={r.mobile}
                        onChange={(e) => updateCell(idx, 'mobile', e.target.value)}
                        className="px-2 py-1 border border-slate-200 rounded font-mono w-28"
                      />
                    </td>
                    <td className="px-3 py-2">{r.area}</td>
                    <td className="px-3 py-2 font-mono">
                      {r.cableEnabled && r.internetEnabled
                        ? 'Both'
                        : r.internetEnabled
                        ? 'Internet'
                        : r.cableEnabled
                        ? 'Cable TV'
                        : '—'}
                    </td>
                    <td className="px-3 py-2 font-mono">{r.cableChargeRupees}</td>
                    <td className="px-3 py-2 font-mono">{r.internetChargeRupees}</td>
                    <td className="px-3 py-2 font-mono">
                      ₹{r.openingBalanceRupees}
                      {(r.pendingMonths ?? 0) > 0 ? ` (${r.pendingMonths} mo)` : ''}
                    </td>
                    <td className="px-3 py-2">
                      {r.errors.length > 0 ? (
                        <span className="text-red-700 font-medium">{r.errors.join('; ')}</span>
                      ) : r.warnings.length > 0 ? (
                        <span className="text-amber-700">{r.warnings.join('; ')}</span>
                      ) : (
                        <span className="text-emerald-700">Valid</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {step === 4 && summary && (
        <div className="bg-white border border-slate-200 rounded-xl p-8 max-w-xl mx-auto text-center space-y-4">
          <CheckCircle2 className="w-12 h-12 text-emerald-700 mx-auto" />
          <h2 className="text-lg font-bold text-slate-900">Import Saved Permanently</h2>
          <p className="text-xs text-slate-500">
            Imported customer &amp; pending balances are stored permanently and will only update when payments are recorded.
          </p>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-left pt-2">
            <div className="p-3 bg-slate-50 rounded-lg">
              <p className="text-xs text-slate-500">Total Rows</p>
              <p className="text-lg font-bold font-mono">{summary.totalRows}</p>
            </div>
            <div className="p-3 bg-emerald-50 rounded-lg">
              <p className="text-xs text-emerald-700">New Imported</p>
              <p className="text-lg font-bold font-mono text-emerald-700">{summary.imported}</p>
            </div>
            {(summary.updatedExisting ?? 0) > 0 && (
              <div className="p-3 bg-blue-50 rounded-lg">
                <p className="text-xs text-blue-700">Existing Updated</p>
                <p className="text-lg font-bold font-mono text-blue-700">{summary.updatedExisting}</p>
              </div>
            )}
            <div className="p-3 bg-slate-50 rounded-lg">
              <p className="text-xs text-slate-500">Skipped</p>
              <p className="text-lg font-bold font-mono">{summary.skipped}</p>
            </div>
            <div className="p-3 bg-amber-50 rounded-lg">
              <p className="text-xs text-amber-700">Duplicates</p>
              <p className="text-lg font-bold font-mono text-amber-700">{summary.duplicates}</p>
            </div>
            <div className="p-3 bg-red-50 rounded-lg">
              <p className="text-xs text-red-700">Invalid</p>
              <p className="text-lg font-bold font-mono text-red-700">{summary.invalid}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onComplete(importServiceMode)}
            className="mt-4 px-5 py-2.5 bg-blue-700 text-white text-sm font-semibold rounded-lg hover:bg-blue-800 cursor-pointer"
          >
            {importServiceMode === 'INTERNET'
              ? 'Go to Internet Customers →'
              : importServiceMode === 'CABLE'
              ? 'Go to Cable TV Customers →'
              : 'Go to Customer Master →'}
          </button>
        </div>
      )}
    </div>
  );
};
