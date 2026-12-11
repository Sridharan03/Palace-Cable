import crypto from 'crypto';
import fs from 'fs';
import { google, type sheets_v4 } from 'googleapis';
import { getPrisma } from '../db.ts';
import { createNotification, writeAuditLog } from '../audit.ts';
import { addISTCalendarDays, formatDateDDMMYYYY, formatDateTimeIST, getISTParts } from '../../shared/date.ts';
import { computeInvoiceStatus, ensureMonthlyInvoiceForCustomer } from './ledgerService.ts';
import { createDatabaseBackup } from './backupService.ts';

export const GOOGLE_SHEET_TABS = [
  'Customer Master',
  'Monthly Billing History',
  'Payment History',
  'Daily Collections',
  'Monthly Summary',
  'Monthly Closings',
  'Pending Customers',
  'Payment Reversals',
  'Adjustments & Credits',
  'Service Plans',
  'Business & Staff',
  'Audit Trail',
  'Backup Log',
] as const;

export type GoogleSheetTabName = (typeof GOOGLE_SHEET_TABS)[number];

export type SheetCellValue = string | number | boolean;

export interface SheetsGateway {
  getSpreadsheetMeta(): Promise<{ title: string; sheetTitles: string[] }>;
  addSheets(titles: string[]): Promise<void>;
  getValues(range: string): Promise<string[][]>;
  updateValues(range: string, values: SheetCellValue[][]): Promise<void>;
  batchUpdateValues(data: Array<{ range: string; values: SheetCellValue[][] }>): Promise<void>;
  appendValues(range: string, values: SheetCellValue[][]): Promise<void>;
}

let testGatewayOverride: SheetsGateway | null = null;

/**
 * Internal server-side test hook (never exposed over HTTP) so automated test suites
 * can exercise retry/failure recovery/idempotency deterministically.
 */
export function setGoogleSheetsTestGateway(gateway: SheetsGateway | null): void {
  testGatewayOverride = gateway;
}

function normalizePrivateKey(raw?: string): string {
  if (!raw) return '';
  let key = raw.trim();
  if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
    key = key.slice(1, -1);
  }
  return key.replace(/\\n/g, '\n').trim();
}

export function extractGoogleSpreadsheetId(raw?: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (urlMatch && urlMatch[1]) {
    return urlMatch[1].trim();
  }
  const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9-_]+)/);
  if (idParamMatch && idParamMatch[1]) {
    return idParamMatch[1].trim();
  }
  return trimmed.replace(/^["']|["']$/g, '').trim();
}

function getEnvCredentials() {
  const spreadsheetId = extractGoogleSpreadsheetId(process.env.GOOGLE_SHEETS_SPREADSHEET_ID);
  let clientEmail = (process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL || '').trim();
  let privateKey = normalizePrivateKey(process.env.GOOGLE_PRIVATE_KEY);
  let authMethod: 'ENV_VARS' | 'CREDENTIALS_FILE' | 'NONE' =
    clientEmail && privateKey ? 'ENV_VARS' : 'NONE';

  if ((!clientEmail || !privateKey) && process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS.trim();
    if (credPath && fs.existsSync(credPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(credPath, 'utf8')) as {
          client_email?: string;
          private_key?: string;
        };
        if (parsed.client_email && parsed.private_key) {
          clientEmail = parsed.client_email.trim();
          privateKey = normalizePrivateKey(parsed.private_key);
          authMethod = 'CREDENTIALS_FILE';
        }
      } catch {
        // Ignore malformed credentials file; handled in status/error check
      }
    }
  }

  return { spreadsheetId, clientEmail, privateKey, authMethod };
}

export function getGoogleSheetsConfigStatus() {
  const { spreadsheetId, clientEmail, privateKey, authMethod } = getEnvCredentials();
  const hasSpreadsheetId = spreadsheetId.length > 0;
  const hasServiceAccountEmail = clientEmail.length > 0 && clientEmail.includes('@');
  const hasPrivateKey =
    privateKey.length > 50 && privateKey.includes('BEGIN') && privateKey.includes('PRIVATE KEY');

  const maskedSpreadsheetId = hasSpreadsheetId
    ? spreadsheetId.length > 10
      ? `${spreadsheetId.slice(0, 6)}...${spreadsheetId.slice(-4)}`
      : '***'
    : null;

  return {
    configured: Boolean(testGatewayOverride || (hasSpreadsheetId && hasServiceAccountEmail && hasPrivateKey)),
    hasServiceCredentials: Boolean(testGatewayOverride || (hasServiceAccountEmail && hasPrivateKey)),
    authMethod,
    serviceAccountEmail: hasServiceAccountEmail ? clientEmail : null,
    usingEnvCredentials: hasSpreadsheetId && hasServiceAccountEmail && hasPrivateKey,
    hasSpreadsheetId,
    hasServiceAccountEmail,
    hasPrivateKey,
    maskedSpreadsheetId,
    spreadsheetUrl: hasSpreadsheetId ? `https://docs.google.com/spreadsheets/d/${spreadsheetId}` : null,
  };
}

export interface HistoricalSheetReadResult {
  spreadsheetId: string;
  spreadsheetTitle: string;
  sheetTitles: string[];
  selectedTab: string;
  values: string[][];
  readOnly: true;
}

function parseCsvTextToGrid(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;
  const text = csvText.replace(/^\uFEFF/, '');

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) rows.push(row);
  return rows;
}

async function fetchPublicGoogleSheetReadOnly(
  cleanId: string,
  sheetTabName?: string
): Promise<HistoricalSheetReadResult> {
  const url = sheetTabName
    ? `https://docs.google.com/spreadsheets/d/${encodeURIComponent(cleanId)}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(sheetTabName)}`
    : `https://docs.google.com/spreadsheets/d/${encodeURIComponent(cleanId)}/export?format=csv`;

  const resp = await fetch(url, {
    method: 'GET',
    redirect: 'follow',
    headers: { Accept: 'text/csv,text/plain;q=0.9,*/*;q=0.8' },
    signal: AbortSignal.timeout(15000),
  });

  const finalUrl = resp.url || '';
  const contentType = (resp.headers.get('content-type') || '').toLowerCase();
  const bodyText = await resp.text();

  const redirectedToLogin =
    finalUrl.includes('accounts.google.com') ||
    contentType.includes('text/html') ||
    /<!doctype html|<html/i.test(bodyText.slice(0, 300));

  if (!resp.ok || redirectedToLogin) {
    throw new Error(
      `Google Sheet (${cleanId}) is private or requires service account credentials. Either share the sheet as "Anyone with the link → Viewer" for read-only import, set GOOGLE_SERVICE_ACCOUNT_EMAIL & GOOGLE_PRIVATE_KEY (or GOOGLE_APPLICATION_CREDENTIALS) in .env, or upload the exported .xlsx / .csv file directly.`
    );
  }

  const values = parseCsvTextToGrid(bodyText);
  if (values.length === 0) {
    throw new Error(`Google Sheet (${cleanId}) returned empty CSV data.`);
  }

  return {
    spreadsheetId: cleanId,
    spreadsheetTitle: `Google Sheet (${cleanId.slice(0, 8)}…)`,
    sheetTitles: [sheetTabName || 'Sheet1'],
    selectedTab: sheetTabName || 'Sheet1',
    values,
    readOnly: true,
  };
}

export async function readHistoricalGoogleSheet(params: {
  spreadsheetId: string;
  sheetTabName?: string;
}): Promise<HistoricalSheetReadResult> {
  const cleanId = extractGoogleSpreadsheetId(params.spreadsheetId);
  if (!cleanId) {
    throw new Error('Google Spreadsheet ID is required.');
  }

  if (testGatewayOverride) {
    const meta = await testGatewayOverride.getSpreadsheetMeta();
    const selectedTab =
      params.sheetTabName && meta.sheetTitles.includes(params.sheetTabName)
        ? params.sheetTabName
        : meta.sheetTitles[0] || 'Sheet1';
    const quoted = `'${selectedTab.replace(/'/g, "''")}'!A1:Z2000`;
    const values = await testGatewayOverride.getValues(quoted);
    return {
      spreadsheetId: cleanId,
      spreadsheetTitle: meta.title,
      sheetTitles: meta.sheetTitles,
      selectedTab,
      values,
      readOnly: true,
    };
  }

  const { clientEmail, privateKey } = getEnvCredentials();
  const hasEmail = clientEmail.length > 0 && clientEmail.includes('@');
  const hasKey = privateKey.length > 50 && privateKey.includes('BEGIN') && privateKey.includes('PRIVATE KEY');

  if (!hasEmail || !hasKey) {
    return fetchPublicGoogleSheetReadOnly(cleanId, params.sheetTabName);
  }

  const auth = new google.auth.JWT({
    email: clientEmail,
    key: privateKey,
    scopes: ['https://www.googleapis.com/auth/spreadsheets.readonly'],
  });
  const sheets: sheets_v4.Sheets = google.sheets({ version: 'v4', auth });

  try {
    const metaResp = await sheets.spreadsheets.get({
      spreadsheetId: cleanId,
      fields: 'properties.title,sheets.properties.title',
    });
    const spreadsheetTitle = metaResp.data.properties?.title || 'Historical Spreadsheet';
    const sheetTitles = (metaResp.data.sheets || [])
      .map((s) => s.properties?.title || '')
      .filter(Boolean);

    if (sheetTitles.length === 0) {
      throw new Error(`Google Spreadsheet "${spreadsheetTitle}" contains no readable worksheet tabs.`);
    }

    const selectedTab =
      params.sheetTabName && sheetTitles.includes(params.sheetTabName)
        ? params.sheetTabName
        : sheetTitles[0];

    const range = `'${selectedTab.replace(/'/g, "''")}'!A1:AZ5000`;
    const valResp = await sheets.spreadsheets.values.get({
      spreadsheetId: cleanId,
      range,
      valueRenderOption: 'FORMATTED_VALUE',
    });

    const values = (valResp.data.values || []).map((row) =>
      row.map((cell) => String(cell ?? '').trim())
    );

    return {
      spreadsheetId: cleanId,
      spreadsheetTitle,
      sheetTitles,
      selectedTab,
      values,
      readOnly: true,
    };
  } catch (err: unknown) {
    const status =
      (err as { code?: number; status?: number; response?: { status?: number } })?.code ||
      (err as { status?: number; response?: { status?: number } })?.status ||
      (err as { response?: { status?: number } })?.response?.status;
    const rawMsg = err instanceof Error ? err.message : String(err || '');

    if (status === 403 || /permission|caller does not have permission|forbidden/i.test(rawMsg)) {
      throw new Error(
        `Permission denied reading Google Sheet (${cleanId}). Share the spreadsheet as "Viewer" with service account ${clientEmail}.`
      );
    }
    if (status === 404 || /not found|requested entity was not found/i.test(rawMsg)) {
      throw new Error(
        `Google Spreadsheet "${cleanId}" was not found. Verify the Spreadsheet ID and sharing settings.`
      );
    }
    throw new Error(`Failed to read Google Sheet (${cleanId}): ${sanitizeErrorMessage(err)}`);
  }
}

function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Unknown Google Sheets error');
  return raw
    .replace(/-----BEGIN[^-]+-----[\s\S]*?-----END[^-]+-----/g, '[REDACTED_KEY]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.iam\.gserviceaccount\.com/g, '[REDACTED_SERVICE_ACCOUNT]')
    .slice(0, 500);
}

function quoteTab(tab: GoogleSheetTabName): string {
  return `'${tab.replace(/'/g, "''")}'`;
}

