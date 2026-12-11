import crypto from 'crypto';
import ExcelJS from 'exceljs';
import type { Prisma } from '@prisma/client';
import { getPrisma } from '../db.ts';
import { createNotification, writeAuditLog } from '../audit.ts';
import { addISTCalendarDays, formatMonthLabel } from '../../shared/date.ts';
import { getGoogleSheetsConfigStatus, readHistoricalGoogleSheet } from './googleSheetsService.ts';

export type HistoricalServiceType = 'CABLE' | 'INTERNET';

export const DEFAULT_CABLE_SPREADSHEET_ID =
  (process.env.GOOGLE_CABLE_HISTORY_SPREADSHEET_ID || '1HR-sTXx4F3yVxp-qkGv5VaZgzFO4-8jT4MyWosEfVH4').trim();

export const DEFAULT_INTERNET_SPREADSHEET_ID =
  (process.env.GOOGLE_INTERNET_HISTORY_SPREADSHEET_ID || '1ph5Lz63B_u6ijS7uf_YjGJZufu62529g8gKFFZwlm3E').trim();

export const ALLOWED_HISTORICAL_MONTHS: Record<HistoricalServiceType, string[]> = {
  CABLE: ['2026-08', '2026-09', '2026-10', '2026-11'],
  INTERNET: ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'],
};

const ALL_KNOWN_MONTH_MAP: Array<{ patterns: RegExp[]; yearMonth: string }> = [
  { patterns: [/^jun(e)?(\s*[-/]?\s*20?26)?$/i, /^2026[-/]0?6$/], yearMonth: '2026-06' },
  { patterns: [/^jul(y)?(\s*[-/]?\s*20?26)?$/i, /^2026[-/]0?7$/], yearMonth: '2026-07' },
  { patterns: [/^aug(ust)?(\s*[-/]?\s*20?26)?$/i, /^2026[-/]0?8$/], yearMonth: '2026-08' },
  { patterns: [/^sep(t|tember)?(\s*[-/]?\s*20?26)?$/i, /^2026[-/]0?9$/], yearMonth: '2026-09' },
  { patterns: [/^oct(ober)?(\s*[-/]?\s*20?26)?$/i, /^2026[-/]10$/], yearMonth: '2026-10' },
  { patterns: [/^nov(ember)?(\s*[-/]?\s*20?26)?$/i, /^2026[-/]11$/], yearMonth: '2026-11' },
];

export function extractSpreadsheetId(input: string): string {
  const trimmed = String(input || '').trim();
  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (urlMatch?.[1]) return urlMatch[1];
  return trimmed;
}

export function getHistoricalSourcesInfo() {
  const sheetsCfg = getGoogleSheetsConfigStatus();
  return {
    googleAuth: {
      configured: sheetsCfg.hasServiceCredentials,
      authMethod: sheetsCfg.authMethod,
      serviceAccountEmail: sheetsCfg.serviceAccountEmail,
      readOnlyScope: 'https://www.googleapis.com/auth/spreadsheets.readonly',
    },
    sources: {
      CABLE: {
        serviceType: 'CABLE' as const,
        label: 'Cable TV Historical Sheet',
        spreadsheetId: DEFAULT_CABLE_SPREADSHEET_ID,
        spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${DEFAULT_CABLE_SPREADSHEET_ID}`,
        allowedMonths: ALLOWED_HISTORICAL_MONTHS.CABLE,
        allowedMonthsLabel: 'August – November 2026 (June & July strictly excluded)',
      },
      INTERNET: {
        serviceType: 'INTERNET' as const,
        label: 'Internet Broadband Historical Sheet',
        spreadsheetId: DEFAULT_INTERNET_SPREADSHEET_ID,
        spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${DEFAULT_INTERNET_SPREADSHEET_ID}`,
        allowedMonths: ALLOWED_HISTORICAL_MONTHS.INTERNET,
        allowedMonthsLabel: 'June – November 2026',
      },
    },
  };
}