async function createLiveGateway(): Promise<SheetsGateway> {
  if (testGatewayOverride) {
    return testGatewayOverride;
  }

  const { spreadsheetId, clientEmail, privateKey } = getEnvCredentials();
  if (!spreadsheetId || !clientEmail || !privateKey) {
    throw new Error(
      'Google Sheets credentials are not configured. Set GOOGLE_SHEETS_SPREADSHEET_ID, GOOGLE_SERVICE_ACCOUNT_EMAIL, and GOOGLE_PRIVATE_KEY on the server.'
    );
  }

  const auth = new google.auth.JWT({
    email: clientEmail,
    key: privateKey,
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });

  const sheets: sheets_v4.Sheets = google.sheets({ version: 'v4', auth });

  return {
    async getSpreadsheetMeta() {
      const resp = await sheets.spreadsheets.get({
        spreadsheetId,
        fields: 'properties.title,sheets.properties.title',
      });
      const title = resp.data.properties?.title || 'CableNet Backup';
      const sheetTitles = (resp.data.sheets || [])
        .map((s) => s.properties?.title || '')
        .filter(Boolean);
      return { title, sheetTitles };
    },

    async addSheets(titles: string[]) {
      if (titles.length === 0) return;
      await sheets.spreadsheets.batchUpdate({
        spreadsheetId,
        requestBody: {
          requests: titles.map((title) => ({
            addSheet: { properties: { title } },
          })),
        },
      });
    },

    async getValues(range: string) {
      const resp = await sheets.spreadsheets.values.get({
        spreadsheetId,
        range,
      });
      if (!resp || !resp.data) {
        throw new Error(`Incomplete Google Sheets API response while reading ${range}`);
      }
      const values = resp.data.values || [];
      return values.map((row) => row.map((cell) => String(cell ?? '')));
    },

    async updateValues(range: string, values: SheetCellValue[][]) {
      await sheets.spreadsheets.values.update({
        spreadsheetId,
        range,
        valueInputOption: 'USER_ENTERED',
        requestBody: { values },
      });
    },

    async batchUpdateValues(data: Array<{ range: string; values: SheetCellValue[][] }>) {
      if (data.length === 0) return;
      // Chunk into batches of 200 ranges to respect Google Sheets request limits
      for (let i = 0; i < data.length; i += 200) {
        const chunk = data.slice(i, i + 200);
        await sheets.spreadsheets.values.batchUpdate({
          spreadsheetId,
          requestBody: {
            valueInputOption: 'USER_ENTERED',
            data: chunk,
          },
        });
      }
    },

    async appendValues(range: string, values: SheetCellValue[][]) {
      if (values.length === 0) return;
      for (let i = 0; i < values.length; i += 500) {
        const chunk = values.slice(i, i + 500);
        await sheets.spreadsheets.values.append({
          spreadsheetId,
          range,
          valueInputOption: 'USER_ENTERED',
          insertDataOption: 'INSERT_ROWS',
          requestBody: { values: chunk },
        });
      }
    },
  };
}

const HEADERS: Record<GoogleSheetTabName, string[]> = {
  'Customer Master': [
    'Customer ID',
    'Customer Code',
    'Name',
    'Mobile',
    'Address',
    'Area',
    'Cable Connected',
    'Cable Monthly Charge (INR)',
    'Internet Connected',
    'Internet Monthly Charge (INR)',
    'Total Monthly Charge (INR)',
    'Opening Balance (INR)',
    'Customer Status',
    'Registration Date (IST)',
    'Last Payment Date (IST)',
    'Next Payment Due Date (IST)',
    'Last Synced (IST)',
    'Set-Top Box No',
    'Cable Connection No',
    'Internet Username',
    'Internet Plan',
    'Assigned Worker',
    'Remarks',
  ],
  'Monthly Billing History': [
    'Invoice ID',
    'Invoice Number',
    'Customer ID',
    'Customer Code',
    'Customer Name',
    'Accounting Month',
    'Billing Date (IST)',
    'Due Date (IST)',
    'Monthly Charge (INR)',
    'Amount Paid (INR)',
    'Credit Applied (INR)',
    'Outstanding Balance (INR)',
    'Payment Status',
    'Payment Allocations',
    'Last Synced (IST)',
  ],
  'Payment History': [
    'Payment ID',
    'Transaction ID',
    'Receipt Number',
    'Customer ID',
    'Customer Code',
    'Customer Name',
    'Payment Date (IST)',
    'Billing Month',
    'Amount Paid (INR)',
    'Payment Method',
    'UPI Reference',
    'Payment Status',
    'Entered By',
    'Created Date (IST)',
    'Cancellation / Reversal Status',
    'Cancellation / Reversal Reason',
    'Mobile Number',
    'Service Type',
    'Remaining Balance (INR)',
    'Entered By Role',
    'Remarks',
  ],
  'Monthly Summary': [
    'Accounting Month (YYYY-MM)',
    'Year',
    'Month',
    'Total Customers',
    'Active Customers',
    'Total Collections (INR)',
    'Cable Collections (INR)',
    'Internet Collections (INR)',
    'Pending Amounts (INR)',
    'Paid Customer Count',
    'Unpaid Customer Count',
    'Closing Status',
    'Last Synced (IST)',
  ],
  'Pending Customers': [
    'Customer ID',
    'Customer Code',
    'Customer Name',
    'Mobile Number',
    'Area',
    'Monthly Charge (INR)',
    'Outstanding Balance (INR)',
    'Pending Months',
    'Oldest Unpaid Month',
    'Last Payment Date (IST)',
    'Next Payment Due Date (IST)',
    'Payment Status',
    'Last Synced (IST)',
  ],
  'Payment Reversals': [
    'Reversal / Cancel Key',
    'Type',
    'Original Payment ID',
    'Original Transaction ID',
    'Receipt Number',
    'Customer ID',
    'Customer Name',
    'Amount (INR)',
    'Method',
    'Status',
    'Reason Category',
    'Reason',
    'Initiated By',
    'Reviewed By',
    'Event Date (IST)',
  ],
  'Daily Collections': [
    'Session Key',
    'Collection Date (IST)',
    'Worker ID',
    'Worker Name',
    'Cash Total (INR)',
    'UPI Total (INR)',
    'Total Collected (INR)',
    'Transaction Count',
    'Session Status',
    'Submitted At (IST)',
    'Verified By',
    'Verified At (IST)',
    'Notes',
  ],
  'Monthly Closings': [
    'Accounting Month',
    'Closing Status',
    'Total Customers',
    'Active Customers',
    'Cable Connections',
    'Internet Connections',
    'Opening Outstanding (INR)',
    'Monthly Billing (INR)',
    'Adjustments (INR)',
    'Cash Collected (INR)',
    'UPI Collected (INR)',
    'Total Collections (INR)',
    'Credits Applied (INR)',
    'Closing Outstanding (INR)',
    'Approved By',
    'Finalized At (IST)',
  ],
  'Adjustments & Credits': [
    'Record Key',
    'Category',
    'Customer ID',
    'Customer Code',
    'Customer Name',
    'Accounting Month',
    'Type / Status',
    'Amount (INR)',
    'Remaining Credit (INR)',
    'Reason / Notes',
    'Created By',
    'Event Date (IST)',
  ],
  'Service Plans': [
    'Plan ID',
    'Service Type',
    'Plan Name',
    'Speed',
    'Monthly Price (INR)',
    'Active',
    'Description',
    'Updated At (IST)',
  ],
  'Business & Staff': [
    'Record Key',
    'Section',
    'Name / Setting',
    'Identifier / Value',
    'Role / Scope',
    'Contact / Details',
    'Status',
    'Last Updated / Login (IST)',
  ],
  'Audit Trail': [
    'Event ID',
    'Timestamp (IST)',
    'User Role',
    'Actor',
    'Action Type',
    'Entity Type',
    'Entity ID',
    'Reason',
  ],
  'Backup Log': [
    'Log ID',
    'Timestamp (IST)',
    'Trigger Event',
    'Target Scope',
    'Rows Synced',
    'Status',
    'Triggered By',
    'Notes',
  ],
};

function paiseToInrNumber(paise: number): number {
  return Number((paise / 100).toFixed(2));
}

function rowsEqual(existing: string[] | undefined, next: SheetCellValue[]): boolean {
  if (!existing) return false;
  for (let i = 0; i < next.length; i++) {
    const a = String(existing[i] ?? '').trim();
    const b = String(next[i] ?? '').trim();
    if (a !== b) return false;
  }
  return true;
}

export async function ensureRequiredTabsExist(gw?: SheetsGateway): Promise<{
  spreadsheetTitle: string;
  createdTabs: string[];
  existingTabs: string[];
}> {
  const gateway = gw || (await createLiveGateway());
  const meta = await gateway.getSpreadsheetMeta();
  if (!meta || !Array.isArray(meta.sheetTitles)) {
    throw new Error('Google Sheets metadata returned an incomplete response.');
  }

  const existingSet = new Set(meta.sheetTitles);
  const missingTabs = GOOGLE_SHEET_TABS.filter((t) => !existingSet.has(t));
  if (missingTabs.length > 0) {
    await gateway.addSheets(missingTabs);
  }

  // Ensure row 1 header exists (and extends if new trailing columns were added) without overwriting data
  for (const tab of GOOGLE_SHEET_TABS) {
    const existingHeader = await gateway.getValues(`${quoteTab(tab)}!A1:Z1`);
    const firstRow = existingHeader[0] || [];
    if (
      firstRow.length < HEADERS[tab].length ||
      firstRow.every((cell) => cell.trim() === '')
    ) {
      await gateway.updateValues(`${quoteTab(tab)}!A1`, [HEADERS[tab]]);
    }
  }

  return {
    spreadsheetTitle: meta.title,
    createdTabs: missingTabs,
    existingTabs: meta.sheetTitles,
  };
}

async function syncCustomerMasterRows(gw: SheetsGateway, customerIds?: number[]): Promise<number> {
  const prisma = getPrisma();
  const existingRows = await gw.getValues(`${quoteTab('Customer Master')}!A1:W`);
  const rowMap = new Map<string, { rowNum: number; values: string[] }>();
  for (let i = 1; i < existingRows.length; i++) {
    const idKey = String(existingRows[i][0] || '').trim();
    if (idKey) {
      rowMap.set(idKey, { rowNum: i + 1, values: existingRows[i] });
    }
  }

  const customers = await prisma.customer.findMany({
    where: {
      isDeleted: false,
      ...(customerIds && customerIds.length > 0 ? { id: { in: customerIds } } : {}),
    },
    include: {
      assignedWorker: { select: { fullName: true } },
    },
    orderBy: { id: 'asc' },
  });

  const syncedAt = formatDateTimeIST(new Date());
  const updates: Array<{ range: string; values: SheetCellValue[][] }> = [];
  const appends: SheetCellValue[][] = [];

  for (const c of customers) {
    const existing = rowMap.get(String(c.id));
    let cablePaise = c.cableChargePaise;
    let internetPaise = c.internetChargePaise;
    if (existing) {
      const prevCableInr = Number(existing.values[7] || 0);
      const prevNetInr = Number(existing.values[9] || 0);
      if (c.cableEnabled && cablePaise === 0 && Number.isFinite(prevCableInr) && prevCableInr > 0) {
        cablePaise = Math.round(prevCableInr * 100);
      }
      if (c.internetEnabled && internetPaise === 0 && Number.isFinite(prevNetInr) && prevNetInr > 0) {
        internetPaise = Math.round(prevNetInr * 100);
      }
    }

    const totalMonthlyPaise =
      (c.cableEnabled ? cablePaise : 0) + (c.internetEnabled ? internetPaise : 0);

    const row: SheetCellValue[] = [
      String(c.id),
      c.customerCode,
      c.name,
      c.mobile,
      c.address,
      c.area,
      c.cableEnabled ? 'YES' : 'NO',
      paiseToInrNumber(cablePaise),
      c.internetEnabled ? 'YES' : 'NO',
      paiseToInrNumber(internetPaise),
      paiseToInrNumber(totalMonthlyPaise),
      paiseToInrNumber(c.openingBalancePaise),
      c.status,
      formatDateDDMMYYYY(c.registrationDate),
      c.lastPaymentDate ? formatDateDDMMYYYY(c.lastPaymentDate) : '—',
      c.nextPaymentDueDate ? formatDateDDMMYYYY(c.nextPaymentDueDate) : '—',
      syncedAt,
      c.setTopBoxNo || '',
      c.cableConnectionNo || '',
      c.internetUsername || '',
      c.internetPlanName || '',
      c.assignedWorker?.fullName || '',
      c.remarks || '',
    ];

    if (existing) {
      // Compare excluding column Q (timestamp index 16)
      const existingComparable = [...existing.values.slice(0, 16), ...existing.values.slice(17, 23)];
      const nextComparable = [...row.slice(0, 16), ...row.slice(17, 23)];
      if (!rowsEqual(existingComparable, nextComparable)) {
        updates.push({
          range: `${quoteTab('Customer Master')}!A${existing.rowNum}:W${existing.rowNum}`,
          values: [row],
        });
      }
    } else {
      appends.push(row);
    }
  }

  await gw.batchUpdateValues(updates);
  await gw.appendValues(`${quoteTab('Customer Master')}!A:W`, appends);

  return updates.length + appends.length;
}

async function syncMonthlyBillingHistoryRows(
  gw: SheetsGateway,
  customerIds?: number[]
): Promise<number> {
  const prisma = getPrisma();
  const existingRows = await gw.getValues(`${quoteTab('Monthly Billing History')}!A1:O`);
  const rowMap = new Map<string, { rowNum: number; values: string[] }>();
  for (let i = 1; i < existingRows.length; i++) {
    const idKey = String(existingRows[i][0] || '').trim();
    if (idKey) {
      rowMap.set(idKey, { rowNum: i + 1, values: existingRows[i] });
    }
  }

  const invoices = await prisma.invoice.findMany({
    where: {
      customer: { isDeleted: false },
      ...(customerIds && customerIds.length > 0 ? { customerId: { in: customerIds } } : {}),
    },
    include: {
      customer: { select: { id: true, customerCode: true, name: true } },
      allocations: {
        include: {
          payment: {
            select: { receiptNumber: true, paymentDate: true, status: true },
          },
        },
        orderBy: { createdAt: 'asc' },
      },
    },
    orderBy: [{ accountingMonth: 'asc' }, { customerId: 'asc' }],
  });

  const syncedAt = formatDateTimeIST(new Date());
  const updates: Array<{ range: string; values: SheetCellValue[][] }> = [];
  const appends: SheetCellValue[][] = [];

  for (const inv of invoices) {
    const allocText =
      inv.allocations.length > 0
        ? inv.allocations
            .map(
              (a) =>
                `${a.payment.receiptNumber}: ₹${paiseToInrNumber(a.allocatedAmountPaise)} (${formatDateDDMMYYYY(a.payment.paymentDate)})`
            )
            .join('; ')
        : '—';

    const status = computeInvoiceStatus(
      inv.remainingDuePaise,
      inv.paidAmountPaise,
      inv.creditAppliedPaise,
      inv.dueDate
    );

    const row: SheetCellValue[] = [
      String(inv.id),
      inv.invoiceNumber,
      String(inv.customerId),
      inv.customer.customerCode,
      inv.customer.name,
      inv.accountingMonth,
      formatDateDDMMYYYY(inv.billingDate),
      formatDateDDMMYYYY(inv.dueDate),
      paiseToInrNumber(inv.totalPayablePaise),
      paiseToInrNumber(inv.paidAmountPaise),
      paiseToInrNumber(inv.creditAppliedPaise),
      paiseToInrNumber(inv.remainingDuePaise),
      status,
      allocText,
      syncedAt,
    ];

    const existing = rowMap.get(String(inv.id));
    if (existing) {
      if (!rowsEqual(existing.values.slice(0, 14), row.slice(0, 14))) {
        updates.push({
          range: `${quoteTab('Monthly Billing History')}!A${existing.rowNum}:O${existing.rowNum}`,
          values: [row],
        });
      }
    } else {
      appends.push(row);
    }
  }

  await gw.batchUpdateValues(updates);
  await gw.appendValues(`${quoteTab('Monthly Billing History')}!A:O`, appends);

  return updates.length + appends.length;
}

async function syncPaymentHistoryRows(gw: SheetsGateway, paymentIds?: number[]): Promise<number> {
  const prisma = getPrisma();
  const currMonth = getISTParts().yearMonth;
  const existingRows = await gw.getValues(`${quoteTab('Payment History')}!A1:U`);
  const rowByPaymentId = new Map<string, { rowNum: number; values: string[] }>();
  const rowByTxnId = new Map<string, { rowNum: number; values: string[] }>();
  const rowByReceipt = new Map<string, { rowNum: number; values: string[] }>();
  for (let i = 1; i < existingRows.length; i++) {
    const idKey = String(existingRows[i][0] || '').trim();
    const txnKey = String(existingRows[i][1] || '').trim();
    const rcpKey = String(existingRows[i][2] || '').trim();
    const entry = { rowNum: i + 1, values: existingRows[i] };
    if (idKey) rowByPaymentId.set(idKey, entry);
    if (txnKey) rowByTxnId.set(txnKey, entry);
    if (rcpKey) rowByReceipt.set(rcpKey, entry);
  }

  const payments = await prisma.payment.findMany({
    where: paymentIds && paymentIds.length > 0 ? { id: { in: paymentIds } } : undefined,
    include: {
      customer: {
        select: {
          id: true,
          customerCode: true,
          name: true,
          mobile: true,
          cableEnabled: true,
          internetEnabled: true,
        },
      },
      collectedBy: {
        select: {
          fullName: true,
          role: { select: { name: true } },
        },
      },
      reversals: { orderBy: { createdAt: 'desc' }, take: 1 },
    },
    orderBy: { id: 'asc' },
  });

  const targetCustomerIds = Array.from(new Set(payments.map((p) => p.customerId)));
  const unpaidInvoices =
    targetCustomerIds.length > 0
      ? await prisma.invoice.findMany({
          where: {
            customerId: { in: targetCustomerIds },
            accountingMonth: { lte: currMonth },
            remainingDuePaise: { gt: 0 },
            status: { notIn: ['DEACTIVATED', 'CANCELLED'] },
            isDeactivatedInHistory: false,
          },
          select: { customerId: true, remainingDuePaise: true },
        })
      : [];

  const remainingByCustomer = new Map<number, number>();
  for (const inv of unpaidInvoices) {
    remainingByCustomer.set(
      inv.customerId,
      (remainingByCustomer.get(inv.customerId) || 0) + inv.remainingDuePaise
    );
  }

  const updates: Array<{ range: string; values: SheetCellValue[][] }> = [];
  const appends: SheetCellValue[][] = [];

  for (const p of payments) {
    const latestRev = p.reversals[0];
    const reasonText = p.reversalReason || p.cancelReason || latestRev?.reason || p.flagReason || '';
    const custRemainingPaise = remainingByCustomer.get(p.customerId) || 0;
    const serviceTypeLabel =
      p.customer.cableEnabled && p.customer.internetEnabled
        ? 'Cable + Internet'
        : p.customer.internetEnabled
        ? 'Internet'
        : 'Cable';
    const paymentStatusLabel =
      p.status === 'CONFIRMED' || p.status === 'FLAGGED'
        ? custRemainingPaise > 0
          ? 'PARTIAL'
          : 'PAID'
        : p.status;
    const enteredByRole = p.collectedBy?.role?.name || 'STAFF';

    const row: SheetCellValue[] = [
      String(p.id),
      p.transactionId,
      p.receiptNumber,
      String(p.customerId),
      p.customer.customerCode,
      p.customer.name,
      formatDateTimeIST(p.paymentDate),
      p.accountingMonth,
      paiseToInrNumber(p.amountPaise),
      p.method,
      p.upiReference || '',
      paymentStatusLabel,
      p.collectedBy?.fullName || '',
      formatDateTimeIST(p.createdAt),
      p.reversalStatus || 'NONE',
      reasonText,
      p.customer.mobile || '',
      serviceTypeLabel,
      paiseToInrNumber(custRemainingPaise),
      enteredByRole,
      p.remarks || '',
    ];

    const existing =
      rowByPaymentId.get(String(p.id)) ||
      rowByTxnId.get(p.transactionId) ||
      rowByReceipt.get(p.receiptNumber);
    if (existing) {
      if (!rowsEqual(existing.values, row)) {
        updates.push({
          range: `${quoteTab('Payment History')}!A${existing.rowNum}:U${existing.rowNum}`,
          values: [row],
        });
      }
    } else {
      appends.push(row);
    }
  }

  await gw.batchUpdateValues(updates);
  await gw.appendValues(`${quoteTab('Payment History')}!A:U`, appends);

  return updates.length + appends.length;
}

async function syncMonthlySummaryRows(gw: SheetsGateway, targetMonths?: string[]): Promise<number> {
  const prisma = getPrisma();
  const existingRows = await gw.getValues(`${quoteTab('Monthly Summary')}!A1:M`);
  const rowMap = new Map<string, { rowNum: number; values: string[] }>();
  for (let i = 1; i < existingRows.length; i++) {
    const monthKey = String(existingRows[i][0] || '').trim();
    if (monthKey) {
      rowMap.set(monthKey, { rowNum: i + 1, values: existingRows[i] });
    }
  }

  let months: string[] = [];
  if (targetMonths && targetMonths.length > 0) {
    months = Array.from(new Set(targetMonths)).sort();
  } else {
    const [invM, payM, clsM, perM] = await Promise.all([
      prisma.invoice.findMany({ distinct: ['accountingMonth'], select: { accountingMonth: true } }),
      prisma.payment.findMany({ distinct: ['accountingMonth'], select: { accountingMonth: true } }),
      prisma.monthlyClosing.findMany({ select: { accountingMonth: true } }),
      prisma.billingPeriod.findMany({ select: { billingPeriod: true } }),
    ]);
    const set = new Set<string>([
      getISTParts().yearMonth,
      ...invM.map((r) => r.accountingMonth),
      ...payM.map((r) => r.accountingMonth),
      ...clsM.map((r) => r.accountingMonth),
      ...perM.map((r) => r.billingPeriod),
    ]);
    months = Array.from(set).sort();
  }

  const allCustomers = await prisma.customer.findMany({
    where: { isDeleted: false },
    select: { id: true, status: true, cableEnabled: true, cableChargePaise: true, internetEnabled: true, internetChargePaise: true },
  });
  const custMap = new Map(allCustomers.map((c) => [c.id, c]));

  const syncedAt = formatDateTimeIST(new Date());
  const updates: Array<{ range: string; values: SheetCellValue[][] }> = [];
  const appends: SheetCellValue[][] = [];

  for (const month of months) {
    if (!/^\d{4}-\d{2}$/.test(month)) continue;
    const [yearStr, monthNumStr] = month.split('-');
    const monthName = new Intl.DateTimeFormat('en-IN', { month: 'long', timeZone: 'Asia/Kolkata' }).format(
      new Date(`${month}-15T12:00:00+05:30`)
    );

    const [closing, period, invoices, cumulativeUnpaidInvoices, payments] = await Promise.all([
      prisma.monthlyClosing.findUnique({ where: { accountingMonth: month } }),
      prisma.billingPeriod.findUnique({ where: { billingPeriod: month } }),
      prisma.invoice.findMany({ where: { accountingMonth: month } }),
      prisma.invoice.findMany({
        where: {
          accountingMonth: { lte: month },
          remainingDuePaise: { gt: 0 },
          status: { notIn: ['DEACTIVATED', 'CANCELLED'] },
          isDeactivatedInHistory: false,
          customer: { isDeleted: false },
        },
        select: { customerId: true, remainingDuePaise: true },
      }),
      prisma.payment.findMany({
        where: { accountingMonth: month, status: { in: ['CONFIRMED', 'FLAGGED'] } },
      }),
    ]);

    const invByCust = new Map(invoices.map((inv) => [inv.customerId, inv]));

    let totalCollectionsPaise = 0;
    let cableCollectionsPaise = 0;
    let internetCollectionsPaise = 0;

    for (const p of payments) {
      totalCollectionsPaise += p.amountPaise;
      const inv = invByCust.get(p.customerId);
      const cust = custMap.get(p.customerId);
      const cCharge = inv ? inv.cableChargePaise : cust?.cableEnabled ? cust.cableChargePaise : 0;
      const iCharge = inv ? inv.internetChargePaise : cust?.internetEnabled ? cust.internetChargePaise : 0;

      if (cCharge > 0 && iCharge <= 0) {
        cableCollectionsPaise += p.amountPaise;
      } else if (iCharge > 0 && cCharge <= 0) {
        internetCollectionsPaise += p.amountPaise;
      } else if (cCharge > 0 && iCharge > 0) {
        const cableShare = Math.round((p.amountPaise * cCharge) / (cCharge + iCharge));
        cableCollectionsPaise += cableShare;
        internetCollectionsPaise += p.amountPaise - cableShare;
      } else {
        cableCollectionsPaise += p.amountPaise;
      }
    }

    const totalCustomers = closing?.status === 'FINALIZED' ? closing.totalCustomers : allCustomers.length;
    const activeCustomers =
      closing?.status === 'FINALIZED'
        ? closing.activeCustomers
        : allCustomers.filter((c) => c.status === 'ACTIVE').length;
    const pendingAmountsPaise = cumulativeUnpaidInvoices.reduce((s, inv) => s + Math.max(0, inv.remainingDuePaise), 0);
    const unpaidCustomerIdSet = new Set(cumulativeUnpaidInvoices.map((u) => u.customerId));
    const unpaidCustomerCount = unpaidCustomerIdSet.size;
    const paidCustomerCount = Math.max(0, activeCustomers - unpaidCustomerCount);
    const closingStatus = closing?.status || period?.status || 'OPEN';

    const row: SheetCellValue[] = [
      month,
      Number(yearStr),
      monthName || monthNumStr,
      totalCustomers,
      activeCustomers,
      paiseToInrNumber(
        closing?.status === 'FINALIZED' ? closing.totalCollectionsPaise : totalCollectionsPaise
      ),
      paiseToInrNumber(cableCollectionsPaise),
      paiseToInrNumber(internetCollectionsPaise),
      paiseToInrNumber(
        closing?.status === 'FINALIZED' ? closing.totalClosingOutstandingPaise : pendingAmountsPaise
      ),
      paidCustomerCount,
      unpaidCustomerCount,
      closingStatus,
      syncedAt,
    ];

    const existing = rowMap.get(month);
    if (existing) {
      if (!rowsEqual(existing.values.slice(0, 12), row.slice(0, 12))) {
        updates.push({
          range: `${quoteTab('Monthly Summary')}!A${existing.rowNum}:M${existing.rowNum}`,
          values: [row],
        });
      }
    } else {
      appends.push(row);
    }
  }

  await gw.batchUpdateValues(updates);
  await gw.appendValues(`${quoteTab('Monthly Summary')}!A:M`, appends);

  return updates.length + appends.length;
}