function normalizeText(val: string | null | undefined): string {
  return String(val || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function normalizeBoxNo(val: string | null | undefined): string {
  return String(val || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

function normalizePhone(val: string | null | undefined): string {
  const digits = String(val || '').replace(/\D/g, '');
  if (!digits || digits === '0') return '';
  if (digits.length > 10) return digits.slice(-10);
  if (digits.length < 7) return '';
  return digits;
}

function parsePositiveRupeesToPaise(raw: string | null | undefined): number | null {
  const cleaned = String(raw || '')
    .replace(/[₹,\s]/g, '')
    .trim();
  if (!cleaned) return null;
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

function detectMonthFromHeader(header: string): string | null {
  const clean = String(header || '').trim();
  if (!clean) return null;
  for (const m of ALL_KNOWN_MONTH_MAP) {
    if (m.patterns.some((rx) => rx.test(clean))) {
      return m.yearMonth;
    }
  }
  return null;
}

function resolveCollector(rawPayment: string, rawAmount: string, rawCell: string): {
  collectorTag: 'B' | 'N' | null;
  collectorName: 'Balaji' | 'Nitheesh' | null;
} {
  const checkToken = (s: string): 'B' | 'N' | null => {
    const t = s.trim().toUpperCase();
    if (!t) return null;
    if (t === 'B' || /\bBALAJI\b/.test(t)) return 'B';
    if (t === 'N' || /\bNITHEESH\b/.test(t) || /\bNITHISH\b/.test(t)) return 'N';
    return null;
  };
  const tag = checkToken(rawCell) || checkToken(rawPayment) || checkToken(rawAmount);
  if (tag === 'B') return { collectorTag: 'B', collectorName: 'Balaji' };
  if (tag === 'N') return { collectorTag: 'N', collectorName: 'Nitheesh' };
  return { collectorTag: null, collectorName: null };
}

function splitCsvLine(line: string): string[] {
  const res: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      res.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  res.push(cur.trim());
  return res;
}

export async function parseHistoricalUploadBuffer(
  buffer: Buffer,
  filename: string,
  preferredTabName?: string
): Promise<{ grid: string[][]; sheetTitles: string[]; selectedTab: string }> {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.csv')) {
    const text = buffer.toString('utf8').replace(/^\uFEFF/, '');
    const lines = text.split(/\r?\n/);
    const grid = lines
      .map((l) => splitCsvLine(l))
      .filter((row) => row.some((c) => c.trim().length > 0));
    return { grid, sheetTitles: ['CSV'], selectedTab: 'CSV' };
  }

  const wb = new ExcelJS.Workbook();
  // @ts-ignore ExcelJS accepts Node Buffer
  await wb.xlsx.load(buffer);
  const sheetTitles = wb.worksheets.map((w) => w.name);
  if (sheetTitles.length === 0) {
    throw new Error('Uploaded Excel workbook has no readable worksheets.');
  }
  const ws =
    (preferredTabName ? wb.worksheets.find((w) => w.name === preferredTabName) : undefined) || wb.worksheets[0];

  const grid: string[][] = [];
  const maxRow = ws.rowCount;
  const maxCol = Math.max(1, ws.columnCount || 15);
  for (let r = 1; r <= maxRow; r++) {
    const row = ws.getRow(r);
    const cells: string[] = [];
    let anyVal = false;
    for (let c = 1; c <= maxCol; c++) {
      const cell = row.getCell(c);
      let str = '';
      if (cell.text !== undefined && cell.text !== null && cell.text !== '') {
        str = String(cell.text).trim();
      } else if (cell.value !== null && cell.value !== undefined) {
        if (typeof cell.value === 'object' && 'result' in cell.value) {
          str = String((cell.value as { result?: unknown }).result ?? '').trim();
        } else {
          str = String(cell.value).trim();
        }
      }
      if (str) anyVal = true;
      cells.push(str);
    }
    if (anyVal) grid.push(cells);
  }

  return { grid, sheetTitles, selectedTab: ws.name };
}

interface ParsedRow {
  rowNumber: number;
  sectionArea: string | null;
  customerCode: string;
  customerName: string;
  boxNo: string;
  phone: string;
  paymentCode: string;
  amountCol: string;
  cells: Array<{ accountingMonth: string; monthHeader: string; rawValue: string }>;
}

export function extractStructuredHistoricalRows(
  grid: string[][],
  serviceType: HistoricalServiceType
): {
  headerRowNumber: number;
  detectedMonthColumns: Array<{ accountingMonth: string; header: string }>;
  ignoredDisallowedMonths: string[];
  warnings: string[];
  rows: ParsedRow[];
} {
  if (!grid || grid.length === 0) {
    throw new Error('Spreadsheet is empty. No rows found.');
  }

  const allowedSet = new Set(ALLOWED_HISTORICAL_MONTHS[serviceType]);

  // Locate header row: contains Customer / Name column + at least one other recognizable field or month
  let headerIdx = -1;
  for (let i = 0; i < Math.min(grid.length, 25); i++) {
    const rowLower = grid[i].map((c) => normalizeText(c));
    const hasNameCol = rowLower.some((c) =>
      ['customer', 'customer name', 'name', 'subscriber', 'subscriber name'].includes(c)
    );
    const hasSupportCol = rowLower.some(
      (c) =>
        ['box no', 'box', 'set top box', 'stb', 'phone', 'mobile', 'payment', 'amount'].includes(c) ||
        detectMonthFromHeader(c) !== null
    );
    if (hasNameCol && hasSupportCol) {
      headerIdx = i;
      break;
    }
  }

  if (headerIdx === -1) {
    throw new Error(
      'Could not find a valid header row containing "Customer" and billing/month columns (e.g. Aug, Sept, Oct, Nov or Jun–Nov).'
    );
  }

  const headerRow = grid[headerIdx];
  const headerNorm = headerRow.map((h) => normalizeText(h));

  const findColIdx = (candidates: string[]) => headerNorm.findIndex((h) => candidates.includes(h));

  const customerCodeIdx = findColIdx(['customer id', 'customer code', 'id', 'code']);
  const nameIdx = findColIdx(['customer', 'customer name', 'name', 'subscriber', 'subscriber name']);
  const boxIdx = findColIdx(['box no', 'box', 'set top box', 'stb', 'set top box no', 'stb no']);
  const phoneIdx = findColIdx(['phone', 'mobile', 'mobile number', 'phone number', 'contact']);
  const paymentIdx = findColIdx(['payment', 'collector', 'pay', 'mode', 'collected by']);
  const amountIdx = findColIdx(['amount', 'monthly charge', 'monthly amount', 'charge', 'plan amount', 'tariff']);

  const monthCols: Array<{ colIdx: number; accountingMonth: string; header: string }> = [];
  const ignoredDisallowedMonths: string[] = [];

  headerRow.forEach((rawHeader, idx) => {
    const ym = detectMonthFromHeader(rawHeader);
    if (!ym) return;
    if (allowedSet.has(ym)) {
      if (!monthCols.some((m) => m.accountingMonth === ym)) {
        monthCols.push({ colIdx: idx, accountingMonth: ym, header: rawHeader.trim() });
      }
    } else {
      ignoredDisallowedMonths.push(`${rawHeader.trim()} (${ym})`);
    }
  });

  const warnings: string[] = [];
  if (ignoredDisallowedMonths.length > 0) {
    warnings.push(
      `Strictly ignored disallowed ${serviceType} month column(s): ${ignoredDisallowedMonths.join(', ')}. Only ${ALLOWED_HISTORICAL_MONTHS[serviceType].map(formatMonthLabel).join(', ')} are allowed.`
    );
  }

  if (monthCols.length === 0) {
    const expectedList =
      serviceType === 'CABLE'
        ? 'Aug, Sept, Oct, Nov (2026)'
        : 'Jun, Jul, Aug, Sept, Oct, Nov (2026)';
    throw new Error(
      `No eligible ${serviceType} historical month columns found in this spreadsheet. Expected month columns covering ${expectedList}. Found columns: [${headerRow.filter(Boolean).join(', ')}].`
    );
  }

  const rows: ParsedRow[] = [];
  let currentArea: string | null = null;

  for (let r = headerIdx + 1; r < grid.length; r++) {
    const rawRow = grid[r];
    if (!rawRow || rawRow.every((c) => !String(c || '').trim())) continue;

    const rawName = String(rawRow[nameIdx] || '').trim();
    const rawBox = boxIdx >= 0 ? String(rawRow[boxIdx] || '').trim() : '';
    const rawPhone = phoneIdx >= 0 ? String(rawRow[phoneIdx] || '').trim() : '';
    const rawPay = paymentIdx >= 0 ? String(rawRow[paymentIdx] || '').trim() : '';
    const rawAmt = amountIdx >= 0 ? String(rawRow[amountIdx] || '').trim() : '';
    const rawCode = customerCodeIdx >= 0 ? String(rawRow[customerCodeIdx] || '').trim() : '';

    // Detect repeated header row mid-file
    if (
      normalizeText(rawName) === normalizeText(headerRow[nameIdx]) &&
      (amountIdx < 0 || normalizeText(rawAmt) === normalizeText(headerRow[amountIdx]))
    ) {
      continue;
    }

    // Detect section/area heading row (e.g. "SPN", "AKS", "NN" alone in first non-empty cell)
    const nonEmptyIndices = rawRow
      .map((val, idx) => ({ val: String(val || '').trim(), idx }))
      .filter((x) => x.val.length > 0);
    if (nonEmptyIndices.length === 1 && nonEmptyIndices[0].idx <= 1) {
      const token = nonEmptyIndices[0].val;
      if (!/^\d+(\.\d+)?$/.test(token) && token.length <= 24) {
        currentArea = token;
        continue;
      }
    }

    // Detect summary / total footer rows (empty name + numeric totals, or "TOTAL" / "GRAND TOTAL")
    const nameLower = normalizeText(rawName);
    if (!rawName || nameLower === 'total' || nameLower === 'grand total' || nameLower.startsWith('total ')) {
      continue;
    }

    const cells = monthCols.map((mc) => ({
      accountingMonth: mc.accountingMonth,
      monthHeader: mc.header,
      rawValue: String(rawRow[mc.colIdx] || '').trim(),
    }));

    rows.push({
      rowNumber: r + 1,
      sectionArea: currentArea,
      customerCode: rawCode,
      customerName: rawName,
      boxNo: rawBox,
      phone: rawPhone,
      paymentCode: rawPay,
      amountCol: rawAmt,
      cells,
    });
  }

  return {
    headerRowNumber: headerIdx + 1,
    detectedMonthColumns: monthCols.map((m) => ({ accountingMonth: m.accountingMonth, header: m.header })),
    ignoredDisallowedMonths,
    warnings,
    rows,
  };
}

interface CandidateCustomer {
  id: number;
  customerCode: string;
  name: string;
  mobile: string;
  alternateMobile: string | null;
  area: string;
  status: string;
  cableEnabled: boolean;
  cableChargePaise: number;
  setTopBoxNo: string | null;
  internetEnabled: boolean;
  internetChargePaise: number;
}

function matchCustomerRow(
  row: ParsedRow,
  customers: CandidateCustomer[],
  serviceType: HistoricalServiceType
): {
  matchStatus: 'MATCHED' | 'UNMATCHED' | 'DUPLICATE_CANDIDATE';
  matchedCustomer: CandidateCustomer | null;
  matchMethod: string | null;
  candidates: CandidateCustomer[];
} {
  // 1. Customer Code exact match
  if (row.customerCode) {
    const codeUpper = row.customerCode.trim().toUpperCase();
    const byCode = customers.filter((c) => c.customerCode.toUpperCase() === codeUpper);
    if (byCode.length === 1) {
      return { matchStatus: 'MATCHED', matchedCustomer: byCode[0], matchMethod: 'CUSTOMER_CODE', candidates: [] };
    }
  }

  // 2. Set-Top Box No match (strongest identifier for Cable)
  const boxNorm = normalizeBoxNo(row.boxNo);
  if (boxNorm && serviceType === 'CABLE') {
    const byBox = customers.filter((c) => normalizeBoxNo(c.setTopBoxNo) === boxNorm);
    if (byBox.length === 1) {
      return { matchStatus: 'MATCHED', matchedCustomer: byBox[0], matchMethod: 'SET_TOP_BOX', candidates: [] };
    }
    if (byBox.length > 1) {
      const nameNorm = normalizeText(row.customerName);
      const narrowed = byBox.filter((c) => normalizeText(c.name) === nameNorm);
      if (narrowed.length === 1) {
        return { matchStatus: 'MATCHED', matchedCustomer: narrowed[0], matchMethod: 'SET_TOP_BOX', candidates: [] };
      }
      return { matchStatus: 'DUPLICATE_CANDIDATE', matchedCustomer: null, matchMethod: null, candidates: byBox };
    }
  }

  // 3. Phone number match (normalized 10-digit)
  const phoneNorm = normalizePhone(row.phone);
  if (phoneNorm) {
    const byPhone = customers.filter(
      (c) => normalizePhone(c.mobile) === phoneNorm || normalizePhone(c.alternateMobile) === phoneNorm
    );
    if (byPhone.length === 1) {
      return { matchStatus: 'MATCHED', matchedCustomer: byPhone[0], matchMethod: 'MOBILE', candidates: [] };
    }
    if (byPhone.length > 1) {
      const nameNorm = normalizeText(row.customerName);
      const narrowed = byPhone.filter((c) => normalizeText(c.name) === nameNorm);
      if (narrowed.length === 1) {
        return { matchStatus: 'MATCHED', matchedCustomer: narrowed[0], matchMethod: 'MOBILE', candidates: [] };
      }
      return { matchStatus: 'DUPLICATE_CANDIDATE', matchedCustomer: null, matchMethod: null, candidates: byPhone };
    }
  }

  // 4. Exact Name match within the selected service
  const nameNorm = normalizeText(row.customerName);
  if (nameNorm) {
    const byName = customers.filter((c) => normalizeText(c.name) === nameNorm);
    if (byName.length === 1) {
      return { matchStatus: 'MATCHED', matchedCustomer: byName[0], matchMethod: 'EXACT_NAME', candidates: [] };
    }
    if (byName.length > 1) {
      // Narrow by section area ONLY if unique within area and no conflicting box no
      if (row.sectionArea && !boxNorm) {
        const areaNorm = normalizeText(row.sectionArea);
        const byArea = byName.filter((c) => normalizeText(c.area) === areaNorm);
        if (byArea.length === 1) {
          return { matchStatus: 'MATCHED', matchedCustomer: byArea[0], matchMethod: 'EXACT_NAME', candidates: [] };
        }
      }
      return { matchStatus: 'DUPLICATE_CANDIDATE', matchedCustomer: null, matchMethod: null, candidates: byName };
    }
  }

  return { matchStatus: 'UNMATCHED', matchedCustomer: null, matchMethod: null, candidates: [] };
}

function interpretHistoricalCell(params: {
  rawMonthValue: string;
  rawPaymentCode: string;
  rawAmountCol: string;
  matchedCustomer: CandidateCustomer | null;
  serviceType: HistoricalServiceType;
  isSparseMonth?: boolean;
  deactivatedInEarlierMonth?: boolean;
}): {
  collectorTag: 'B' | 'N' | null;
  collectorName: 'Balaji' | 'Nitheesh' | null;
  interpretedStatus: 'PAID' | 'UNPAID' | 'DEACTIVATED' | 'NEEDS_REVIEW';
  amountSource: string;
  originalBillPaise: number;
  paidAmountPaise: number;
  remainingDuePaise: number;
  needsManualReview: boolean;
  reviewReason: string | null;
  isDeactivated: boolean;
  shouldSkipByDefault: boolean;
  notes: string | null;
} {
  const {
    rawMonthValue,
    rawPaymentCode,
    rawAmountCol,
    matchedCustomer,
    serviceType,
    isSparseMonth = false,
    deactivatedInEarlierMonth = false,
  } = params;
  const val = String(rawMonthValue || '').trim();
  const valUpper = val.toUpperCase();
  const collector = resolveCollector(rawPaymentCode, rawAmountCol, val);
  const rowAmountPaise = parsePositiveRupeesToPaise(rawAmountCol);
  const customerChargePaise = matchedCustomer
    ? serviceType === 'CABLE'
      ? matchedCustomer.cableChargePaise
      : matchedCustomer.internetChargePaise
    : 0;
  const customerIsInactive =
    matchedCustomer?.status === 'DISCONNECTED' || matchedCustomer?.status === 'INACTIVE';

  const extraNote =
    rawAmountCol && parsePositiveRupeesToPaise(rawAmountCol) === null && !['P', 'PAID', 'DA'].includes(rawAmountCol.trim().toUpperCase())
      ? `Sheet note: ${rawAmountCol.trim()}`
      : null;

  // 1. DA => Deactivated (also carry forward DA across subsequent blank months and respect already-DISCONNECTED/INACTIVE customers on blank cells)
  const amountColUpper = rawAmountCol.trim().toUpperCase();
  if (
    valUpper === 'DA' ||
    valUpper === 'DEACTIVATED' ||
    (val === '' &&
      (amountColUpper === 'DA' ||
        amountColUpper === 'DEACTIVATED' ||
        deactivatedInEarlierMonth ||
        customerIsInactive))
  ) {
    return {
      collectorTag: collector.collectorTag,
      collectorName: collector.collectorName,
      interpretedStatus: 'DEACTIVATED',
      amountSource: 'DEACTIVATED_DA',
      originalBillPaise: 0,
      paidAmountPaise: 0,
      remainingDuePaise: 0,
      needsManualReview: false,
      reviewReason: null,
      isDeactivated: true,
      shouldSkipByDefault: false,
      notes:
        extraNote ||
        (deactivatedInEarlierMonth || customerIsInactive
          ? 'Inactive/deactivated customer — blank month carried as DA (₹0 due)'
          : 'Deactivated customer (DA) in historical sheet — not a payment'),
    };
  }

  // 2. Blank => In sparse/unentered months (<25% populated), auto-skip blank cells so unrecorded months never fabricate huge fake pending balances.
  if (val === '') {
    if (isSparseMonth) {
      return {
        collectorTag: collector.collectorTag,
        collectorName: collector.collectorName,
        interpretedStatus: 'NEEDS_REVIEW',
        amountSource: 'SPARSE_MONTH_BLANK_SKIPPED',
        originalBillPaise: 0,
        paidAmountPaise: 0,
        remainingDuePaise: 0,
        needsManualReview: false,
        reviewReason: null,
        isDeactivated: false,
        shouldSkipByDefault: true,
        notes:
          extraNote ||
          'Blank cell in partially-recorded month (<25% entries recorded) — auto-skipped to avoid false pending balance',
      };
    }

    const establishedPaise =
      customerChargePaise > 0
        ? customerChargePaise
        : rowAmountPaise !== null && rowAmountPaise > 0
        ? rowAmountPaise
        : 0;

    if (establishedPaise <= 0) {
      return {
        collectorTag: collector.collectorTag,
        collectorName: collector.collectorName,
        interpretedStatus: 'NEEDS_REVIEW',
        amountSource: 'NEEDS_MANUAL_REVIEW',
        originalBillPaise: 0,
        paidAmountPaise: 0,
        remainingDuePaise: 0,
        needsManualReview: true,
        reviewReason: matchedCustomer
          ? 'Blank cell (Unpaid), but customer monthly charge is ₹0 / missing — Amount requires manual review'
          : 'Blank cell (Unpaid), and customer is unmatched with no numeric Amount — requires manual review',
        isDeactivated: false,
        shouldSkipByDefault: false,
        notes: extraNote,
      };
    }

    return {
      collectorTag: collector.collectorTag,
      collectorName: collector.collectorName,
      interpretedStatus: 'UNPAID',
      amountSource: customerChargePaise > 0 ? 'CUSTOMER_MONTHLY_CHARGE' : 'SHEET_AMOUNT_COLUMN',
      originalBillPaise: establishedPaise,
      paidAmountPaise: 0,
      remainingDuePaise: establishedPaise,
      needsManualReview: false,
      reviewReason: null,
      isDeactivated: false,
      shouldSkipByDefault: false,
      notes: extraNote,
    };
  }

  // 3. P or Paid => Fully paid (resolve numeric Amount col -> Existing customer monthly charge fallback -> Needs manual review)
  if (valUpper === 'P' || valUpper === 'PAID') {
    if (rowAmountPaise !== null && rowAmountPaise > 0) {
      return {
        collectorTag: collector.collectorTag,
        collectorName: collector.collectorName,
        interpretedStatus: 'PAID',
        amountSource: 'SHEET_AMOUNT_COLUMN',
        originalBillPaise: rowAmountPaise,
        paidAmountPaise: rowAmountPaise,
        remainingDuePaise: 0,
        needsManualReview: false,
        reviewReason: null,
        isDeactivated: false,
        shouldSkipByDefault: false,
        notes: extraNote,
      };
    }

    if (customerChargePaise > 0) {
      return {
        collectorTag: collector.collectorTag,
        collectorName: collector.collectorName,
        interpretedStatus: 'PAID',
        amountSource: 'CUSTOMER_MONTHLY_FALLBACK',
        originalBillPaise: customerChargePaise,
        paidAmountPaise: customerChargePaise,
        remainingDuePaise: 0,
        needsManualReview: false,
        reviewReason: null,
        isDeactivated: false,
        shouldSkipByDefault: false,
        notes: 'Existing customer monthly charge – fallback',
      };
    }

    return {
      collectorTag: collector.collectorTag,
      collectorName: collector.collectorName,
      interpretedStatus: 'NEEDS_REVIEW',
      amountSource: 'NEEDS_MANUAL_REVIEW',
      originalBillPaise: 0,
      paidAmountPaise: 0,
      remainingDuePaise: 0,
      needsManualReview: true,
      reviewReason: 'Amount requires manual review (marked Paid/P without numeric amount or positive customer charge)',
      isDeactivated: false,
      shouldSkipByDefault: false,
      notes: 'Amount requires manual review',
    };
  }

  // 4. Numeric cell value => Preserve exact recorded amount
  const numericPaise = parsePositiveRupeesToPaise(val);
  if (numericPaise !== null) {
    if (numericPaise === 0) {
      return {
        collectorTag: collector.collectorTag,
        collectorName: collector.collectorName,
        interpretedStatus: 'NEEDS_REVIEW',
        amountSource: 'NEEDS_MANUAL_REVIEW',
        originalBillPaise: 0,
        paidAmountPaise: 0,
        remainingDuePaise: 0,
        needsManualReview: true,
        reviewReason: 'Zero numeric cell ("0") recorded — verify whether unpaid or waived',
        isDeactivated: false,
        shouldSkipByDefault: false,
        notes: extraNote,
      };
    }

    const referenceBill =
      rowAmountPaise !== null && rowAmountPaise > 0
        ? rowAmountPaise
        : customerChargePaise > 0
        ? customerChargePaise
        : numericPaise;

    // If the recorded payment matches the customer's current monthly rate (rate revision, e.g. ₹320 -> ₹300),
    // treat it as a full payment with ₹0 remaining due rather than fabricating a phantom partial balance.
    const matchesCurrentCustomerRate = customerChargePaise > 0 && numericPaise === customerChargePaise;
    const originalBillPaise =
      matchesCurrentCustomerRate || numericPaise >= referenceBill ? numericPaise : referenceBill;
    const paidAmountPaise = numericPaise;
    const remainingDuePaise = Math.max(0, originalBillPaise - paidAmountPaise);

    return {
      collectorTag: collector.collectorTag,
      collectorName: collector.collectorName,
      interpretedStatus: remainingDuePaise > 0 ? 'UNPAID' : 'PAID',
      amountSource: 'SHEET_NUMERIC_CELL',
      originalBillPaise,
      paidAmountPaise,
      remainingDuePaise,
      needsManualReview: false,
      reviewReason: null,
      isDeactivated: false,
      shouldSkipByDefault: false,
      notes: extraNote,
    };
  }

  // 5. Collector code (B / N) or ambiguous text alone in monthly cell => Never assume Paid -> Manual Review
  return {
    collectorTag: collector.collectorTag,
    collectorName: collector.collectorName,
    interpretedStatus: 'NEEDS_REVIEW',
    amountSource: 'AMBIGUOUS_VALUE',
    originalBillPaise: 0,
    paidAmountPaise: 0,
    remainingDuePaise: 0,
    needsManualReview: true,
    reviewReason: `Unclear monthly value "${val}"${collector.collectorName ? ` (collector: ${collector.collectorName})` : ''} without confirmed Paid status or numeric amount — requires manual review`,
    isDeactivated: false,
    shouldSkipByDefault: false,
    notes: extraNote,
  };
}

export async function createHistoricalPreviewFromGrid(params: {
  sourceType: 'GOOGLE_SHEET' | 'EXCEL_UPLOAD' | 'CSV_UPLOAD';
  serviceType: HistoricalServiceType;
  spreadsheetId?: string | null;
  sheetTabName?: string | null;
  fileName?: string | null;
  grid: string[][];
  actorId: number;
}) {
  const prisma = getPrisma();
  const parsed = extractStructuredHistoricalRows(params.grid, params.serviceType);

  const customers = await prisma.customer.findMany({
    where: {
      isDeleted: false,
      ...(params.serviceType === 'CABLE' ? { cableEnabled: true } : { internetEnabled: true }),
    },
    select: {
      id: true,
      customerCode: true,
      name: true,
      mobile: true,
      alternateMobile: true,
      area: true,
      status: true,
      cableEnabled: true,
      cableChargePaise: true,
      setTopBoxNo: true,
      internetEnabled: true,
      internetChargePaise: true,
    },
    orderBy: { id: 'asc' },
  });

  const allowedMonths = ALLOWED_HISTORICAL_MONTHS[params.serviceType];
  const existingInvoices = await prisma.invoice.findMany({
    where: {
      accountingMonth: { in: allowedMonths },
      serviceScope: { in: [params.serviceType, 'COMBINED'] },
    },
    select: { customerId: true, accountingMonth: true, serviceScope: true },
  });
  const existingInvKeys = new Set(
    existingInvoices.map((inv) => `${inv.customerId}:${inv.accountingMonth}:${inv.serviceScope}`)
  );

  // Detect sparse/unentered historical months (<25% non-blank entries across parsed rows)
  // so blank cells in unentered months never fabricate blanket unpaid pending balances.
  const monthCellStats = new Map<string, { total: number; filled: number }>();
  for (const row of parsed.rows) {
    for (const cell of row.cells) {
      const stat = monthCellStats.get(cell.accountingMonth) || { total: 0, filled: 0 };
      stat.total += 1;
      if (String(cell.rawValue || '').trim().length > 0) stat.filled += 1;
      monthCellStats.set(cell.accountingMonth, stat);
    }
  }
  const sparseMonths = new Set<string>();
  for (const [m, stat] of monthCellStats.entries()) {
    if (stat.total >= 5 && stat.filled / stat.total < 0.25) {
      sparseMonths.add(m);
    }
  }

  const seenBatchCustMonths = new Set<string>();
  const batchCode = `HIST-${params.serviceType.slice(0, 3)}-${Date.now()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

  const matchedRowSet = new Set<number>();
  const unmatchedRowSet = new Set<number>();
  const duplicateRowSet = new Set<number>();

  let paidCellsCount = 0;
  let unpaidCellsCount = 0;
  let deactivatedCount = 0;
  let manualReviewCount = 0;
  let fallbackAmountCount = 0;
  let totalOutstandingPaise = 0;

  const entryRows: Prisma.HistoricalImportEntryCreateManyInput[] = [];

  for (const row of parsed.rows) {
    const match = matchCustomerRow(row, customers, params.serviceType);
    if (match.matchStatus === 'MATCHED') matchedRowSet.add(row.rowNumber);
    else if (match.matchStatus === 'DUPLICATE_CANDIDATE') duplicateRowSet.add(row.rowNumber);
    else unmatchedRowSet.add(row.rowNumber);

    let deactivatedInEarlierMonth = false;
    const chronologicalCells = [...row.cells].sort((a, b) => a.accountingMonth.localeCompare(b.accountingMonth));

    for (const cell of chronologicalCells) {
      const interp = interpretHistoricalCell({
        rawMonthValue: cell.rawValue,
        rawPaymentCode: row.paymentCode,
        rawAmountCol: row.amountCol,
        matchedCustomer: match.matchedCustomer,
        serviceType: params.serviceType,
        isSparseMonth: sparseMonths.has(cell.accountingMonth),
        deactivatedInEarlierMonth,
      });

      if (interp.isDeactivated) {
        deactivatedInEarlierMonth = true;
      } else if (interp.interpretedStatus === 'PAID') {
        deactivatedInEarlierMonth = false;
      }

      const custId = match.matchedCustomer?.id ?? null;
      let existingBillConflict = false;
      let conflictNote = interp.notes;
      let reviewReason = interp.reviewReason;
      let needsManualReview = interp.needsManualReview;

      if (custId) {
        const dbScopeKey = `${custId}:${cell.accountingMonth}:${params.serviceType}`;
        const dbCombinedKey = `${custId}:${cell.accountingMonth}:COMBINED`;
        const batchKey = `${custId}:${cell.accountingMonth}`;

        if (existingInvKeys.has(dbScopeKey) || existingInvKeys.has(dbCombinedKey)) {
          existingBillConflict = true;
          conflictNote = [conflictNote, 'Bill already exists in DB for this customer & month'].filter(Boolean).join(' · ');
        } else if (seenBatchCustMonths.has(batchKey)) {
          existingBillConflict = true;
          needsManualReview = true;
          reviewReason = 'Duplicate row within spreadsheet for the same customer & billing month';
          conflictNote = [conflictNote, 'Duplicate row within spreadsheet'].filter(Boolean).join(' · ');
        } else {
          seenBatchCustMonths.add(batchKey);
        }
      }

      if (!interp.shouldSkipByDefault) {
        if (interp.interpretedStatus === 'PAID') paidCellsCount++;
        else if (interp.interpretedStatus === 'UNPAID') unpaidCellsCount++;
        else if (interp.interpretedStatus === 'DEACTIVATED') deactivatedCount++;
        if (needsManualReview) manualReviewCount++;
        if (interp.amountSource === 'CUSTOMER_MONTHLY_FALLBACK') fallbackAmountCount++;
        totalOutstandingPaise += interp.remainingDuePaise;
      }

      entryRows.push({
        batchId: 0, // filled below
        rowNumber: row.rowNumber,
        sectionArea: row.sectionArea,
        rawCustomerName: row.customerName,
        rawBoxNo: row.boxNo || null,
        rawPhone: row.phone || null,
        rawPaymentCode: row.paymentCode || null,
        rawAmountCol: row.amountCol || null,
        accountingMonth: cell.accountingMonth,
        monthHeader: cell.monthHeader,
        rawMonthValue: cell.rawValue,
        serviceType: params.serviceType,
        matchStatus: match.matchStatus,
        matchedCustomerId: custId,
        matchMethod: match.matchMethod,
        candidateMatchesJson:
          match.candidates.length > 0
            ? JSON.stringify(
                match.candidates.map((c) => ({
                  id: c.id,
                  customerCode: c.customerCode,
                  name: c.name,
                  mobile: c.mobile,
                  area: c.area,
                  setTopBoxNo: c.setTopBoxNo,
                  monthlyChargeRupees:
                    (params.serviceType === 'CABLE' ? c.cableChargePaise : c.internetChargePaise) / 100,
                }))
              )
            : null,
        collectorTag: interp.collectorTag,
        collectorName: interp.collectorName,
        interpretedStatus: interp.interpretedStatus,
        amountSource: interp.amountSource,
        originalBillPaise: interp.originalBillPaise,
        paidAmountPaise: interp.paidAmountPaise,
        remainingDuePaise: interp.remainingDuePaise,
        needsManualReview,
        reviewReason,
        isDeactivated: interp.isDeactivated,
        existingBillConflict,
        skipImport: interp.shouldSkipByDefault,
        importOutcome: 'PENDING',
        notes: conflictNote,
      });
    }
  }

  const batch = await prisma.$transaction(async (tx) => {
    const createdBatch = await tx.historicalImportBatch.create({
      data: {
        batchCode,
        sourceType: params.sourceType,
        serviceType: params.serviceType,
        spreadsheetId: params.spreadsheetId || null,
        sheetTabName: params.sheetTabName || null,
        fileName: params.fileName || null,
        allowedMonthsJson: JSON.stringify(ALLOWED_HISTORICAL_MONTHS[params.serviceType]),
        status: 'PREVIEWED',
        totalCustomerRows: parsed.rows.length,
        totalMonthCells: entryRows.length,
        matchedCustomers: matchedRowSet.size,
        unmatchedCustomers: unmatchedRowSet.size,
        duplicateCandidates: duplicateRowSet.size,
        paidCellsCount,
        unpaidCellsCount,
        deactivatedCount,
        manualReviewCount,
        fallbackAmountCount,
        totalOutstandingPaise,
        createdById: params.actorId,
      },
    });

    if (entryRows.length > 0) {
      await tx.historicalImportEntry.createMany({
        data: entryRows.map((e) => ({ ...e, batchId: createdBatch.id })),
      });
    }

    return createdBatch;
  });

  const detail = await getHistoricalBatchDetail(batch.id);
  return {
    ...detail,
    warnings: parsed.warnings,
    ignoredDisallowedMonths: parsed.ignoredDisallowedMonths,
    detectedMonthColumns: parsed.detectedMonthColumns,
  };
}

export async function fetchGoogleSheetAndCreatePreview(params: {
  serviceType: HistoricalServiceType;
  spreadsheetId?: string;
  sheetTabName?: string;
  actorId: number;
}) {
  const defaultId =
    params.serviceType === 'CABLE' ? DEFAULT_CABLE_SPREADSHEET_ID : DEFAULT_INTERNET_SPREADSHEET_ID;
  const cleanId = extractSpreadsheetId(params.spreadsheetId || defaultId);

  const sheetData = await readHistoricalGoogleSheet({
    spreadsheetId: cleanId,
    sheetTabName: params.sheetTabName,
  });

  const preview = await createHistoricalPreviewFromGrid({
    sourceType: 'GOOGLE_SHEET',
    serviceType: params.serviceType,
    spreadsheetId: sheetData.spreadsheetId,
    sheetTabName: sheetData.selectedTab,
    fileName: `${sheetData.spreadsheetTitle} (${sheetData.selectedTab})`,
    grid: sheetData.values,
    actorId: params.actorId,
  });

  return {
    ...preview,
    sheetMeta: {
      spreadsheetId: sheetData.spreadsheetId,
      spreadsheetTitle: sheetData.spreadsheetTitle,
      sheetTitles: sheetData.sheetTitles,
      selectedTab: sheetData.selectedTab,
      readOnly: sheetData.readOnly,
    },
  };
}

async function recalculateBatchCountersTx(tx: Prisma.TransactionClient, batchId: number) {
  const entries = await tx.historicalImportEntry.findMany({ where: { batchId } });
  const matchedRows = new Set<number>();
  const unmatchedRows = new Set<number>();
  const dupRows = new Set<number>();

  let paidCellsCount = 0;
  let unpaidCellsCount = 0;
  let deactivatedCount = 0;
  let manualReviewCount = 0;
  let fallbackAmountCount = 0;
  let totalOutstandingPaise = 0;

  for (const e of entries) {
    if (e.matchStatus === 'MATCHED' || e.matchStatus === 'MANUAL_MATCHED') matchedRows.add(e.rowNumber);
    else if (e.matchStatus === 'DUPLICATE_CANDIDATE') dupRows.add(e.rowNumber);
    else unmatchedRows.add(e.rowNumber);

    if (!e.skipImport) {
      if (e.interpretedStatus === 'PAID') paidCellsCount++;
      else if (e.interpretedStatus === 'UNPAID') unpaidCellsCount++;
      else if (e.interpretedStatus === 'DEACTIVATED') deactivatedCount++;
      if (e.needsManualReview) manualReviewCount++;
      if (e.amountSource === 'CUSTOMER_MONTHLY_FALLBACK') fallbackAmountCount++;
      totalOutstandingPaise += e.remainingDuePaise;
    }
  }

  return tx.historicalImportBatch.update({
    where: { id: batchId },
    data: {
      matchedCustomers: matchedRows.size,
      unmatchedCustomers: unmatchedRows.size,
      duplicateCandidates: dupRows.size,
      paidCellsCount,
      unpaidCellsCount,
      deactivatedCount,
      manualReviewCount,
      fallbackAmountCount,
      totalOutstandingPaise,
    },
  });
}

export async function updateHistoricalEntryOverride(params: {
  batchId: number;
  entryId: number;
  matchedCustomerId?: number | null;
  applyCustomerMatchToSameRow?: boolean;
  originalBillPaise?: number;
  paidAmountPaise?: number;
  interpretedStatus?: 'PAID' | 'UNPAID' | 'DEACTIVATED' | 'NEEDS_REVIEW';
  collectorTag?: 'B' | 'N' | null;
  skipImport?: boolean;
  notes?: string | null;
}) {
  const prisma = getPrisma();

  return prisma.$transaction(async (tx) => {
    const batch = await tx.historicalImportBatch.findUnique({ where: { id: params.batchId } });
    if (!batch) throw new Error('Import batch not found');
    if (batch.status === 'COMPLETED') {
      throw new Error('Cannot modify entries of an already completed import batch.');
    }

    const entry = await tx.historicalImportEntry.findUnique({ where: { id: params.entryId } });
    if (!entry || entry.batchId !== params.batchId) {
      throw new Error('Import entry not found in this batch.');
    }

    // Optionally apply newly assigned customer across all months of the same spreadsheet row
    if (params.matchedCustomerId !== undefined && params.applyCustomerMatchToSameRow) {
      const cust = params.matchedCustomerId
        ? await tx.customer.findUnique({ where: { id: params.matchedCustomerId } })
        : null;
      if (params.matchedCustomerId && (!cust || cust.isDeleted)) {
        throw new Error('Selected customer does not exist');
      }

      const siblings = await tx.historicalImportEntry.findMany({
        where: { batchId: params.batchId, rowNumber: entry.rowNumber },
      });

      for (const sib of siblings) {
        let existingConflict = false;
        if (cust) {
          const dup = await tx.invoice.findFirst({
            where: {
              customerId: cust.id,
              accountingMonth: sib.accountingMonth,
              serviceScope: { in: [sib.serviceType, 'COMBINED'] },
            },
            select: { id: true },
          });
          existingConflict = Boolean(dup);
        }

        const interp = cust
          ? interpretHistoricalCell({
              rawMonthValue: sib.rawMonthValue,
              rawPaymentCode: sib.rawPaymentCode || '',
              rawAmountCol: sib.rawAmountCol || '',
              matchedCustomer: {
                id: cust.id,
                customerCode: cust.customerCode,
                name: cust.name,
                mobile: cust.mobile,
                alternateMobile: cust.alternateMobile,
                area: cust.area,
                status: cust.status,
                cableEnabled: cust.cableEnabled,
                cableChargePaise: cust.cableChargePaise,
                setTopBoxNo: cust.setTopBoxNo,
                internetEnabled: cust.internetEnabled,
                internetChargePaise: cust.internetChargePaise,
              },
              serviceType: sib.serviceType as HistoricalServiceType,
            })
          : null;

        await tx.historicalImportEntry.update({
          where: { id: sib.id },
          data: {
            matchedCustomerId: cust ? cust.id : null,
            matchStatus: cust ? 'MANUAL_MATCHED' : 'UNMATCHED',
            matchMethod: cust ? 'OWNER_MANUAL' : null,
            existingBillConflict: existingConflict,
            ...(interp
              ? {
                  interpretedStatus: interp.interpretedStatus,
                  amountSource: interp.amountSource,
                  originalBillPaise: interp.originalBillPaise,
                  paidAmountPaise: interp.paidAmountPaise,
                  remainingDuePaise: interp.remainingDuePaise,
                  needsManualReview: interp.needsManualReview,
                  reviewReason: interp.reviewReason,
                  isDeactivated: interp.isDeactivated,
                  notes: interp.notes,
                }
              : {}),
          },
        });
      }
    }

    // Re-read entry in case sibling pass updated it, then apply specific single-entry overrides
    const current = await tx.historicalImportEntry.findUniqueOrThrow({ where: { id: params.entryId } });

    let nextCustomerId = current.matchedCustomerId;
    let nextMatchStatus = current.matchStatus;
    let nextMatchMethod = current.matchMethod;
    let nextConflict = current.existingBillConflict;

    if (params.matchedCustomerId !== undefined && !params.applyCustomerMatchToSameRow) {
      if (params.matchedCustomerId === null) {
        nextCustomerId = null;
        nextMatchStatus = 'UNMATCHED';
        nextMatchMethod = null;
        nextConflict = false;
      } else {
        const cust = await tx.customer.findUnique({ where: { id: params.matchedCustomerId } });
        if (!cust || cust.isDeleted) throw new Error('Selected customer not found');
        nextCustomerId = cust.id;
        nextMatchStatus = 'MANUAL_MATCHED';
        nextMatchMethod = 'OWNER_MANUAL';
        const dup = await tx.invoice.findFirst({
          where: {
            customerId: cust.id,
            accountingMonth: current.accountingMonth,
            serviceScope: { in: [current.serviceType, 'COMBINED'] },
          },
          select: { id: true },
        });
        nextConflict = Boolean(dup);
      }
    }

    let nextStatus = params.interpretedStatus ?? current.interpretedStatus;
    let nextOrig = params.originalBillPaise ?? current.originalBillPaise;
    let nextPaid = params.paidAmountPaise ?? current.paidAmountPaise;
    let nextRem = Math.max(0, nextOrig - nextPaid);
    let nextAmountSource = current.amountSource;
    let nextManualReview = current.needsManualReview;
    let nextReviewReason = current.reviewReason;
    let nextDeactivated = current.isDeactivated;

    if (params.originalBillPaise !== undefined || params.paidAmountPaise !== undefined || params.interpretedStatus !== undefined) {
      nextAmountSource = 'OWNER_MANUAL_OVERRIDE';
      if (nextStatus === 'DEACTIVATED') {
        nextDeactivated = true;
        nextOrig = 0;
        nextPaid = 0;
        nextRem = 0;
        nextManualReview = false;
        nextReviewReason = null;
      } else if (nextStatus === 'PAID') {
        nextDeactivated = false;
        if (params.paidAmountPaise === undefined && params.originalBillPaise !== undefined) {
          nextPaid = nextOrig;
        } else if (params.originalBillPaise === undefined && params.paidAmountPaise !== undefined && nextOrig < nextPaid) {
          nextOrig = nextPaid;
        }
        nextRem = Math.max(0, nextOrig - nextPaid);
        nextManualReview = nextOrig <= 0 || nextPaid <= 0;
        nextReviewReason = nextManualReview ? 'Enter positive bill and paid amount' : null;
      } else if (nextStatus === 'UNPAID') {
        nextDeactivated = false;
        if (params.paidAmountPaise === undefined) nextPaid = 0;
        nextRem = Math.max(0, nextOrig - nextPaid);
        nextManualReview = nextOrig <= 0;
        nextReviewReason = nextManualReview ? 'Enter positive unpaid bill amount' : null;
      }
    }

    const nextCollectorTag =
      params.collectorTag !== undefined ? params.collectorTag : current.collectorTag;
    const nextCollectorName =
      nextCollectorTag === 'B' ? 'Balaji' : nextCollectorTag === 'N' ? 'Nitheesh' : null;

    const updatedEntry = await tx.historicalImportEntry.update({
      where: { id: current.id },
      data: {
        matchedCustomerId: nextCustomerId,
        matchStatus: nextMatchStatus,
        matchMethod: nextMatchMethod,
        existingBillConflict: nextConflict,
        interpretedStatus: nextStatus,
        amountSource: nextAmountSource,
        originalBillPaise: nextOrig,
        paidAmountPaise: nextPaid,
        remainingDuePaise: nextRem,
        needsManualReview: nextManualReview,
        reviewReason: nextReviewReason,
        isDeactivated: nextDeactivated,
        collectorTag: nextCollectorTag,
        collectorName: nextCollectorName,
        skipImport: params.skipImport !== undefined ? params.skipImport : current.skipImport,
        notes: params.notes !== undefined ? params.notes : current.notes,
      },
      include: {
        matchedCustomer: {
          select: { id: true, customerCode: true, name: true, mobile: true, area: true, setTopBoxNo: true },
        },
      },
    });

    const updatedBatch = await recalculateBatchCountersTx(tx, params.batchId);
    return { batch: updatedBatch, entry: updatedEntry };
  });
}

export async function getHistoricalBatchDetail(batchId: number) {
  const prisma = getPrisma();
  const batch = await prisma.historicalImportBatch.findUnique({
    where: { id: batchId },
    include: {
      createdBy: { select: { id: true, fullName: true, username: true } },
      approvedBy: { select: { id: true, fullName: true, username: true } },
      entries: {
        include: {
          matchedCustomer: {
            select: {
              id: true,
              customerCode: true,
              name: true,
              mobile: true,
              area: true,
              status: true,
              setTopBoxNo: true,
              cableEnabled: true,
              cableChargePaise: true,
              internetEnabled: true,
              internetChargePaise: true,
            },
          },
        },
        orderBy: [{ rowNumber: 'asc' }, { accountingMonth: 'asc' }],
      },
    },
  });
  if (!batch) throw new Error('Historical import batch not found.');
  return {
    batch: {
      ...batch,
      allowedMonths: JSON.parse(batch.allowedMonthsJson) as string[],
    },
  };
}

export async function listHistoricalImportBatches() {
  const prisma = getPrisma();
  const batches = await prisma.historicalImportBatch.findMany({
    include: {
      createdBy: { select: { id: true, fullName: true } },
      approvedBy: { select: { id: true, fullName: true } },
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  return {
    batches: batches.map((b) => ({
      ...b,
      allowedMonths: (() => {
        try {
          return JSON.parse(b.allowedMonthsJson) as string[];
        } catch {
          return [];
        }
      })(),
    })),
  };
}

export async function executeHistoricalImportBatch(params: {
  batchId: number;
  ownerId: number;
  approved: boolean;
  autoCreateUnmatched?: boolean;
  ipAddress?: string | null;
  forceFailAfterFirstWriteForTest?: boolean;
}) {
  if (!params.approved) {
    throw new Error('Explicit Owner preview approval is required before importing historical records.');
  }
  const autoCreateUnmatched = params.autoCreateUnmatched !== false;

  const prisma = getPrisma();
  const existingBatch = await prisma.historicalImportBatch.findUnique({
    where: { id: params.batchId },
  });
  if (!existingBatch) throw new Error('Historical import batch not found.');
  if (existingBatch.status === 'COMPLETED') {
    throw new Error(`Batch ${existingBatch.batchCode} has already been imported.`);
  }

  const allowedMonths = new Set<string>(ALLOWED_HISTORICAL_MONTHS[existingBatch.serviceType as HistoricalServiceType]);
  const serviceType = existingBatch.serviceType as HistoricalServiceType;
  const sourceLabel =
    existingBatch.sourceType === 'GOOGLE_SHEET'
      ? `GOOGLE_SHEET:${existingBatch.spreadsheetId || ''} (${existingBatch.sheetTabName || 'Sheet1'})`
      : `${existingBatch.sourceType}:${existingBatch.fileName || 'Upload'}`;

  try {
    const result = await prisma.$transaction(
      async (tx) => {
        const entries = await tx.historicalImportEntry.findMany({
          where: { batchId: existingBatch.id },
          orderBy: [{ rowNumber: 'asc' }, { accountingMonth: 'asc' }],
        });

        const users = await tx.user.findMany({
          where: { isActive: true },
          select: { id: true, fullName: true, username: true },
        });
        const findCollectorUserId = (collectorName: string | null): number => {
          if (!collectorName) return params.ownerId;
          const lower = collectorName.toLowerCase();
          const matched = users.find(
            (u) => u.fullName.toLowerCase().includes(lower) || u.username.toLowerCase().includes(lower)
          );
          return matched ? matched.id : params.ownerId;
        };

        const settings = await tx.businessSettings.findUnique({ where: { id: 1 } });
        const idPrefix = settings?.customerIdPrefix || 'CN-';
        let nextSeq = (await tx.customer.count()) + 1;
        const existingCodes = new Set(
          (await tx.customer.findMany({ select: { customerCode: true } })).map((c) => c.customerCode.toUpperCase())
        );
        const autoCreatedByRow = new Map<number, number>();
        const autoCreatedKeys = new Map<string, number>();

        let importedCount = 0;
        let skippedDuplicateCount = 0;
        let skippedManualCount = 0;
        let totalImportedPaidPaise = 0;
        let totalImportedOutstandingPaise = 0;

        for (let idx = 0; idx < entries.length; idx++) {
          const entry = entries[idx];

          // Strict period enforcement
          if (!allowedMonths.has(entry.accountingMonth)) {
            await tx.historicalImportEntry.update({
              where: { id: entry.id },
              data: { importOutcome: 'SKIPPED_DISALLOWED_MONTH' },
            });
            skippedManualCount++;
            continue;
          }

          if (entry.skipImport) {
            await tx.historicalImportEntry.update({
              where: { id: entry.id },
              data: { importOutcome: 'SKIPPED_BY_OWNER' },
            });
            skippedManualCount++;
            continue;
          }

          if (entry.needsManualReview) {
            await tx.historicalImportEntry.update({
              where: { id: entry.id },
              data: { importOutcome: 'SKIPPED_MANUAL' },
            });
            skippedManualCount++;
            continue;
          }

          let targetCustomerId = entry.matchedCustomerId;

          if (!targetCustomerId || entry.matchStatus === 'UNMATCHED' || entry.matchStatus === 'DUPLICATE_CANDIDATE') {
            if (!autoCreateUnmatched || entry.matchStatus === 'DUPLICATE_CANDIDATE') {
              await tx.historicalImportEntry.update({
                where: { id: entry.id },
                data: { importOutcome: 'SKIPPED_UNMATCHED' },
              });
              skippedManualCount++;
              continue;
            }

            // Reuse customer auto-created earlier in this same batch row (or matching name/area/box)
            const dedupKey = `${normalizeText(entry.rawCustomerName)}::${normalizeBoxNo(entry.rawBoxNo)}::${normalizePhone(entry.rawPhone)}`;
            let createdId = autoCreatedByRow.get(entry.rowNumber) ?? autoCreatedKeys.get(dedupKey);
            if (!createdId) {
              const rowSiblings = entries.filter((s) => s.rowNumber === entry.rowNumber);
              const maxBillPaise = rowSiblings.reduce((m, s) => Math.max(m, s.originalBillPaise), 0);
              const defaultCharge =
                serviceType === 'CABLE'
                  ? maxBillPaise || settings?.defaultCableChargePaise || 25000
                  : maxBillPaise || settings?.defaultInternetChargePaise || 50000;
              const allDeactivated = rowSiblings.every((s) => s.isDeactivated || s.interpretedStatus === 'DEACTIVATED');
              const phoneNorm = normalizePhone(entry.rawPhone);
              while (existingCodes.has(`${idPrefix}${String(nextSeq).padStart(4, '0')}`.toUpperCase())) {
                nextSeq++;
              }
              const newCode = `${idPrefix}${String(nextSeq++).padStart(4, '0')}`;
              existingCodes.add(newCode.toUpperCase());

              const newCust = await tx.customer.create({
                data: {
                  customerCode: newCode,
                  name: entry.rawCustomerName.trim(),
                  mobile: phoneNorm || 'Not Provided',
                  address: entry.sectionArea ? `${entry.sectionArea} Area` : 'Address Not Provided',
                  area: entry.sectionArea?.trim() || 'General',
                  status: allDeactivated ? 'DISCONNECTED' : 'ACTIVE',
                  cableEnabled: serviceType === 'CABLE',
                  cableChargePaise: serviceType === 'CABLE' ? defaultCharge : 0,
                  setTopBoxNo: serviceType === 'CABLE' && entry.rawBoxNo ? entry.rawBoxNo.trim() : null,
                  internetEnabled: serviceType === 'INTERNET',
                  internetChargePaise: serviceType === 'INTERNET' ? defaultCharge : 0,
                  openingBalancePaise: 0,
                },
              });
              createdId = newCust.id;
              autoCreatedByRow.set(entry.rowNumber, createdId);
              autoCreatedKeys.set(dedupKey, createdId);
            }

            targetCustomerId = createdId;
            await tx.historicalImportEntry.update({
              where: { id: entry.id },
              data: {
                matchedCustomerId: targetCustomerId,
                matchStatus: 'MANUAL_MATCHED',
                matchMethod: 'AUTO_CREATED_ON_IMPORT',
              },
            });
          }

          // Duplicate historical bill prevention by (customerId, accountingMonth, serviceScope)
          const existingInv = await tx.invoice.findFirst({
            where: {
              customerId: targetCustomerId,
              accountingMonth: entry.accountingMonth,
              serviceScope: { in: [serviceType, 'COMBINED'] },
            },
            select: { id: true },
          });
          if (existingInv) {
            await tx.historicalImportEntry.update({
              where: { id: entry.id },
              data: { importOutcome: 'SKIPPED_DUPLICATE', existingBillConflict: true },
            });
            skippedDuplicateCount++;
            continue;
          }

          const customer = await tx.customer.findUnique({ where: { id: targetCustomerId } });
          if (!customer || customer.isDeleted) {
            await tx.historicalImportEntry.update({
              where: { id: entry.id },
              data: { importOutcome: 'SKIPPED_UNMATCHED' },
            });
            skippedManualCount++;
            continue;
          }

          const monthTag = entry.accountingMonth.replace('-', '');
          const billingDate = new Date(`${entry.accountingMonth}-01T09:00:00.000+05:30`);
          const dueDate = new Date(`${entry.accountingMonth}-10T23:59:59.000+05:30`);
          const invoiceNumber = `HIST-${monthTag}-${serviceType.slice(0, 3)}-${String(customer.id).padStart(4, '0')}`;
          const now = new Date();

          // DEACTIVATED (DA): preserve deactivation flag on historical invoice, NEVER create payment
          if (entry.isDeactivated || entry.interpretedStatus === 'DEACTIVATED') {
            const daInvoice = await tx.invoice.create({
              data: {
                invoiceNumber,
                customerId: customer.id,
                accountingMonth: entry.accountingMonth,
                billingDate,
                dueDate,
                openingBalancePaise: 0,
                cableChargePaise: 0,
                internetChargePaise: 0,
                adjustmentPaise: 0,
                currentBillPaise: 0,
                totalPayablePaise: 0,
                paidAmountPaise: 0,
                creditAppliedPaise: 0,
                remainingDuePaise: 0,
                status: 'DEACTIVATED',
                isFinalized: true,
                serviceScope: serviceType,
                isHistorical: true,
                historicalServiceType: serviceType,
                historicalSource: sourceLabel,
                collectorTag: entry.collectorTag,
                collectorName: entry.collectorName,
                amountSource: 'DEACTIVATED_DA',
                historicalBatchId: existingBatch.id,
                historicalImportedAt: now,
                isDeactivatedInHistory: true,
                lines: {
                  create: [
                    {
                      serviceType,
                      description: `Historical ${serviceType} (${formatMonthLabel(entry.accountingMonth)}) — Deactivated (DA)`,
                      amountPaise: 0,
                    },
                  ],
                },
              },
            });

            await tx.historicalImportEntry.update({
              where: { id: entry.id },
              data: { importOutcome: 'IMPORTED', importedInvoiceId: daInvoice.id },
            });
            importedCount++;
            continue;
          }

          const origBill = Math.max(0, entry.originalBillPaise);
          const paidAmt = Math.max(0, entry.paidAmountPaise);
          const remDue = Math.max(0, origBill - paidAmt);

          if (origBill === 0 && paidAmt === 0) {
            await tx.historicalImportEntry.update({
              where: { id: entry.id },
              data: { importOutcome: 'SKIPPED_MANUAL' },
            });
            skippedManualCount++;
            continue;
          }

          const invStatus = remDue === 0 ? 'PAID' : paidAmt > 0 ? 'PARTIAL' : 'OVERDUE';

          const invoice = await tx.invoice.create({
            data: {
              invoiceNumber,
              customerId: customer.id,
              accountingMonth: entry.accountingMonth,
              billingDate,
              dueDate,
              openingBalancePaise: 0,
              cableChargePaise: serviceType === 'CABLE' ? origBill : 0,
              internetChargePaise: serviceType === 'INTERNET' ? origBill : 0,
              adjustmentPaise: 0,
              currentBillPaise: origBill,
              totalPayablePaise: origBill,
              paidAmountPaise: paidAmt,
              creditAppliedPaise: 0,
              remainingDuePaise: remDue,
              status: invStatus,
              isFinalized: false,
              serviceScope: serviceType,
              isHistorical: true,
              historicalServiceType: serviceType,
              historicalSource: sourceLabel,
              collectorTag: entry.collectorTag,
              collectorName: entry.collectorName,
              amountSource: entry.amountSource,
              historicalBatchId: existingBatch.id,
              historicalImportedAt: now,
              isDeactivatedInHistory: false,
              lines: {
                create: [
                  {
                    serviceType,
                    description: `Historical ${serviceType === 'CABLE' ? 'Cable TV' : 'Internet'} Bill — ${formatMonthLabel(entry.accountingMonth)}${entry.amountSource === 'CUSTOMER_MONTHLY_FALLBACK' ? ' (Fallback charge)' : ''}`,
                    amountPaise: origBill,
                  },
                ],
              },
            },
          });

          let createdPaymentId: number | null = null;
          if (paidAmt > 0) {
            const paymentDate = new Date(`${entry.accountingMonth}-15T12:00:00.000+05:30`);
            const idempotencyKey = `HIST-${serviceType}-${entry.accountingMonth}-C${customer.id}`;
            const methodHint = /gpay|upi|phonepe|paytm/i.test(`${entry.rawAmountCol || ''} ${entry.notes || ''}`)
              ? 'UPI'
              : 'CASH';
            const transactionId = `HTXN-${monthTag}-${serviceType.slice(0, 3)}-${String(customer.id).padStart(4, '0')}`;
            const receiptNumber = `HIST-${monthTag}-${serviceType.slice(0, 3)}-${String(customer.id).padStart(4, '0')}`;
            const collectorUserId = findCollectorUserId(entry.collectorName);

            const payment = await tx.payment.create({
              data: {
                transactionId,
                receiptNumber,
                idempotencyKey,
                customerId: customer.id,
                collectedById: collectorUserId,
                accountingMonth: entry.accountingMonth,
                amountPaise: paidAmt,
                method: methodHint,
                paymentDate,
                remarks: [
                  `Historical ${serviceType} import (${formatMonthLabel(entry.accountingMonth)})`,
                  entry.collectorName ? `Collector: ${entry.collectorName} (${entry.collectorTag})` : null,
                  entry.amountSource === 'CUSTOMER_MONTHLY_FALLBACK'
                    ? 'Existing customer monthly charge – fallback'
                    : null,
                ]
                  .filter(Boolean)
                  .join(' · '),
                status: 'CONFIRMED',
                reversalStatus: 'NONE',
                isHistorical: true,
                historicalServiceType: serviceType,
                collectorTag: entry.collectorTag,
                collectorName: entry.collectorName,
                historicalBatchId: existingBatch.id,
                historicalSource: sourceLabel,
              },
            });

            await tx.paymentAllocation.create({
              data: {
                paymentId: payment.id,
                invoiceId: invoice.id,
                allocatedAmountPaise: paidAmt,
              },
            });

            // Never overwrite a newer existing lastPaymentDate on Customer!
            if (!customer.lastPaymentDate || paymentDate > customer.lastPaymentDate) {
              await tx.customer.update({
                where: { id: customer.id },
                data: {
                  lastPaymentDate: paymentDate,
                  nextPaymentDueDate: customer.nextPaymentDueDate || addISTCalendarDays(paymentDate, 30),
                },
              });
            }

            createdPaymentId = payment.id;
            totalImportedPaidPaise += paidAmt;
          }

          totalImportedOutstandingPaise += remDue;

          await tx.historicalImportEntry.update({
            where: { id: entry.id },
            data: {
              importOutcome: 'IMPORTED',
              importedInvoiceId: invoice.id,
              importedPaymentId: createdPaymentId,
            },
          });

          importedCount++;

          if (params.forceFailAfterFirstWriteForTest && importedCount === 1) {
            throw new Error('SIMULATED_TRANSACTION_FAILURE_FOR_ROLLBACK_TEST');
          }
        }

        const completedBatch = await tx.historicalImportBatch.update({
          where: { id: existingBatch.id },
          data: {
            status: 'COMPLETED',
            approvedById: params.ownerId,
            approvedAt: new Date(),
            importedCount,
            skippedDuplicateCount,
            skippedManualCount,
            totalImportedPaise: totalImportedPaidPaise,
            totalOutstandingPaise: totalImportedOutstandingPaise,
            errorMessage: null,
          },
        });

        await writeAuditLog(
          {
            userId: params.ownerId,
            userRole: 'OWNER',
            actionType: 'HISTORICAL_IMPORT_COMPLETED',
            entityType: 'HistoricalImportBatch',
            entityId: existingBatch.id,
            newData: {
              batchCode: existingBatch.batchCode,
              serviceType,
              sourceType: existingBatch.sourceType,
              importedCount,
              skippedDuplicateCount,
              skippedManualCount,
              totalImportedPaidPaise,
              totalImportedOutstandingPaise,
            },
            reason: `Approved historical ${serviceType} import from ${sourceLabel}`,
            ipAddress: params.ipAddress,
          },
          tx as unknown as ReturnType<typeof getPrisma>
        );

        await createNotification(
          {
            targetRole: 'OWNER',
            title: `Historical ${serviceType} Import Completed`,
            message: `Batch ${existingBatch.batchCode}: ${importedCount} historical bill(s) imported (₹${(totalImportedPaidPaise / 100).toFixed(0)} paid, ₹${(totalImportedOutstandingPaise / 100).toFixed(0)} unpaid).`,
            category: 'SYSTEM',
            linkPath: '/owner/historical-import',
          },
          tx as unknown as ReturnType<typeof getPrisma>
        );

        return {
          batch: completedBatch,
          importedCount,
          skippedDuplicateCount,
          skippedManualCount,
          totalImportedPaidPaise,
          totalImportedOutstandingPaise,
        };
      },
      { maxWait: 15000, timeout: 120000 }
    );

    return result;
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Historical import transaction failed';
    await prisma.historicalImportBatch
      .update({
        where: { id: existingBatch.id },
        data: { status: 'FAILED', errorMessage: msg.slice(0, 500) },
      })
      .catch(() => {});
    throw err;
  }
}

export async function getHistoricalReportsData(filters?: {
  serviceType?: 'ALL' | 'CABLE' | 'INTERNET';
  month?: string;
  collector?: 'ALL' | 'B' | 'N' | 'UNASSIGNED';
}) {
  const prisma = getPrisma();
  const svc = filters?.serviceType && filters.serviceType !== 'ALL' ? filters.serviceType : undefined;
  const monthFilter = filters?.month && /^\d{4}-\d{2}$/.test(filters.month) ? filters.month : undefined;

  const [historicalInvoices, historicalPayments, allUnpaidInvoices, entries] = await Promise.all([
    prisma.invoice.findMany({
      where: {
        isHistorical: true,
        ...(svc ? { historicalServiceType: svc } : {}),
        ...(monthFilter ? { accountingMonth: monthFilter } : {}),
        customer: { isDeleted: false },
      },
      include: {
        customer: {
          select: {
            id: true,
            customerCode: true,
            name: true,
            mobile: true,
            area: true,
            status: true,
            setTopBoxNo: true,
            internetPlanName: true,
          },
        },
        historicalBatch: { select: { batchCode: true, sourceType: true, fileName: true } },
      },
      orderBy: [{ accountingMonth: 'asc' }, { customer: { customerCode: 'asc' } }],
    }),
    prisma.payment.findMany({
      where: {
        isHistorical: true,
        status: { in: ['CONFIRMED', 'FLAGGED'] },
        ...(svc ? { historicalServiceType: svc } : {}),
        ...(monthFilter ? { accountingMonth: monthFilter } : {}),
        customer: { isDeleted: false },
      },
      include: {
        customer: { select: { id: true, customerCode: true, name: true, mobile: true, area: true } },
        collectedBy: { select: { fullName: true } },
      },
      orderBy: [{ accountingMonth: 'asc' }, { id: 'asc' }],
    }),
    prisma.invoice.findMany({
      where: {
        remainingDuePaise: { gt: 0 },
        status: { notIn: ['DEACTIVATED', 'CANCELLED'] },
        isDeactivatedInHistory: false,
        customer: { isDeleted: false },
      },
      include: {
        customer: {
          select: {
            id: true,
            customerCode: true,
            name: true,
            mobile: true,
            area: true,
            cableEnabled: true,
            internetEnabled: true,
          },
        },
      },
      orderBy: [{ accountingMonth: 'asc' }, { id: 'asc' }],
    }),
    prisma.historicalImportEntry.findMany({
      where: {
        ...(svc ? { serviceType: svc } : {}),
        ...(monthFilter ? { accountingMonth: monthFilter } : {}),
        OR: [{ isDeactivated: true }, { needsManualReview: true }],
      },
      include: {
        batch: { select: { batchCode: true, status: true, sourceType: true, fileName: true } },
        matchedCustomer: { select: { id: true, customerCode: true, name: true, mobile: true, area: true } },
      },
      orderBy: [{ batchId: 'desc' }, { rowNumber: 'asc' }, { accountingMonth: 'asc' }],
    }),
  ]);

  const filterByCollector = <T extends { collectorTag?: string | null }>(rows: T[]): T[] => {
    if (!filters?.collector || filters.collector === 'ALL') return rows;
    if (filters.collector === 'UNASSIGNED') return rows.filter((r) => !r.collectorTag);
    return rows.filter((r) => r.collectorTag === filters.collector);
  };

  const filteredInvoices = filterByCollector(historicalInvoices);
  const filteredPayments = filterByCollector(historicalPayments);

  // 1 & 2: Historical Cable & Internet Collections
  const cableCollections = filteredPayments
    .filter((p) => p.historicalServiceType === 'CABLE')
    .map((p) => ({
      paymentId: p.id,
      receiptNumber: p.receiptNumber,
      accountingMonth: p.accountingMonth,
      monthLabel: formatMonthLabel(p.accountingMonth),
      customerId: p.customer.id,
      customerCode: p.customer.customerCode,
      customerName: p.customer.name,
      mobile: p.customer.mobile,
      area: p.customer.area,
      amountPaise: p.amountPaise,
      method: p.method,
      collectorTag: p.collectorTag,
      collectorName: p.collectorName || p.collectedBy?.fullName || 'Owner / Unassigned',
      source: p.historicalSource,
    }));

  const internetCollections = filteredPayments
    .filter((p) => p.historicalServiceType === 'INTERNET')
    .map((p) => ({
      paymentId: p.id,
      receiptNumber: p.receiptNumber,
      accountingMonth: p.accountingMonth,
      monthLabel: formatMonthLabel(p.accountingMonth),
      customerId: p.customer.id,
      customerCode: p.customer.customerCode,
      customerName: p.customer.name,
      mobile: p.customer.mobile,
      area: p.customer.area,
      amountPaise: p.amountPaise,
      method: p.method,
      collectorTag: p.collectorTag,
      collectorName: p.collectorName || p.collectedBy?.fullName || 'Owner / Unassigned',
      source: p.historicalSource,
    }));

  // 3: Month-wise Paid / Unpaid / Deactivated Summary + Rows
  const monthMap = new Map<
    string,
    {
      accountingMonth: string;
      monthLabel: string;
      serviceType: string;
      paidCount: number;
      unpaidCount: number;
      deactivatedCount: number;
      totalBilledPaise: number;
      totalPaidPaise: number;
      totalUnpaidPaise: number;
    }
  >();

  for (const inv of filteredInvoices) {
    if (inv.status === 'CANCELLED') continue;
    const key = `${inv.accountingMonth}:${inv.historicalServiceType || inv.serviceScope}`;
    const existing = monthMap.get(key) || {
      accountingMonth: inv.accountingMonth,
      monthLabel: formatMonthLabel(inv.accountingMonth),
      serviceType: inv.historicalServiceType || inv.serviceScope,
      paidCount: 0,
      unpaidCount: 0,
      deactivatedCount: 0,
      totalBilledPaise: 0,
      totalPaidPaise: 0,
      totalUnpaidPaise: 0,
    };
    if (inv.isDeactivatedInHistory || inv.status === 'DEACTIVATED') {
      existing.deactivatedCount += 1;
    } else if (inv.remainingDuePaise === 0 && inv.paidAmountPaise > 0) {
      existing.paidCount += 1;
    } else if (inv.remainingDuePaise > 0) {
      existing.unpaidCount += 1;
    }
    existing.totalBilledPaise += inv.totalPayablePaise;
    existing.totalPaidPaise += inv.paidAmountPaise;
    existing.totalUnpaidPaise += inv.remainingDuePaise;
    monthMap.set(key, existing);
  }
  const monthWiseSummary = Array.from(monthMap.values()).sort((a, b) =>
    a.accountingMonth.localeCompare(b.accountingMonth)
  );

  // 4: Customer-wise Outstanding Balances (all unpaid bills combined, highlighting historical months)
  const custOutMap = new Map<
    number,
    {
      customerId: number;
      customerCode: string;
      customerName: string;
      mobile: string;
      area: string;
      services: string;
      pendingMonthsCount: number;
      oldestUnpaidMonth: string;
      historicalOutstandingPaise: number;
      totalOutstandingPaise: number;
      pendingMonthsList: string[];
    }
  >();
  for (const inv of allUnpaidInvoices) {
    const cur = custOutMap.get(inv.customerId) || {
      customerId: inv.customerId,
      customerCode: inv.customer.customerCode,
      customerName: inv.customer.name,
      mobile: inv.customer.mobile,
      area: inv.customer.area,
      services: [
        inv.customer.cableEnabled ? 'Cable' : null,
        inv.customer.internetEnabled ? 'Internet' : null,
      ]
        .filter(Boolean)
        .join(' + '),
      pendingMonthsCount: 0,
      oldestUnpaidMonth: inv.accountingMonth,
      historicalOutstandingPaise: 0,
      totalOutstandingPaise: 0,
      pendingMonthsList: [],
    };
    cur.pendingMonthsCount += 1;
    cur.totalOutstandingPaise += inv.remainingDuePaise;
    if (inv.isHistorical) cur.historicalOutstandingPaise += inv.remainingDuePaise;
    if (inv.accountingMonth < cur.oldestUnpaidMonth) cur.oldestUnpaidMonth = inv.accountingMonth;
    cur.pendingMonthsList.push(`${inv.accountingMonth} (₹${(inv.remainingDuePaise / 100).toFixed(0)})`);
    custOutMap.set(inv.customerId, cur);
  }
  const customerOutstanding = Array.from(custOutMap.values()).sort(
    (a, b) => b.totalOutstandingPaise - a.totalOutstandingPaise
  );

  // 5: Collector-wise Historical Collections
  const collectorMap = new Map<
    string,
    {
      collectorTag: string;
      collectorName: string;
      transactionsCount: number;
      cableAmountPaise: number;
      internetAmountPaise: number;
      totalAmountPaise: number;
    }
  >();
  for (const p of filteredPayments) {
    const tag = p.collectorTag || 'UNASSIGNED';
    const name = p.collectorName || (tag === 'B' ? 'Balaji' : tag === 'N' ? 'Nitheesh' : 'Unassigned / Direct');
    const row = collectorMap.get(tag) || {
      collectorTag: tag,
      collectorName: name,
      transactionsCount: 0,
      cableAmountPaise: 0,
      internetAmountPaise: 0,
      totalAmountPaise: 0,
    };
    row.transactionsCount += 1;
    if (p.historicalServiceType === 'CABLE') row.cableAmountPaise += p.amountPaise;
    else row.internetAmountPaise += p.amountPaise;
    row.totalAmountPaise += p.amountPaise;
    collectorMap.set(tag, row);
  }
  const collectorSummary = Array.from(collectorMap.values()).sort((a, b) => b.totalAmountPaise - a.totalAmountPaise);

  // 6: Deactivated Customers (DA)
  const deactivatedRecords = [
    ...filteredInvoices
      .filter((inv) => inv.isDeactivatedInHistory || inv.status === 'DEACTIVATED')
      .map((inv) => ({
        source: 'IMPORTED_INVOICE' as const,
        serviceType: inv.historicalServiceType || inv.serviceScope,
        accountingMonth: inv.accountingMonth,
        monthLabel: formatMonthLabel(inv.accountingMonth),
        customerId: inv.customer.id,
        customerCode: inv.customer.customerCode,
        customerName: inv.customer.name,
        mobile: inv.customer.mobile,
        area: inv.customer.area,
        collectorName: inv.collectorName || '—',
        batchCode: inv.historicalBatch?.batchCode || '—',
      })),
    ...entries
      .filter((e) => e.isDeactivated && !e.importedInvoiceId)
      .map((e) => ({
        source: 'PREVIEW_ENTRY' as const,
        serviceType: e.serviceType,
        accountingMonth: e.accountingMonth,
        monthLabel: formatMonthLabel(e.accountingMonth),
        customerId: e.matchedCustomer?.id || null,
        customerCode: e.matchedCustomer?.customerCode || 'UNMATCHED',
        customerName: e.matchedCustomer?.name || e.rawCustomerName,
        mobile: e.matchedCustomer?.mobile || e.rawPhone || '—',
        area: e.matchedCustomer?.area || e.sectionArea || '—',
        collectorName: e.collectorName || '—',
        batchCode: e.batch.batchCode,
      })),
  ];

  // 7: Records Requiring Manual Review
  const manualReviewRecords = entries
    .filter((e) => e.needsManualReview)
    .map((e) => ({
      entryId: e.id,
      batchId: e.batchId,
      batchCode: e.batch.batchCode,
      batchStatus: e.batch.status,
      serviceType: e.serviceType,
      accountingMonth: e.accountingMonth,
      monthLabel: formatMonthLabel(e.accountingMonth),
      rawCustomerName: e.rawCustomerName,
      rawBoxNo: e.rawBoxNo,
      rawPhone: e.rawPhone,
      rawAmountCol: e.rawAmountCol,
      rawMonthValue: e.rawMonthValue,
      collectorName: e.collectorName,
      matchStatus: e.matchStatus,
      matchedCustomerCode: e.matchedCustomer?.customerCode || null,
      matchedCustomerName: e.matchedCustomer?.name || null,
      amountSource: e.amountSource,
      reviewReason: e.reviewReason || 'Requires manual review',
      importOutcome: e.importOutcome,
    }));

  return {
    totals: {
      cableCollectionsPaise: cableCollections.reduce((s, r) => s + r.amountPaise, 0),
      internetCollectionsPaise: internetCollections.reduce((s, r) => s + r.amountPaise, 0),
      totalHistoricalCollectedPaise: filteredPayments.reduce((s, p) => s + p.amountPaise, 0),
      historicalUnpaidPaise: filteredInvoices.reduce((s, i) => s + i.remainingDuePaise, 0),
      totalCumulativeOutstandingPaise: customerOutstanding.reduce((s, c) => s + c.totalOutstandingPaise, 0),
      deactivatedCount: deactivatedRecords.length,
      manualReviewCount: manualReviewRecords.length,
    },
    cableCollections,
    internetCollections,
    monthWiseSummary,
    monthWiseBillRows: filteredInvoices.map((inv) => ({
      invoiceId: inv.id,
      invoiceNumber: inv.invoiceNumber,
      serviceType: inv.historicalServiceType || inv.serviceScope,
      accountingMonth: inv.accountingMonth,
      monthLabel: formatMonthLabel(inv.accountingMonth),
      customerId: inv.customer.id,
      customerCode: inv.customer.customerCode,
      customerName: inv.customer.name,
      mobile: inv.customer.mobile,
      area: inv.customer.area,
      originalBillPaise: inv.totalPayablePaise,
      paidAmountPaise: inv.paidAmountPaise,
      remainingDuePaise: inv.remainingDuePaise,
      status: inv.status,
      collectorTag: inv.collectorTag,
      collectorName: inv.collectorName,
      amountSource: inv.amountSource,
      isDeactivatedInHistory: inv.isDeactivatedInHistory,
    })),
    customerOutstanding,
    collectorSummary,
    deactivatedRecords,
    manualReviewRecords,
  };
}