async function syncPendingCustomersTab(gw: SheetsGateway): Promise<number> {
  const prisma = getPrisma();
  const currMonth = getISTParts().yearMonth;
  const existingRows = await gw.getValues(`${quoteTab('Pending Customers')}!A1:M`);
  const syncedAt = formatDateTimeIST(new Date());

  const unpaidInvoices = await prisma.invoice.findMany({
    where: {
      accountingMonth: { lte: currMonth },
      remainingDuePaise: { gt: 0 },
      status: { notIn: ['DEACTIVATED', 'CANCELLED'] },
      isDeactivatedInHistory: false,
      customer: { isDeleted: false },
    },
    include: { customer: true },
    orderBy: [{ accountingMonth: 'asc' }, { id: 'asc' }],
  });

  const byCustomer = new Map<
    number,
    {
      customer: (typeof unpaidInvoices)[number]['customer'];
      pendingMonths: number;
      oldestUnpaidMonth: string;
      totalOutstandingPaise: number;
      hasPartial: boolean;
      hasPastDue: boolean;
      earliestDueDate: Date;
    }
  >();

  const now = new Date();
  for (const inv of unpaidInvoices) {
    const existing = byCustomer.get(inv.customerId);
    const isPartial = inv.paidAmountPaise > 0 || inv.creditAppliedPaise > 0;
    const isPastDue = now > inv.dueDate;
    if (!existing) {
      byCustomer.set(inv.customerId, {
        customer: inv.customer,
        pendingMonths: 1,
        oldestUnpaidMonth: inv.accountingMonth,
        totalOutstandingPaise: inv.remainingDuePaise,
        hasPartial: isPartial,
        hasPastDue: isPastDue,
        earliestDueDate: inv.dueDate,
      });
    } else {
      existing.pendingMonths += 1;
      existing.totalOutstandingPaise += inv.remainingDuePaise;
      if (inv.accountingMonth < existing.oldestUnpaidMonth) {
        existing.oldestUnpaidMonth = inv.accountingMonth;
      }
      if (isPartial) existing.hasPartial = true;
      if (isPastDue) existing.hasPastDue = true;
    }
  }

  const sortedEntries = Array.from(byCustomer.values()).sort((a, b) => {
    if (b.totalOutstandingPaise !== a.totalOutstandingPaise) {
      return b.totalOutstandingPaise - a.totalOutstandingPaise;
    }
    return a.customer.customerCode.localeCompare(b.customer.customerCode);
  });

  const rows: SheetCellValue[][] = sortedEntries.map((entry) => {
    const c = entry.customer;
    const monthlyPaise =
      (c.cableEnabled ? c.cableChargePaise : 0) + (c.internetEnabled ? c.internetChargePaise : 0);
    const status = entry.hasPartial ? 'PARTIAL' : entry.hasPastDue ? 'OVERDUE' : 'UNPAID';
    return [
      String(c.id),
      c.customerCode,
      c.name,
      c.mobile,
      c.area,
      paiseToInrNumber(monthlyPaise),
      paiseToInrNumber(entry.totalOutstandingPaise),
      entry.pendingMonths,
      entry.oldestUnpaidMonth,
      c.lastPaymentDate ? formatDateDDMMYYYY(c.lastPaymentDate) : '—',
      c.nextPaymentDueDate
        ? formatDateDDMMYYYY(c.nextPaymentDueDate)
        : formatDateDDMMYYYY(entry.earliestDueDate),
      status,
      syncedAt,
    ];
  });

  const payload: SheetCellValue[][] = [HEADERS['Pending Customers'], ...rows];
  await gw.updateValues(`${quoteTab('Pending Customers')}!A1:M${payload.length}`, payload);

  // Only blank out trailing old rows AFTER new rows succeed cleanly
  if (existingRows.length > payload.length) {
    const clearRows: SheetCellValue[][] = [];
    for (let r = payload.length; r < existingRows.length; r++) {
      clearRows.push(new Array(13).fill(''));
    }
    await gw.updateValues(
      `${quoteTab('Pending Customers')}!A${payload.length + 1}:M${existingRows.length}`,
      clearRows
    );
  }

  return rows.length;
}

async function syncPaymentReversalsRows(gw: SheetsGateway): Promise<number> {
  const prisma = getPrisma();
  const existingRows = await gw.getValues(`${quoteTab('Payment Reversals')}!A1:O`);
  const rowMap = new Map<string, { rowNum: number; values: string[] }>();
  for (let i = 1; i < existingRows.length; i++) {
    const key = String(existingRows[i][0] || '').trim();
    if (key) {
      rowMap.set(key, { rowNum: i + 1, values: existingRows[i] });
    }
  }

  const [reversals, cancelledPayments] = await Promise.all([
    prisma.paymentReversal.findMany({
      include: {
        originalPayment: { select: { receiptNumber: true } },
        customer: { select: { id: true, name: true } },
        initiatedBy: { select: { fullName: true } },
        reviewedBy: { select: { fullName: true } },
      },
      orderBy: { id: 'asc' },
    }),
    prisma.payment.findMany({
      where: { status: { in: ['CANCELLED', 'REJECTED', 'VOIDED'] } },
      include: {
        customer: { select: { id: true, name: true } },
        collectedBy: { select: { fullName: true } },
        cancelledBy: { select: { fullName: true } },
      },
      orderBy: { id: 'asc' },
    }),
  ]);

  const updates: Array<{ range: string; values: SheetCellValue[][] }> = [];
  const appends: SheetCellValue[][] = [];

  for (const r of reversals) {
    const key = r.reversalTransactionId || `REV-${r.id}`;
    const row: SheetCellValue[] = [
      key,
      r.requestType,
      String(r.originalPaymentId),
      r.originalTransactionId,
      r.originalPayment?.receiptNumber || '',
      String(r.customerId),
      r.customer?.name || '',
      paiseToInrNumber(r.amountPaise),
      r.method,
      r.status,
      r.reasonCategory || 'OTHER',
      r.reason,
      r.initiatedBy?.fullName || '',
      r.reviewedBy?.fullName || '',
      formatDateTimeIST(r.reviewedAt || r.createdAt),
    ];
    const existing = rowMap.get(key);
    if (existing) {
      if (!rowsEqual(existing.values, row)) {
        updates.push({
          range: `${quoteTab('Payment Reversals')}!A${existing.rowNum}:O${existing.rowNum}`,
          values: [row],
        });
      }
    } else {
      appends.push(row);
    }
  }

  for (const p of cancelledPayments) {
    const key = `CAN-${p.id}`;
    const row: SheetCellValue[] = [
      key,
      p.status,
      String(p.id),
      p.transactionId,
      p.receiptNumber,
      String(p.customerId),
      p.customer?.name || '',
      paiseToInrNumber(p.amountPaise),
      p.method,
      p.status,
      'CANCELLATION',
      p.cancelReason || p.flagReason || '',
      p.collectedBy?.fullName || '',
      p.cancelledBy?.fullName || '',
      formatDateTimeIST(p.cancelledAt || p.updatedAt),
    ];
    const existing = rowMap.get(key);
    if (existing) {
      if (!rowsEqual(existing.values, row)) {
        updates.push({
          range: `${quoteTab('Payment Reversals')}!A${existing.rowNum}:O${existing.rowNum}`,
          values: [row],
        });
      }
    } else {
      appends.push(row);
    }
  }

  await gw.batchUpdateValues(updates);
  await gw.appendValues(`${quoteTab('Payment Reversals')}!A:O`, appends);

  return updates.length + appends.length;
}

async function syncDailyCollectionsRows(gw: SheetsGateway): Promise<number> {
  const prisma = getPrisma();
  const existingRows = await gw.getValues(`${quoteTab('Daily Collections')}!A1:M`);
  const rowMap = new Map<string, { rowNum: number; values: string[] }>();
  for (let i = 1; i < existingRows.length; i++) {
    const key = String(existingRows[i][0] || '').trim();
    if (key) rowMap.set(key, { rowNum: i + 1, values: existingRows[i] });
  }

  const sessions = await prisma.collectionSession.findMany({
    include: {
      worker: { select: { id: true, fullName: true } },
      verifiedBy: { select: { fullName: true } },
    },
    orderBy: [{ sessionDate: 'asc' }, { workerId: 'asc' }],
  });

  const updates: Array<{ range: string; values: SheetCellValue[][] }> = [];
  const appends: SheetCellValue[][] = [];

  for (const s of sessions) {
    const key = `SESS-${s.id}`;
    const totalPaise = s.cashTotalPaise + s.upiTotalPaise;
    const row: SheetCellValue[] = [
      key,
      s.sessionDate,
      String(s.workerId),
      s.worker?.fullName || '',
      paiseToInrNumber(s.cashTotalPaise),
      paiseToInrNumber(s.upiTotalPaise),
      paiseToInrNumber(totalPaise),
      s.transactionCount,
      s.status,
      s.submittedAt ? formatDateTimeIST(s.submittedAt) : '—',
      s.verifiedBy?.fullName || '—',
      s.verifiedAt ? formatDateTimeIST(s.verifiedAt) : '—',
      s.notes || '',
    ];
    const existing = rowMap.get(key);
    if (existing) {
      if (!rowsEqual(existing.values, row)) {
        updates.push({
          range: `${quoteTab('Daily Collections')}!A${existing.rowNum}:M${existing.rowNum}`,
          values: [row],
        });
      }
    } else {
      appends.push(row);
    }
  }

  await gw.batchUpdateValues(updates);
  await gw.appendValues(`${quoteTab('Daily Collections')}!A:M`, appends);
  return updates.length + appends.length;
}

async function syncMonthlyClosingsRows(gw: SheetsGateway): Promise<number> {
  const prisma = getPrisma();
  const existingRows = await gw.getValues(`${quoteTab('Monthly Closings')}!A1:P`);
  const rowMap = new Map<string, { rowNum: number; values: string[] }>();
  for (let i = 1; i < existingRows.length; i++) {
    const key = String(existingRows[i][0] || '').trim();
    if (key) rowMap.set(key, { rowNum: i + 1, values: existingRows[i] });
  }

  const closings = await prisma.monthlyClosing.findMany({
    include: { approvedBy: { select: { fullName: true } } },
    orderBy: { accountingMonth: 'asc' },
  });

  const updates: Array<{ range: string; values: SheetCellValue[][] }> = [];
  const appends: SheetCellValue[][] = [];

  for (const mc of closings) {
    const row: SheetCellValue[] = [
      mc.accountingMonth,
      mc.status,
      mc.totalCustomers,
      mc.activeCustomers,
      mc.cableConnections,
      mc.internetConnections,
      paiseToInrNumber(mc.totalOpeningPaise),
      paiseToInrNumber(mc.totalMonthlyBillingPaise),
      paiseToInrNumber(mc.totalAdjustmentsPaise),
      paiseToInrNumber(mc.totalCashPaise),
      paiseToInrNumber(mc.totalUpiPaise),
      paiseToInrNumber(mc.totalCollectionsPaise),
      paiseToInrNumber(mc.totalCreditPaise),
      paiseToInrNumber(mc.totalClosingOutstandingPaise),
      mc.approvedBy?.fullName || '—',
      mc.finalizedAt ? formatDateTimeIST(mc.finalizedAt) : '—',
    ];
    const existing = rowMap.get(mc.accountingMonth);
    if (existing) {
      if (!rowsEqual(existing.values, row)) {
        updates.push({
          range: `${quoteTab('Monthly Closings')}!A${existing.rowNum}:P${existing.rowNum}`,
          values: [row],
        });
      }
    } else {
      appends.push(row);
    }
  }

  await gw.batchUpdateValues(updates);
  await gw.appendValues(`${quoteTab('Monthly Closings')}!A:P`, appends);
  return updates.length + appends.length;
}

async function syncAdjustmentsAndCreditsRows(gw: SheetsGateway): Promise<number> {
  const prisma = getPrisma();
  const existingRows = await gw.getValues(`${quoteTab('Adjustments & Credits')}!A1:L`);
  const rowMap = new Map<string, { rowNum: number; values: string[] }>();
  for (let i = 1; i < existingRows.length; i++) {
    const key = String(existingRows[i][0] || '').trim();
    if (key) rowMap.set(key, { rowNum: i + 1, values: existingRows[i] });
  }

  const [adjustments, credits, corrections] = await Promise.all([
    prisma.accountAdjustment.findMany({
      include: {
        customer: { select: { id: true, customerCode: true, name: true } },
        createdBy: { select: { fullName: true } },
      },
      orderBy: { id: 'asc' },
    }),
    prisma.customerCredit.findMany({
      include: {
        customer: { select: { id: true, customerCode: true, name: true } },
      },
      orderBy: { id: 'asc' },
    }),
    prisma.correctionRequest.findMany({
      include: {
        payment: { include: { customer: { select: { id: true, customerCode: true, name: true } } } },
        requestedBy: { select: { fullName: true } },
        reviewedBy: { select: { fullName: true } },
      },
      orderBy: { id: 'asc' },
    }),
  ]);

  const updates: Array<{ range: string; values: SheetCellValue[][] }> = [];
  const appends: SheetCellValue[][] = [];

  const upsertRow = (key: string, row: SheetCellValue[]) => {
    const existing = rowMap.get(key);
    if (existing) {
      if (!rowsEqual(existing.values, row)) {
        updates.push({
          range: `${quoteTab('Adjustments & Credits')}!A${existing.rowNum}:L${existing.rowNum}`,
          values: [row],
        });
      }
    } else {
      appends.push(row);
    }
  };

  for (const a of adjustments) {
    const key = `ADJ-${a.id}`;
    upsertRow(key, [
      key,
      'ADJUSTMENT',
      String(a.customerId),
      a.customer?.customerCode || '',
      a.customer?.name || '',
      a.accountingMonth,
      a.adjustmentType,
      paiseToInrNumber(a.amountPaise),
      0,
      a.reason,
      a.createdBy?.fullName || '',
      formatDateTimeIST(a.createdAt),
    ]);
  }

  for (const c of credits) {
    const key = `CRD-${c.id}`;
    upsertRow(key, [
      key,
      'CUSTOMER_CREDIT',
      String(c.customerId),
      c.customer?.customerCode || '',
      c.customer?.name || '',
      getISTParts(c.createdAt).yearMonth,
      c.remainingPaise > 0 ? 'AVAILABLE' : 'CONSUMED',
      paiseToInrNumber(c.amountPaise),
      paiseToInrNumber(c.remainingPaise),
      c.reason || '',
      'SYSTEM',
      formatDateTimeIST(c.createdAt),
    ]);
  }

  for (const cr of corrections) {
    const key = `COR-${cr.id}`;
    upsertRow(key, [
      key,
      'CORRECTION_REQUEST',
      String(cr.payment?.customerId || ''),
      cr.payment?.customer?.customerCode || '',
      cr.payment?.customer?.name || '',
      cr.payment?.accountingMonth || '',
      cr.status,
      paiseToInrNumber(cr.requestedAmountPaise ?? cr.payment?.amountPaise ?? 0),
      0,
      `${cr.reason}${cr.reviewNote ? ` | Review: ${cr.reviewNote}` : ''}`,
      cr.reviewedBy?.fullName || cr.requestedBy?.fullName || '',
      formatDateTimeIST(cr.reviewedAt || cr.createdAt),
    ]);
  }

  await gw.batchUpdateValues(updates);
  await gw.appendValues(`${quoteTab('Adjustments & Credits')}!A:L`, appends);
  return updates.length + appends.length;
}

async function syncServicePlansRows(gw: SheetsGateway): Promise<number> {
  const prisma = getPrisma();
  const existingRows = await gw.getValues(`${quoteTab('Service Plans')}!A1:H`);
  const rowMap = new Map<string, { rowNum: number; values: string[] }>();
  for (let i = 1; i < existingRows.length; i++) {
    const key = String(existingRows[i][0] || '').trim();
    if (key) rowMap.set(key, { rowNum: i + 1, values: existingRows[i] });
  }

  const plans = await prisma.servicePlan.findMany({ orderBy: { id: 'asc' } });
  const updates: Array<{ range: string; values: SheetCellValue[][] }> = [];
  const appends: SheetCellValue[][] = [];

  for (const p of plans) {
    const key = String(p.id);
    const row: SheetCellValue[] = [
      key,
      p.serviceType,
      p.name,
      p.speed || '—',
      paiseToInrNumber(p.monthlyPricePaise),
      p.isActive ? 'ACTIVE' : 'INACTIVE',
      p.description || '',
      formatDateTimeIST(p.updatedAt),
    ];
    const existing = rowMap.get(key);
    if (existing) {
      if (!rowsEqual(existing.values.slice(0, 7), row.slice(0, 7))) {
        updates.push({
          range: `${quoteTab('Service Plans')}!A${existing.rowNum}:H${existing.rowNum}`,
          values: [row],
        });
      }
    } else {
      appends.push(row);
    }
  }

  await gw.batchUpdateValues(updates);
  await gw.appendValues(`${quoteTab('Service Plans')}!A:H`, appends);
  return updates.length + appends.length;
}

async function syncBusinessAndStaffRows(gw: SheetsGateway): Promise<number> {
  const prisma = getPrisma();
  const existingRows = await gw.getValues(`${quoteTab('Business & Staff')}!A1:H`);
  const rowMap = new Map<string, { rowNum: number; values: string[] }>();
  for (let i = 1; i < existingRows.length; i++) {
    const key = String(existingRows[i][0] || '').trim();
    if (key) rowMap.set(key, { rowNum: i + 1, values: existingRows[i] });
  }

  const [settings, users] = await Promise.all([
    prisma.businessSettings.findUnique({ where: { id: 1 } }),
    prisma.user.findMany({
      select: {
        id: true,
        username: true,
        email: true,
        fullName: true,
        phone: true,
        isActive: true,
        lastLoginAt: true,
        role: { select: { name: true } },
      },
      orderBy: { id: 'asc' },
    }),
  ]);

  const updates: Array<{ range: string; values: SheetCellValue[][] }> = [];
  const appends: SheetCellValue[][] = [];

  const upsertRow = (key: string, row: SheetCellValue[]) => {
    const existing = rowMap.get(key);
    if (existing) {
      if (!rowsEqual(existing.values, row)) {
        updates.push({
          range: `${quoteTab('Business & Staff')}!A${existing.rowNum}:H${existing.rowNum}`,
          values: [row],
        });
      }
    } else {
      appends.push(row);
    }
  };

  if (settings) {
    upsertRow('BIZ-1', [
      'BIZ-1',
      'BUSINESS_SETTINGS',
      settings.businessName,
      `FY ${settings.financialYear} | Bill Day ${settings.monthlyBillingDay} | Due Day ${settings.paymentDueDay}`,
      `${settings.defaultCurrency} (${settings.timezone})`,
      `${settings.contactNumber}${settings.whatsappBusinessNumber ? ` / WA: ${settings.whatsappBusinessNumber}` : ''} | ${settings.businessAddress}`,
      `AutoBackup: ${settings.autoBackupSchedule}`,
      formatDateTimeIST(settings.updatedAt),
    ]);
  }

  for (const u of users) {
    const key = `USER-${u.id}`;
    upsertRow(key, [
      key,
      'STAFF_ACCOUNT',
      u.fullName,
      `${u.username} (${u.email})`,
      u.role.name,
      u.phone || '—',
      u.isActive ? 'ACTIVE' : 'INACTIVE',
      u.lastLoginAt ? formatDateTimeIST(u.lastLoginAt) : 'Never',
    ]);
  }

  await gw.batchUpdateValues(updates);
  await gw.appendValues(`${quoteTab('Business & Staff')}!A:H`, appends);
  return updates.length + appends.length;
}

async function syncAuditTrailRows(gw: SheetsGateway): Promise<number> {
  const prisma = getPrisma();
  const existingRows = await gw.getValues(`${quoteTab('Audit Trail')}!A1:H`);
  const existingEventIds = new Set<string>();
  for (let i = 1; i < existingRows.length; i++) {
    const key = String(existingRows[i][0] || '').trim();
    if (key) existingEventIds.add(key);
  }

  const logs = await prisma.auditLog.findMany({
    include: { user: { select: { fullName: true, username: true } } },
    orderBy: { id: 'desc' },
    take: 500,
  });

  const appends: SheetCellValue[][] = [];
  for (const log of logs.reverse()) {
    if (existingEventIds.has(log.eventId)) continue;
    appends.push([
      log.eventId,
      formatDateTimeIST(log.createdAt),
      log.userRole,
      log.user ? `${log.user.fullName} (@${log.user.username})` : 'SYSTEM',
      log.actionType,
      log.entityType,
      log.entityId,
      (log.reason || '').slice(0, 240),
    ]);
  }

  await gw.appendValues(`${quoteTab('Audit Trail')}!A:H`, appends);
  return appends.length;
}

async function appendBackupLogEntry(
  gw: SheetsGateway,
  params: {
    triggerEvent: string;
    scope: string;
    rowsSynced: number;
    status: string;
    triggeredBy: string;
    notes: string;
  }
) {
  const logId = `LOG-${getISTParts().isoDate.replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  await gw.appendValues(`${quoteTab('Backup Log')}!A:H`, [
    [
      logId,
      formatDateTimeIST(new Date()),
      params.triggerEvent,
      params.scope,
      params.rowsSynced,
      params.status,
      params.triggeredBy,
      params.notes.slice(0, 300),
    ],
  ]);
}

async function updateSyncState(data: {
  lastSyncStatus?: string;
  lastAttemptAt?: Date;
  lastSuccessAt?: Date;
  lastFullSyncAt?: Date;
  lastReconciledAt?: Date;
  lastError?: string | null;
  lastSummaryJson?: string;
}) {
  const prisma = getPrisma();
  await prisma.googleSheetSyncState.upsert({
    where: { id: 1 },
    update: data,
    create: {
      id: 1,
      lastSyncStatus: data.lastSyncStatus || 'IDLE',
      ...data,
    },
  });
}

function getBackoffMs(attempts: number): number {
  const scheduleSec = [10, 30, 120, 600, 1800, 3600];
  const idx = Math.max(0, Math.min(scheduleSec.length - 1, attempts - 1));
  return scheduleSec[idx] * 1000;
}

export interface EnqueueSyncInput {
  eventType:
    | 'CUSTOMER_UPSERT'
    | 'PAYMENT_UPSERT'
    | 'REVERSAL_UPSERT'
    | 'ADJUSTMENT'
    | 'MONTHLY_SUMMARY'
    | 'FULL_SYNC';
  entityType: 'Customer' | 'Payment' | 'PaymentReversal' | 'MonthlyClosing' | 'System';
  entityId: string | number;
  reason: string;
}

/**
 * Persists a sync job into PostgreSQL so failed Google API calls automatically retry with backoff.
 * Never throws so primary database operations (especially payments) are never blocked.
 */
export async function enqueueGoogleSheetsSync(input: EnqueueSyncInput): Promise<void> {
  try {
    const prisma = getPrisma();
    const entityIdStr = String(input.entityId);
    const dedupeKey = `${input.eventType}:${entityIdStr}`;
    const now = new Date();

    await prisma.googleSheetSyncJob.upsert({
      where: { dedupeKey },
      update: {
        reason: input.reason,
        status: 'PENDING',
        attempts: 0,
        nextRetryAt: now,
        lastError: null,
        completedAt: null,
      },
      create: {
        dedupeKey,
        eventType: input.eventType,
        entityType: input.entityType,
        entityId: entityIdStr,
        reason: input.reason,
        status: 'PENDING',
        attempts: 0,
        nextRetryAt: now,
      },
    });

    // Kick off async non-blocking queue processing
    setImmediate(() => {
      void processPendingSyncQueue().catch((err) => {
        console.error('[GoogleSheets] Background sync error:', sanitizeErrorMessage(err));
      });
    });
  } catch (err) {
    console.error('[GoogleSheets] Failed to enqueue sync job:', sanitizeErrorMessage(err));
  }
}

async function executeSyncJob(gw: SheetsGateway, job: { eventType: string; entityId: string; reason: string }): Promise<number> {
  let rowsSynced = 0;
  await ensureRequiredTabsExist(gw);

  switch (job.eventType) {
    case 'CUSTOMER_UPSERT': {
      const id = Number(job.entityId);
      const custFilter = Number.isInteger(id) && id > 0 ? [id] : undefined;
      rowsSynced += await syncCustomerMasterRows(gw, custFilter);
      rowsSynced += await syncMonthlyBillingHistoryRows(gw, custFilter);
      rowsSynced += await syncPendingCustomersTab(gw);
      rowsSynced += await syncMonthlySummaryRows(gw, [getISTParts().yearMonth]);
      break;
    }

    case 'PAYMENT_UPSERT': {
      const paymentId = Number(job.entityId);
      const prisma = getPrisma();
      const payment = Number.isInteger(paymentId)
        ? await prisma.payment.findUnique({ where: { id: paymentId }, select: { customerId: true, accountingMonth: true } })
        : null;
      rowsSynced += await syncPaymentHistoryRows(gw, Number.isInteger(paymentId) ? [paymentId] : undefined);
      if (payment) {
        rowsSynced += await syncCustomerMasterRows(gw, [payment.customerId]);
        rowsSynced += await syncMonthlyBillingHistoryRows(gw, [payment.customerId]);
        rowsSynced += await syncMonthlySummaryRows(gw, [payment.accountingMonth]);
      } else {
        rowsSynced += await syncMonthlyBillingHistoryRows(gw);
        rowsSynced += await syncMonthlySummaryRows(gw);
      }
      rowsSynced += await syncPendingCustomersTab(gw);
      rowsSynced += await syncDailyCollectionsRows(gw);
      break;
    }

    case 'REVERSAL_UPSERT': {
      const paymentId = Number(job.entityId);
      const prisma = getPrisma();
      const payment = Number.isInteger(paymentId)
        ? await prisma.payment.findUnique({ where: { id: paymentId }, select: { customerId: true, accountingMonth: true } })
        : null;
      rowsSynced += await syncPaymentReversalsRows(gw);
      rowsSynced += await syncPaymentHistoryRows(gw, Number.isInteger(paymentId) ? [paymentId] : undefined);
      if (payment) {
        rowsSynced += await syncCustomerMasterRows(gw, [payment.customerId]);
        rowsSynced += await syncMonthlyBillingHistoryRows(gw, [payment.customerId]);
        rowsSynced += await syncMonthlySummaryRows(gw, [payment.accountingMonth]);
      } else {
        rowsSynced += await syncMonthlyBillingHistoryRows(gw);
      }
      rowsSynced += await syncPendingCustomersTab(gw);
      rowsSynced += await syncDailyCollectionsRows(gw);
      break;
    }

    case 'ADJUSTMENT': {
      const [cidStr, monthStr] = job.entityId.split(':');
      const cid = Number(cidStr);
      if (Number.isInteger(cid) && cid > 0) {
        rowsSynced += await syncCustomerMasterRows(gw, [cid]);
        rowsSynced += await syncMonthlyBillingHistoryRows(gw, [cid]);
      }
      if (monthStr && /^\d{4}-\d{2}$/.test(monthStr)) {
        rowsSynced += await syncMonthlySummaryRows(gw, [monthStr]);
      }
      rowsSynced += await syncPendingCustomersTab(gw);
      rowsSynced += await syncAdjustmentsAndCreditsRows(gw);
      break;
    }

    case 'MONTHLY_SUMMARY': {
      const monthStr = /^\d{4}-\d{2}$/.test(job.entityId) ? job.entityId : getISTParts().yearMonth;
      rowsSynced += await syncMonthlyBillingHistoryRows(gw);
      rowsSynced += await syncMonthlySummaryRows(gw, [monthStr]);
      rowsSynced += await syncMonthlyClosingsRows(gw);
      rowsSynced += await syncPendingCustomersTab(gw);
      break;
    }

    case 'FULL_SYNC':
    default: {
      rowsSynced += await syncCustomerMasterRows(gw);
      rowsSynced += await syncMonthlyBillingHistoryRows(gw);
      rowsSynced += await syncPaymentHistoryRows(gw);
      rowsSynced += await syncDailyCollectionsRows(gw);
      rowsSynced += await syncMonthlySummaryRows(gw);
      rowsSynced += await syncMonthlyClosingsRows(gw);
      rowsSynced += await syncPendingCustomersTab(gw);
      rowsSynced += await syncPaymentReversalsRows(gw);
      rowsSynced += await syncAdjustmentsAndCreditsRows(gw);
      rowsSynced += await syncServicePlansRows(gw);
      rowsSynced += await syncBusinessAndStaffRows(gw);
      rowsSynced += await syncAuditTrailRows(gw);
      break;
    }
  }

  await appendBackupLogEntry(gw, {
    triggerEvent: job.eventType,
    scope: job.entityId,
    rowsSynced,
    status: 'SUCCESS',
    triggeredBy: 'AUTO_QUEUE',
    notes: job.reason,
  });

  return rowsSynced;
}

let queueWorkerRunning = false;
let queuePollTimer: NodeJS.Timeout | null = null;

export async function processPendingSyncQueue(limit = 15): Promise<{
  processed: number;
  succeeded: number;
  failed: number;
  skippedUnconfigured?: boolean;
}> {
  if (queueWorkerRunning) {
    return { processed: 0, succeeded: 0, failed: 0 };
  }

  const cfg = getGoogleSheetsConfigStatus();
  if (!cfg.configured) {
    await updateSyncState({
      lastSyncStatus: 'UNCONFIGURED',
      lastError: null,
    });
    return { processed: 0, succeeded: 0, failed: 0, skippedUnconfigured: true };
  }

  queueWorkerRunning = true;
  const prisma = getPrisma();
  let processed = 0;
  let succeeded = 0;
  let failed = 0;

  try {
    const now = new Date();
    const jobs = await prisma.googleSheetSyncJob.findMany({
      where: {
        status: 'PENDING',
        nextRetryAt: { lte: now },
      },
      orderBy: { createdAt: 'asc' },
      take: limit,
    });

    if (jobs.length === 0) {
      return { processed: 0, succeeded: 0, failed: 0 };
    }

    await updateSyncState({ lastSyncStatus: 'SYNCING', lastAttemptAt: now });
    const gw = await createLiveGateway();

    for (const job of jobs) {
      processed++;
      try {
        await prisma.googleSheetSyncJob.update({
          where: { id: job.id },
          data: { status: 'PROCESSING' },
        });

        await executeSyncJob(gw, job);

        await prisma.googleSheetSyncJob.update({
          where: { id: job.id },
          data: {
            status: 'COMPLETED',
            lastError: null,
            completedAt: new Date(),
          },
        });
        succeeded++;
      } catch (err) {
        const cleanErr = sanitizeErrorMessage(err);
        const nextAttempts = job.attempts + 1;
        const exhausted = nextAttempts >= job.maxAttempts;
        const nextRetryAt = new Date(Date.now() + getBackoffMs(nextAttempts));

        await prisma.googleSheetSyncJob.update({
          where: { id: job.id },
          data: {
            status: exhausted ? 'FAILED' : 'PENDING',
            attempts: nextAttempts,
            nextRetryAt,
            lastError: cleanErr,
          },
        });
        failed++;
        await updateSyncState({
          lastSyncStatus: 'ERROR',
          lastAttemptAt: new Date(),
          lastError: cleanErr,
        });
      }
    }

    if (succeeded > 0 && failed === 0) {
      await updateSyncState({
        lastSyncStatus: 'SUCCESS',
        lastSuccessAt: new Date(),
        lastError: null,
      });
    } else if (succeeded > 0 && failed > 0) {
      await updateSyncState({
        lastSyncStatus: 'PARTIAL',
        lastSuccessAt: new Date(),
      });
    }
  } catch (err) {
    const cleanErr = sanitizeErrorMessage(err);
    await updateSyncState({
      lastSyncStatus: 'ERROR',
      lastAttemptAt: new Date(),
      lastError: cleanErr,
    });
  } finally {
    queueWorkerRunning = false;
  }

  return { processed, succeeded, failed };
}

/**
 * Attempts a fast synchronous Google Sheets sync right after a payment is saved.
 * Never throws or rolls back the PostgreSQL payment — if Sheets is unconfigured,
 * slow (>4.5s), or temporarily unreachable, the persisted job stays in the
 * automatic retry queue without losing the payment or creating duplicate rows.
 */
export async function syncPaymentImmediatelyWithFallback(paymentId: number): Promise<{
  configured: boolean;
  synced: boolean;
  queued: boolean;
  status: 'SYNCED' | 'QUEUED' | 'UNCONFIGURED';
  message: string;
  error?: string | null;
}> {
  const cfg = getGoogleSheetsConfigStatus();
  if (!cfg.configured) {
    return {
      configured: false,
      synced: false,
      queued: true,
      status: 'UNCONFIGURED',
      message: 'Payment saved in PostgreSQL. Connect Google Sheets credentials to enable automatic spreadsheet reporting.',
    };
  }

  const dedupeKey = `PAYMENT_UPSERT:${paymentId}`;
  const prisma = getPrisma();

  try {
    await Promise.race([
      processPendingSyncQueue(15),
      new Promise<void>((resolve) => setTimeout(resolve, 4500)),
    ]);

    const job = await prisma.googleSheetSyncJob.findUnique({ where: { dedupeKey } });
    if (job && job.status === 'COMPLETED') {
      return {
        configured: true,
        synced: true,
        queued: false,
        status: 'SYNCED',
        message: 'Payment saved and automatically synced to your connected Google Sheets report.',
      };
    }

    return {
      configured: true,
      synced: false,
      queued: true,
      status: 'QUEUED',
      message: job?.lastError
        ? 'Payment saved in PostgreSQL. Google Sheets sync is temporarily unavailable and will retry automatically.'
        : 'Payment saved in PostgreSQL. Spreadsheet synchronization is running automatically in the background.',
      error: job?.lastError || null,
    };
  } catch (err) {
    const cleanErr = sanitizeErrorMessage(err);
    return {
      configured: true,
      synced: false,
      queued: true,
      status: 'QUEUED',
      message: 'Payment saved in PostgreSQL. Google Sheets sync queued for automatic retry.',
      error: cleanErr,
    };
  }
}

export async function runFullGoogleSheetsSync(options: {
  triggeredByName: string;
  actorId?: number | null;
  reason?: string;
  isReconciliation?: boolean;
}) {
  const cfg = getGoogleSheetsConfigStatus();
  if (!cfg.configured) {
    await updateSyncState({
      lastSyncStatus: 'UNCONFIGURED',
      lastError: 'Google Sheets credentials are not configured in server environment variables.',
    });
    throw new Error('Google Sheets credentials are not configured in server environment variables.');
  }

  const now = new Date();
  await updateSyncState({ lastSyncStatus: 'SYNCING', lastAttemptAt: now });

  try {
    const gw = await createLiveGateway();
    const tabsInfo = await ensureRequiredTabsExist(gw);

    const customerRows = await syncCustomerMasterRows(gw);
    const billingHistoryRows = await syncMonthlyBillingHistoryRows(gw);
    const paymentRows = await syncPaymentHistoryRows(gw);
    const dailyCollectionRows = await syncDailyCollectionsRows(gw);
    const monthlyRows = await syncMonthlySummaryRows(gw);
    const monthlyClosingRows = await syncMonthlyClosingsRows(gw);
    const pendingRows = await syncPendingCustomersTab(gw);
    const reversalRows = await syncPaymentReversalsRows(gw);
    const adjustmentCreditRows = await syncAdjustmentsAndCreditsRows(gw);
    const servicePlanRows = await syncServicePlansRows(gw);
    const businessStaffRows = await syncBusinessAndStaffRows(gw);
    const auditTrailRows = await syncAuditTrailRows(gw);

    const totalRows =
      customerRows +
      billingHistoryRows +
      paymentRows +
      dailyCollectionRows +
      monthlyRows +
      monthlyClosingRows +
      pendingRows +
      reversalRows +
      adjustmentCreditRows +
      servicePlanRows +
      businessStaffRows +
      auditTrailRows;

    const summary = {
      spreadsheetTitle: tabsInfo.spreadsheetTitle,
      createdTabs: tabsInfo.createdTabs,
      tabCount: GOOGLE_SHEET_TABS.length,
      customerRows,
      billingHistoryRows,
      paymentRows,
      dailyCollectionRows,
      monthlyRows,
      monthlyClosingRows,
      pendingRows,
      reversalRows,
      adjustmentCreditRows,
      servicePlanRows,
      businessStaffRows,
      auditTrailRows,
      totalRows,
    };

    await appendBackupLogEntry(gw, {
      triggerEvent: options.isReconciliation ? 'STARTUP_RECONCILE' : 'FULL_SYNC',
      scope: 'ALL_TABS',
      rowsSynced: totalRows,
      status: 'SUCCESS',
      triggeredBy: options.triggeredByName,
      notes: options.reason || 'Full 13-tab database-to-Google-Sheets synchronization',
    });

    const prisma = getPrisma();
    // Mark any older pending queue items as superseded/completed since full sync covered all entities
    await prisma.googleSheetSyncJob.updateMany({
      where: { status: { in: ['PENDING', 'FAILED'] } },
      data: { status: 'COMPLETED', completedAt: new Date(), lastError: null },
    });

    await updateSyncState({
      lastSyncStatus: 'SUCCESS',
      lastSuccessAt: new Date(),
      lastFullSyncAt: new Date(),
      ...(options.isReconciliation ? { lastReconciledAt: new Date() } : {}),
      lastError: null,
      lastSummaryJson: JSON.stringify(summary),
    });

    if (options.actorId) {
      await writeAuditLog({
        userId: options.actorId,
        userRole: 'OWNER',
        actionType: 'GOOGLE_SHEETS_FULL_SYNC',
        entityType: 'GoogleSheets',
        entityId: cfg.maskedSpreadsheetId || 'SPREADSHEET',
        newData: summary,
        reason: options.reason || 'Manual owner full sync',
      });
    }

    return summary;
  } catch (err) {
    const cleanErr = sanitizeErrorMessage(err);
    await updateSyncState({
      lastSyncStatus: 'ERROR',
      lastAttemptAt: new Date(),
      lastError: cleanErr,
    });
    throw new Error(cleanErr);
  }
}

export async function testGoogleSheetsConnection(actorId?: number | null) {
  const cfg = getGoogleSheetsConfigStatus();
  if (!cfg.configured) {
    throw new Error(
      'Missing server environment variables: GOOGLE_SHEETS_SPREADSHEET_ID, GOOGLE_SERVICE_ACCOUNT_EMAIL, and GOOGLE_PRIVATE_KEY.'
    );
  }

  const gw = await createLiveGateway();
  const tabsInfo = await ensureRequiredTabsExist(gw);

  await appendBackupLogEntry(gw, {
    triggerEvent: 'CONNECTION_TEST',
    scope: 'SPREADSHEET_TABS',
    rowsSynced: 0,
    status: 'SUCCESS',
    triggeredBy: actorId ? `OWNER#${actorId}` : 'SYSTEM',
    notes: `Verified access and ensured all ${GOOGLE_SHEET_TABS.length} backup tabs exist (${tabsInfo.createdTabs.length} created).`,
  });

  await updateSyncState({
    lastSyncStatus: 'SUCCESS',
    lastSuccessAt: new Date(),
    lastError: null,
  });

  return {
    ok: true,
    spreadsheetTitle: tabsInfo.spreadsheetTitle,
    createdTabs: tabsInfo.createdTabs,
    requiredTabs: [...GOOGLE_SHEET_TABS],
    spreadsheetUrl: cfg.spreadsheetUrl,
  };
}

export async function getGoogleSheetsStatusSummary() {
  const prisma = getPrisma();
  const cfg = getGoogleSheetsConfigStatus();

  const [state, pendingCount, failedCount, recentJobs] = await Promise.all([
    prisma.googleSheetSyncState.findUnique({ where: { id: 1 } }),
    prisma.googleSheetSyncJob.count({ where: { status: 'PENDING' } }),
    prisma.googleSheetSyncJob.count({ where: { status: 'FAILED' } }),
    prisma.googleSheetSyncJob.findMany({
      orderBy: { updatedAt: 'desc' },
      take: 25,
    }),
  ]);

  let lastSummary: Record<string, unknown> | null = null;
  if (state?.lastSummaryJson) {
    try {
      lastSummary = JSON.parse(state.lastSummaryJson);
    } catch {
      lastSummary = null;
    }
  }

  return {
    config: cfg,
    state: state || {
      id: 1,
      lastSyncStatus: cfg.configured ? 'IDLE' : 'UNCONFIGURED',
      lastAttemptAt: null,
      lastSuccessAt: null,
      lastFullSyncAt: null,
      lastReconciledAt: null,
      lastError: null,
    },
    lastSummary,
    queue: {
      pendingCount,
      failedCount,
      recentJobs,
    },
    renderWarning:
      'PostgreSQL (Neon) serves as the primary persistent database across Render restarts and redeploys. Google Sheets remains a separate automatic ledger backup.',
  };
}

export async function retryFailedGoogleSheetsJobs() {
  const prisma = getPrisma();
  await prisma.googleSheetSyncJob.updateMany({
    where: { status: { in: ['FAILED', 'PENDING'] } },
    data: { status: 'PENDING', nextRetryAt: new Date(), attempts: 0 },
  });
  return processPendingSyncQueue(30);
}

export async function reconcileGoogleSheetsOnStartup(): Promise<void> {
  const cfg = getGoogleSheetsConfigStatus();
  if (!cfg.configured) return;

  try {
    // First process any queued jobs persisted before restart
    await processPendingSyncQueue(30);
    // Run startup reconciliation across all tabs without modifying PostgreSQL
    await runFullGoogleSheetsSync({
      triggeredByName: 'STARTUP_RECONCILE',
      reason: 'Startup reconciliation from primary PostgreSQL database to Google Sheets',
      isReconciliation: true,
    });
  } catch (err) {
    console.error('[GoogleSheets] Startup reconciliation error:', sanitizeErrorMessage(err));
  }
}

export function startGoogleSheetsSyncWorker() {
  if (queuePollTimer) return;
  queuePollTimer = setInterval(() => {
    void processPendingSyncQueue(15).catch((err) => {
      console.error('[GoogleSheets] Queue poll error:', sanitizeErrorMessage(err));
    });
  }, 20_000);
}

// =========================================================================
// Safe Owner-Controlled Recovery from Google Sheets -> PostgreSQL
// Never automatically overwrites existing or newer DB records!
// =========================================================================

function parseDdMmYyyyToDate(str: string): Date | null {
  const m = String(str || '').trim().match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/);
  if (!m) return null;
  const [, dd, mm, yyyy, hh = '12', min = '00'] = m;
  const dt = new Date(`${yyyy}-${mm}-${dd}T${hh}:${min}:00+05:30`);
  return Number.isNaN(dt.getTime()) ? null : dt;
}

export interface RecoveryPreviewResult {
  checkedAt: string;
  spreadsheetTitle: string;
  customersInSheet: number;
  paymentsInSheet: number;
  missingCustomersCount: number;
  missingPaymentsCount: number;
  skippedExistingCustomersCount: number;
  skippedExistingPaymentsCount: number;
  invalidRowsCount: number;
  warnings: string[];
  sampleMissingCustomers: Array<{ customerCode: string; name: string; mobile: string; area: string; totalMonthlyRupees: number }>;
  sampleMissingPayments: Array<{ receiptNumber: string; customerName: string; amountRupees: number; method: string; accountingMonth: string }>;
}

interface ParsedSheetCustomer {
  sheetId: number;
  customerCode: string;
  name: string;
  mobile: string;
  address: string;
  area: string;
  cableEnabled: boolean;
  cableChargePaise: number;
  internetEnabled: boolean;
  internetChargePaise: number;
  openingBalancePaise: number;
  status: string;
  registrationDate: Date;
  lastPaymentDate: Date | null;
  nextPaymentDueDate: Date | null;
}

interface ParsedSheetPayment {
  sheetPaymentId: number;
  transactionId: string;
  receiptNumber: string;
  customerCode: string;
  customerName: string;
  paymentDate: Date;
  accountingMonth: string;
  amountPaise: number;
  method: 'CASH' | 'UPI';
  upiReference: string | null;
  status: string;
  collectedByName: string;
  reversalStatus: string;
  reason: string;
}

async function parseBackupFromSheets(): Promise<{
  title: string;
  customers: ParsedSheetCustomer[];
  payments: ParsedSheetPayment[];
  invalidRows: string[];
}> {
  const gw = await createLiveGateway();
  const meta = await gw.getSpreadsheetMeta();
  if (!meta.sheetTitles.includes('Customer Master')) {
    throw new Error('Spreadsheet does not contain a "Customer Master" tab yet.');
  }

  const custRaw = await gw.getValues(`${quoteTab('Customer Master')}!A1:Q`);
  const payRaw = meta.sheetTitles.includes('Payment History')
    ? await gw.getValues(`${quoteTab('Payment History')}!A1:P`)
    : [];

  const invalidRows: string[] = [];
  const customers: ParsedSheetCustomer[] = [];
  const payments: ParsedSheetPayment[] = [];

  for (let i = 1; i < custRaw.length; i++) {
    const r = custRaw[i];
    if (!r || r.every((c) => !String(c || '').trim())) continue;
    const customerCode = String(r[1] || '').trim();
    const name = String(r[2] || '').trim();
    const cableRupees = Number(r[7] || 0);
    const internetRupees = Number(r[9] || 0);
    const openingRupees = Number(r[11] || 0);

    if (!customerCode || !name || !Number.isFinite(cableRupees) || cableRupees < 0 || !Number.isFinite(internetRupees) || internetRupees < 0) {
      invalidRows.push(`Customer Master row ${i + 1}: invalid code, name, or negative charge`);
      continue;
    }

    const statusRaw = String(r[12] || 'ACTIVE').trim().toUpperCase();
    const status = ['ACTIVE', 'INACTIVE', 'SUSPENDED', 'DISCONNECTED'].includes(statusRaw) ? statusRaw : 'ACTIVE';

    customers.push({
      sheetId: Number(r[0]) || 0,
      customerCode,
      name,
      mobile: String(r[3] || 'Not Provided').trim() || 'Not Provided',
      address: String(r[4] || 'Address Not Provided').trim() || 'Address Not Provided',
      area: String(r[5] || 'General').trim() || 'General',
      cableEnabled: String(r[6] || '').trim().toUpperCase() === 'YES' || cableRupees > 0,
      cableChargePaise: Math.round(cableRupees * 100),
      internetEnabled: String(r[8] || '').trim().toUpperCase() === 'YES' || internetRupees > 0,
      internetChargePaise: Math.round(internetRupees * 100),
      openingBalancePaise: Math.max(0, Math.round((Number.isFinite(openingRupees) ? openingRupees : 0) * 100)),
      status,
      registrationDate: parseDdMmYyyyToDate(r[13]) || new Date(),
      lastPaymentDate: parseDdMmYyyyToDate(r[14]),
      nextPaymentDueDate: parseDdMmYyyyToDate(r[15]),
    });
  }

  for (let i = 1; i < payRaw.length; i++) {
    const r = payRaw[i];
    if (!r || r.every((c) => !String(c || '').trim())) continue;
    const transactionId = String(r[1] || '').trim();
    const receiptNumber = String(r[2] || '').trim();
    const customerCode = String(r[4] || '').trim();
    const customerName = String(r[5] || '').trim();
    const amountRupees = Number(r[8] || 0);
    const methodRaw = String(r[9] || 'CASH').trim().toUpperCase();

    if (!transactionId || !receiptNumber || !customerCode || !Number.isFinite(amountRupees) || amountRupees <= 0) {
      invalidRows.push(`Payment History row ${i + 1}: missing receipt/transaction/customerCode or invalid amount`);
      continue;
    }

    const parsedDate = parseDdMmYyyyToDate(r[6]) || new Date();
    const accountingMonth = /^\d{4}-\d{2}$/.test(String(r[7] || '').trim())
      ? String(r[7]).trim()
      : getISTParts(parsedDate).yearMonth;

    payments.push({
      sheetPaymentId: Number(r[0]) || 0,
      transactionId,
      receiptNumber,
      customerCode,
      customerName,
      paymentDate: parsedDate,
      accountingMonth,
      amountPaise: Math.round(amountRupees * 100),
      method: methodRaw === 'UPI' ? 'UPI' : 'CASH',
      upiReference: String(r[10] || '').trim() || null,
      status: String(r[11] || 'CONFIRMED').trim().toUpperCase(),
      collectedByName: String(r[12] || '').trim(),
      reversalStatus: String(r[14] || 'NONE').trim().toUpperCase(),
      reason: String(r[15] || '').trim(),
    });
  }

  return { title: meta.title, customers, payments, invalidRows };
}

export async function previewGoogleSheetsRecovery(): Promise<RecoveryPreviewResult> {
  const cfg = getGoogleSheetsConfigStatus();
  if (!cfg.configured) {
    throw new Error('Google Sheets credentials are not configured on the server.');
  }

  const parsed = await parseBackupFromSheets();
  const prisma = getPrisma();

  const [dbCustomers, dbPayments] = await Promise.all([
    prisma.customer.findMany({ select: { customerCode: true } }),
    prisma.payment.findMany({ select: { receiptNumber: true, transactionId: true } }),
  ]);

  const existingCodes = new Set(dbCustomers.map((c) => c.customerCode.toUpperCase()));
  const existingReceipts = new Set(dbPayments.map((p) => p.receiptNumber));
  const existingTxns = new Set(dbPayments.map((p) => p.transactionId));

  const missingCustomers = parsed.customers.filter((c) => !existingCodes.has(c.customerCode.toUpperCase()));
  const missingPayments = parsed.payments.filter(
    (p) => !existingReceipts.has(p.receiptNumber) && !existingTxns.has(p.transactionId)
  );

  const warnings: string[] = [...parsed.invalidRows.slice(0, 10)];
  if (parsed.customers.length === 0) {
    warnings.push('Google Sheets Customer Master returned 0 customer rows. Recovery is blocked for empty sheets.');
  }

  return {
    checkedAt: formatDateTimeIST(new Date()),
    spreadsheetTitle: parsed.title,
    customersInSheet: parsed.customers.length,
    paymentsInSheet: parsed.payments.length,
    missingCustomersCount: missingCustomers.length,
    missingPaymentsCount: missingPayments.length,
    skippedExistingCustomersCount: parsed.customers.length - missingCustomers.length,
    skippedExistingPaymentsCount: parsed.payments.length - missingPayments.length,
    invalidRowsCount: parsed.invalidRows.length,
    warnings,
    sampleMissingCustomers: missingCustomers.slice(0, 10).map((c) => ({
      customerCode: c.customerCode,
      name: c.name,
      mobile: c.mobile,
      area: c.area,
      totalMonthlyRupees: (c.cableChargePaise + c.internetChargePaise) / 100,
    })),
    sampleMissingPayments: missingPayments.slice(0, 10).map((p) => ({
      receiptNumber: p.receiptNumber,
      customerName: p.customerName,
      amountRupees: p.amountPaise / 100,
      method: p.method,
      accountingMonth: p.accountingMonth,
    })),
  };
}

export async function applyGoogleSheetsRecovery(params: {
  confirmPhrase: string;
  actorId: number;
  ipAddress?: string | null;
}) {
  if (params.confirmPhrase !== 'RESTORE FROM GOOGLE SHEETS') {
    throw new Error('Confirmation phrase mismatch. Type "RESTORE FROM GOOGLE SHEETS" exactly to proceed.');
  }

  const parsed = await parseBackupFromSheets();
  if (parsed.customers.length === 0 && parsed.payments.length === 0) {
    throw new Error('Google Sheets backup contains no valid customer or payment rows to restore.');
  }

  // Always take a pre-recovery database snapshot first
  try {
    await createDatabaseBackup(params.actorId, 'Pre-recovery safety backup before Google Sheets recovery');
  } catch (err) {
    console.warn('[GoogleSheets Recovery] Pre-recovery snapshot skipped:', sanitizeErrorMessage(err));
  }

  const prisma = getPrisma();
  const [dbCustomers, dbPayments, users] = await Promise.all([
    prisma.customer.findMany({ select: { id: true, customerCode: true } }),
    prisma.payment.findMany({ select: { receiptNumber: true, transactionId: true } }),
    prisma.user.findMany({ select: { id: true, fullName: true } }),
  ]);

  const codeToCustId = new Map(dbCustomers.map((c) => [c.customerCode.toUpperCase(), c.id]));
  const existingReceipts = new Set(dbPayments.map((p) => p.receiptNumber));
  const existingTxns = new Set(dbPayments.map((p) => p.transactionId));
  const userByName = new Map(users.map((u) => [u.fullName.toLowerCase(), u.id]));
  const fallbackUserId = params.actorId;
  const currMonth = getISTParts().yearMonth;

  let restoredCustomers = 0;
  let restoredPayments = 0;

  await prisma.$transaction(async (tx) => {
    for (const c of parsed.customers) {
      const key = c.customerCode.toUpperCase();
      if (codeToCustId.has(key)) {
        // Never overwrite existing or newer database records!
        continue;
      }

      const created = await tx.customer.create({
        data: {
          customerCode: c.customerCode,
          name: c.name,
          mobile: c.mobile,
          address: c.address,
          area: c.area,
          status: c.status,
          registrationDate: c.registrationDate,
          cableEnabled: c.cableEnabled,
          cableChargePaise: c.cableChargePaise,
          internetEnabled: c.internetEnabled,
          internetChargePaise: c.internetChargePaise,
          openingBalancePaise: c.openingBalancePaise,
          lastPaymentDate: c.lastPaymentDate,
          nextPaymentDueDate: c.nextPaymentDueDate,
        },
      });
      codeToCustId.set(key, created.id);
      await ensureMonthlyInvoiceForCustomer(tx, created.id, currMonth);
      restoredCustomers++;
    }

    for (const p of parsed.payments) {
      if (existingReceipts.has(p.receiptNumber) || existingTxns.has(p.transactionId)) {
        continue;
      }
      const customerId = codeToCustId.get(p.customerCode.toUpperCase());
      if (!customerId) continue;

      const collectorId = userByName.get(p.collectedByName.toLowerCase()) || fallbackUserId;
      const inv = await ensureMonthlyInvoiceForCustomer(tx, customerId, p.accountingMonth);

      const createdPay = await tx.payment.create({
        data: {
          transactionId: p.transactionId,
          receiptNumber: p.receiptNumber,
          idempotencyKey: `SHEET-RESTORE-${p.transactionId}`,
          customerId,
          collectedById: collectorId,
          accountingMonth: p.accountingMonth,
          amountPaise: p.amountPaise,
          method: p.method,
          upiReference: p.upiReference,
          paymentDate: p.paymentDate,
          status: p.status,
          reversalStatus: p.reversalStatus,
          reversalReason: p.reason || null,
        },
      });

      if (p.status === 'CONFIRMED' || p.status === 'FLAGGED') {
        const alloc = Math.min(p.amountPaise, inv.remainingDuePaise);
        if (alloc > 0) {
          await tx.paymentAllocation.create({
            data: {
              paymentId: createdPay.id,
              invoiceId: inv.id,
              allocatedAmountPaise: alloc,
            },
          });
          const newPaid = inv.paidAmountPaise + alloc;
          const newRem = Math.max(0, inv.remainingDuePaise - alloc);
          await tx.invoice.update({
            where: { id: inv.id },
            data: {
              paidAmountPaise: newPaid,
              remainingDuePaise: newRem,
              status: computeInvoiceStatus(newRem, newPaid, inv.creditAppliedPaise, inv.dueDate),
            },
          });
        }
        await tx.customer.update({
          where: { id: customerId },
          data: {
            lastPaymentDate: p.paymentDate,
            nextPaymentDueDate: addISTCalendarDays(p.paymentDate, 30),
          },
        });
      }

      existingReceipts.add(p.receiptNumber);
      existingTxns.add(p.transactionId);
      restoredPayments++;
    }

    await writeAuditLog(
      {
        userId: params.actorId,
        userRole: 'OWNER',
        actionType: 'GOOGLE_SHEETS_RECOVERY_APPLIED',
        entityType: 'Database',
        entityId: 'GOOGLE_SHEETS_RESTORE',
        newData: { restoredCustomers, restoredPayments },
        reason: 'Owner-confirmed recovery of missing records from Google Sheets backup',
        ipAddress: params.ipAddress,
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );

    await createNotification(
      {
        targetRole: 'OWNER',
        title: 'Google Sheets Recovery Completed',
        message: `Restored ${restoredCustomers} missing customer(s) and ${restoredPayments} historical payment(s) without overwriting existing DB records.`,
        category: 'BACKUP',
        linkPath: '/owner/backup',
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );
  }, { maxWait: 10000, timeout: 60000 });

  return {
    restoredCustomers,
    restoredPayments,
    skippedExistingCustomers: parsed.customers.length - restoredCustomers,
    skippedExistingPayments: parsed.payments.length - restoredPayments,
  };
}
