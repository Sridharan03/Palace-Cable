import crypto from 'crypto';
import {
  type FunctionDeclaration,
  GoogleGenAI,
  Type,
  type Content,
  type Part,
} from '@google/genai';
import { getPrisma } from '../db.ts';
import { createNotification, writeAuditLog } from '../audit.ts';
import type { AuthenticatedUser } from '../auth.ts';
import {
  formatDateDDMMYYYY,
  formatDateTimeIST,
  formatMonthLabel,
  getISTParts,
  istDateRangeToUTC,
  rupeesToPaise,
} from '../../shared/date.ts';
import {
  applyAccountAdjustmentTx,
  ensureMonthlyInvoiceForCustomer,
  flagOrCorrectOrVoidPaymentTx,
  generateMonthlyInvoicesForAllActive,
  getCustomerCurrentBalance,
  recordPaymentTx,
} from './ledgerService.ts';
import {
  approveMonthEndClosing,
  finalizeMonthEndClosing,
  prepareMonthEndClosing,
} from './closingService.ts';
import { createSQLiteBackup } from './backupService.ts';
import {
  ALLOWED_WHATSAPP_TEMPLATES,
  getWhatsAppEnvStatus,
  recordCustomerConsentChange,
  sendBillReminders,
  sendMonthlyPdfBillToCustomer,
  sendOutageAlert,
  sendRenewalReminders,
  sendWhatsAppTemplate,
  sendWhatsAppText,
  triggerNewConnectionWhatsApp,
  triggerPaymentReceiptWhatsApp,
} from './whatsappService.ts';

function getAIClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured in server secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export interface AgentActionRecord {
  tool: string;
  label: string;
  ok: boolean;
  summary: string;
  route?: string;
}

export interface AgentChatMessage {
  role: 'user' | 'model';
  text: string;
}

const OWNER_ONLY_TOOLS = new Set([
  'get_monthly_accounts_report',
  'get_worker_collection_report',
  'get_whatsapp_and_renewals_report',
  'get_closing_audit_and_backup_report',
  'create_customer',
  'update_customer',
  'change_customer_status',
  'generate_monthly_bills',
  'apply_account_adjustment',
  'manage_payment_action',
  'manage_service_plan',
  'prepare_or_approve_closing',
  'send_bulk_whatsapp',
  'reply_whatsapp_ticket',
  'update_business_settings',
  'send_team_announcement',
  'create_database_backup',
]);

const TOOL_DECLARATIONS: Array<FunctionDeclaration & { ownerOnly?: boolean }> = [
  {
    name: 'get_dashboard_summary',
    description:
      'Get live dashboard KPIs from SQLite: total/active/inactive customers, cable/internet counts, monthly billing value, today and month collections (Cash vs UPI), outstanding balance, and pending approvals.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'search_customers',
    description:
      'Search customers in SQLite by name, customerCode (e.g. CN-0001), setTopBoxNo, phone, area (Main, SPN, AKS, NN), or status (ACTIVE, INACTIVE, DISCONNECTED, SUSPENDED).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING, description: 'Search text for name, customer code, box number, or mobile.' },
        area: { type: Type.STRING, description: 'Filter by area/zone or ALL.' },
        status: { type: Type.STRING, description: 'ACTIVE, INACTIVE, DISCONNECTED, SUSPENDED, or ALL.' },
        limit: { type: Type.NUMBER, description: 'Max rows to return (default 15, max 50).' },
      },
    },
  },
  {
    name: 'get_customer_details',
    description:
      'Get full details, balance, invoice, recent payments, and credits for a specific customer using customerId, customerCode, or exact/partial name.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        customerId: { type: Type.NUMBER, description: 'Numeric customer database ID.' },
        customerCode: { type: Type.STRING, description: 'Customer code like CN-0001.' },
        name: { type: Type.STRING, description: 'Customer name to match if ID/code is unknown.' },
      },
    },
  },
  {
    name: 'get_outstanding_dues',
    description:
      'List customers with unpaid, partial, or overdue balances for a given accounting month (YYYY-MM).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        accountingMonth: { type: Type.STRING, description: 'Month in YYYY-MM format (defaults to current IST month).' },
        area: { type: Type.STRING, description: 'Area filter (Main, SPN, AKS, NN, or ALL).' },
        limit: { type: Type.NUMBER, description: 'Max rows to return (default 20, max 50).' },
      },
    },
  },
  {
    name: 'get_payments_list',
    description:
      'List payment receipts filtered by accountingMonth (YYYY-MM), date (YYYY-MM-DD), method (CASH or UPI), or customerId. Workers see their own collections.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        accountingMonth: { type: Type.STRING, description: 'YYYY-MM filter.' },
        date: { type: Type.STRING, description: 'YYYY-MM-DD IST date filter.' },
        method: { type: Type.STRING, description: 'CASH, UPI, or ALL.' },
        customerId: { type: Type.NUMBER, description: 'Filter by customerId.' },
        limit: { type: Type.NUMBER, description: 'Max rows (default 20, max 50).' },
      },
    },
  },
  {
    name: 'get_service_plans',
    description: 'List all Cable TV and Internet Broadband service plans and their monthly rates.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'get_support_tickets',
    description: 'List customer complaints and support tickets (from WhatsApp or manual entries).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        status: { type: Type.STRING, description: 'OPEN, IN_PROGRESS, RESOLVED, CLOSED, or ALL.' },
        limit: { type: Type.NUMBER, description: 'Max rows (default 15).' },
      },
    },
  },
  {
    name: 'get_business_settings',
    description:
      'Read business settings (name, address, contact number, business WhatsApp number, billing/due day, default charges) and WhatsApp server env readiness.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: 'get_area_breakdown_report',
    description:
      'Generate an area/zone-wise report from Prisma showing customer counts (active/inactive), billed totals, collected totals, outstanding dues, and collection rate per area (e.g. Main, SPN, AKS, NN).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        accountingMonth: { type: Type.STRING, description: 'Month in YYYY-MM format (defaults to current IST month).' },
      },
    },
  },
  {
    name: 'get_monthly_accounts_report',
    ownerOnly: true,
    description:
      'Owner only: Generate the full monthly accounts ledger summary from Prisma (opening balance, cable vs internet billing, adjustments, total payable, total paid, remaining due, credit balance, and invoice status counts) for any YYYY-MM month.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        accountingMonth: { type: Type.STRING, description: 'Month in YYYY-MM format (defaults to current IST month).' },
      },
    },
  },
  {
    name: 'get_worker_collection_report',
    ownerOnly: true,
    description:
      'Owner only: Report field worker collection performance (today/week/month Cash vs UPI totals, transaction counts, unique customers served), daily collection sessions, and pending correction requests.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        accountingMonth: { type: Type.STRING, description: 'Month in YYYY-MM format (defaults to current IST month).' },
      },
    },
  },
  {
    name: 'get_whatsapp_and_renewals_report',
    ownerOnly: true,
    description:
      'Owner only: Check upcoming internet plan renewals within N days and report WhatsApp message delivery statistics (SENT, DELIVERED, READ, FAILED, SKIPPED) and recent logs from Prisma.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        daysAhead: { type: Type.NUMBER, description: 'Lookahead days for upcoming renewals (default 15).' },
        logLimit: { type: Type.NUMBER, description: 'Recent WhatsApp message logs to include (default 10, max 30).' },
      },
    },
  },
  {
    name: 'get_closing_audit_and_backup_report',
    ownerOnly: true,
    description:
      'Owner only: Report month-end closing history, recent audit trail events, and recent SQLite database backup records from Prisma.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        auditLimit: { type: Type.NUMBER, description: 'Number of recent audit logs (default 12, max 30).' },
      },
    },
  },
  {
    name: 'navigate_to_page',
    description:
      'Return a navigation route path inside CableNet Manager so the user gets an instant button to open that page (or navigate directly). Examples: /owner/dashboard, /owner/customers, /owner/customers/12, /owner/customers/import, /owner/payments, /owner/monthly-accounts, /owner/outstanding, /owner/closing, /owner/whatsapp, /owner/backup, /owner/settings, /worker/dashboard, /worker/pending, /worker/collect.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        path: { type: Type.STRING, description: 'Target frontend route path starting with /.' },
        label: { type: Type.STRING, description: 'Button label for the user.' },
      },
      required: ['path'],
    },
  },
  {
    name: 'record_payment',
    description:
      'Record a real Cash or UPI payment collection for a customer in SQLite, automatically updating invoice balance, daily collection session, audit log, and triggering WhatsApp receipt if enabled.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        customerId: { type: Type.NUMBER, description: 'Customer ID.' },
        customerCode: { type: Type.STRING, description: 'Customer code like CN-0001 if customerId not provided.' },
        amountRupees: { type: Type.NUMBER, description: 'Payment amount in INR rupees (> 0).' },
        method: { type: Type.STRING, description: 'CASH or UPI.' },
        upiReference: { type: Type.STRING, description: 'Optional UPI reference / GPay transaction ID.' },
        remarks: { type: Type.STRING, description: 'Optional payment note.' },
      },
      required: ['amountRupees', 'method'],
    },
  },
  {
    name: 'create_support_ticket',
    description: 'Create a customer complaint or support ticket.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        customerId: { type: Type.NUMBER, description: 'Optional matched customer ID.' },
        customerName: { type: Type.STRING, description: 'Customer name.' },
        phone: { type: Type.STRING, description: 'Customer phone number.' },
        subject: { type: Type.STRING, description: 'Short summary of issue.' },
        description: { type: Type.STRING, description: 'Detailed description of complaint.' },
        category: { type: Type.STRING, description: 'NO_SIGNAL, BILLING, SLOW_INTERNET, BOX_ISSUE, or GENERAL.' },
        priority: { type: Type.STRING, description: 'NORMAL or HIGH.' },
      },
      required: ['customerName', 'phone', 'subject', 'description'],
    },
  },
  {
    name: 'update_support_ticket_status',
    description: 'Update status and optional resolution note on a support ticket.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        ticketId: { type: Type.NUMBER, description: 'Support ticket numeric ID.' },
        status: { type: Type.STRING, description: 'OPEN, IN_PROGRESS, RESOLVED, or CLOSED.' },
        resolutionNote: { type: Type.STRING, description: 'Optional note describing how it was resolved.' },
      },
      required: ['ticketId', 'status'],
    },
  },
  {
    name: 'send_whatsapp_template',
    description:
      'Send an approved WhatsApp template message to a customer. Workers can send payment_receipt, payment_reminder, or monthly_bill; Owner can also send new_connection, renewal_reminder, or service_alert.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        phone: { type: Type.STRING, description: 'Customer phone number.' },
        templateName: {
          type: Type.STRING,
          description: 'One of: payment_receipt, monthly_bill, payment_reminder, new_connection, renewal_reminder, service_alert.',
        },
        parameters: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Template body variable strings in order.',
        },
        customerId: { type: Type.NUMBER, description: 'Optional customerId for opt-in check and message log linking.' },
      },
      required: ['phone', 'templateName'],
    },
  },
  // OWNER ONLY TOOLS
  {
    name: 'create_customer',
    ownerOnly: true,
    description: 'Owner only: Create a new subscriber in SQLite and generate their current-month bill.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING, description: 'Customer full name.' },
        mobile: { type: Type.STRING, description: 'Mobile number or Not Provided.' },
        area: { type: Type.STRING, description: 'Area/zone such as Main, SPN, AKS, NN.' },
        address: { type: Type.STRING, description: 'Customer address.' },
        setTopBoxNo: { type: Type.STRING, description: 'Cable Set-Top Box number.' },
        cableEnabled: { type: Type.BOOLEAN, description: 'Whether Cable TV is active.' },
        cableChargeRupees: { type: Type.NUMBER, description: 'Monthly cable charge in INR.' },
        internetEnabled: { type: Type.BOOLEAN, description: 'Whether Broadband Internet is active.' },
        internetChargeRupees: { type: Type.NUMBER, description: 'Monthly internet charge in INR.' },
        internetPlanName: { type: Type.STRING, description: 'Optional internet plan name.' },
        openingBalanceRupees: { type: Type.NUMBER, description: 'Opening balance in INR (default 0).' },
        remarks: { type: Type.STRING, description: 'Optional remarks.' },
        whatsappConsent: {
          type: Type.BOOLEAN,
          description: 'Explicit opt-in for WhatsApp alerts (default false — set true only when customer explicitly opted in).',
        },
      },
      required: ['name', 'area'],
    },
  },
  {
    name: 'update_customer',
    ownerOnly: true,
    description: 'Owner only: Update an existing customer profile, box number, phone, area, remarks, charges, or WhatsApp consent.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        customerId: { type: Type.NUMBER, description: 'Customer ID to update.' },
        name: { type: Type.STRING },
        mobile: { type: Type.STRING },
        area: { type: Type.STRING },
        address: { type: Type.STRING },
        setTopBoxNo: { type: Type.STRING },
        cableEnabled: { type: Type.BOOLEAN },
        cableChargeRupees: { type: Type.NUMBER },
        internetEnabled: { type: Type.BOOLEAN },
        internetChargeRupees: { type: Type.NUMBER },
        internetPlanName: { type: Type.STRING },
        remarks: { type: Type.STRING },
        whatsappConsent: { type: Type.BOOLEAN },
      },
      required: ['customerId'],
    },
  },
  {
    name: 'change_customer_status',
    ownerOnly: true,
    description: 'Owner only: Change a customer status to ACTIVE, INACTIVE, SUSPENDED, or DISCONNECTED.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        customerId: { type: Type.NUMBER },
        status: { type: Type.STRING, description: 'ACTIVE, INACTIVE, SUSPENDED, or DISCONNECTED.' },
      },
      required: ['customerId', 'status'],
    },
  },
  {
    name: 'generate_monthly_bills',
    ownerOnly: true,
    description: 'Owner only: Generate monthly invoices for all active customers for a given month (YYYY-MM).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        accountingMonth: { type: Type.STRING, description: 'Month in YYYY-MM format (defaults to current IST month).' },
      },
    },
  },
  {
    name: 'apply_account_adjustment',
    ownerOnly: true,
    description: 'Owner only: Apply a CHARGE, DISCOUNT, CREDIT, or CORRECTION adjustment to a customer monthly ledger.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        customerId: { type: Type.NUMBER },
        accountingMonth: { type: Type.STRING, description: 'YYYY-MM (defaults to current IST month).' },
        adjustmentType: { type: Type.STRING, description: 'CHARGE, DISCOUNT, CREDIT, or CORRECTION.' },
        amountRupees: { type: Type.NUMBER, description: 'Adjustment amount in rupees.' },
        reason: { type: Type.STRING, description: 'Clear audit reason.' },
      },
      required: ['customerId', 'adjustmentType', 'amountRupees', 'reason'],
    },
  },
  {
    name: 'manage_payment_action',
    ownerOnly: true,
    description: 'Owner only: FLAG, UNFLAG, VOID, or CORRECT an existing payment receipt with an audit reason.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        paymentId: { type: Type.NUMBER },
        action: { type: Type.STRING, description: 'FLAG, UNFLAG, VOID, or CORRECT.' },
        reason: { type: Type.STRING },
        newAmountRupees: { type: Type.NUMBER, description: 'Required when action is CORRECT.' },
        newMethod: { type: Type.STRING, description: 'CASH or UPI when action is CORRECT.' },
      },
      required: ['paymentId', 'action', 'reason'],
    },
  },
  {
    name: 'manage_service_plan',
    ownerOnly: true,
    description: 'Owner only: Create a new Cable/Internet plan or toggle an existing plan active/inactive.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        operation: { type: Type.STRING, description: 'CREATE or TOGGLE.' },
        planId: { type: Type.NUMBER, description: 'Required for TOGGLE.' },
        serviceType: { type: Type.STRING, description: 'CABLE or INTERNET (for CREATE).' },
        name: { type: Type.STRING, description: 'Plan name (for CREATE).' },
        speed: { type: Type.STRING, description: 'Optional speed label e.g. 50 Mbps.' },
        monthlyPriceRupees: { type: Type.NUMBER, description: 'Monthly price in INR (for CREATE).' },
        description: { type: Type.STRING },
      },
      required: ['operation'],
    },
  },
  {
    name: 'prepare_or_approve_closing',
    ownerOnly: true,
    description: 'Owner only: Run month-end closing workflow step (PREPARE, APPROVE, or FINALIZE) for YYYY-MM.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        accountingMonth: { type: Type.STRING, description: 'YYYY-MM (defaults to current IST month).' },
        step: { type: Type.STRING, description: 'PREPARE, APPROVE, or FINALIZE.' },
      },
      required: ['step'],
    },
  },
  {
    name: 'send_bulk_whatsapp',
    ownerOnly: true,
    description:
      'Owner only: Send bulk WhatsApp notifications (BILL_REMINDERS, RENEWAL_REMINDERS, or OUTAGE_ALERT) via Meta Cloud API.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        campaignType: { type: Type.STRING, description: 'BILL_REMINDERS, RENEWAL_REMINDERS, or OUTAGE_ALERT.' },
        accountingMonth: { type: Type.STRING, description: 'For BILL_REMINDERS (YYYY-MM).' },
        templateName: { type: Type.STRING, description: 'monthly_bill or payment_reminder.' },
        daysAhead: { type: Type.NUMBER, description: 'For RENEWAL_REMINDERS (default 7).' },
        service: { type: Type.STRING, description: 'For OUTAGE_ALERT: CABLE, INTERNET, or BOTH.' },
        area: { type: Type.STRING, description: 'For OUTAGE_ALERT: Main, SPN, AKS, NN, or ALL.' },
        expectedUpdate: { type: Type.STRING, description: 'For OUTAGE_ALERT: message describing restoration ETA.' },
      },
      required: ['campaignType'],
    },
  },
  {
    name: 'reply_whatsapp_ticket',
    ownerOnly: true,
    description: 'Owner only: Send a WhatsApp reply to a customer complaint ticket and optionally mark it IN_PROGRESS or RESOLVED.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        ticketId: { type: Type.NUMBER },
        message: { type: Type.STRING },
        status: { type: Type.STRING, description: 'IN_PROGRESS or RESOLVED.' },
      },
      required: ['ticketId', 'message'],
    },
  },
  {
    name: 'update_business_settings',
    ownerOnly: true,
    description: 'Owner only: Update business name, address, contact number, business WhatsApp number, billing day, or due day.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        businessName: { type: Type.STRING },
        businessAddress: { type: Type.STRING },
        contactNumber: { type: Type.STRING },
        whatsappBusinessNumber: { type: Type.STRING },
        monthlyBillingDay: { type: Type.NUMBER },
        paymentDueDay: { type: Type.NUMBER },
      },
    },
  },
  {
    name: 'send_team_announcement',
    ownerOnly: true,
    description: 'Owner only: Broadcast an in-app announcement notification to workers or all staff.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: { type: Type.STRING },
        message: { type: Type.STRING },
        targetRole: { type: Type.STRING, description: 'WORKER, OWNER, or ALL (default WORKER).' },
      },
      required: ['title', 'message'],
    },
  },
  {
    name: 'create_database_backup',
    ownerOnly: true,
    description: 'Owner only: Create a safe SQLite online backup snapshot on disk with SHA-256 verification.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        notes: { type: Type.STRING, description: 'Optional backup description note.' },
      },
    },
  },
];

async function executeAgentTool(
  name: string,
  args: Record<string, unknown>,
  user: AuthenticatedUser,
  ipAddress: string | undefined,
  actionsTaken: AgentActionRecord[],
  suggestedRoutes: string[]
): Promise<Record<string, unknown>> {
  const prisma = getPrisma();
  const ist = getISTParts();

  if (OWNER_ONLY_TOOLS.has(name) && user.role !== 'OWNER') {
    const msg = `Permission denied: "${name}" requires Owner access. Your role is ${user.role}.`;
    actionsTaken.push({ tool: name, label: name.replace(/_/g, ' '), ok: false, summary: msg });
    return { error: msg };
  }

  try {
    switch (name) {
      case 'get_dashboard_summary': {
        const currMonth = ist.yearMonth;
        const { start: todayStart, end: todayEnd } = istDateRangeToUTC(ist.isoDate);
        if (user.role === 'OWNER') {
          const [customers, currInvoices, todayPayments, monthPayments, pendingClosings, openTickets] =
            await Promise.all([
              prisma.customer.findMany({ where: { isDeleted: false }, select: { status: true, cableEnabled: true, internetEnabled: true } }),
              prisma.invoice.findMany({ where: { accountingMonth: currMonth }, select: { currentBillPaise: true, remainingDuePaise: true } }),
              prisma.payment.findMany({ where: { paymentDate: { gte: todayStart, lte: todayEnd }, status: { in: ['CONFIRMED', 'FLAGGED'] } }, select: { amountPaise: true, method: true } }),
              prisma.payment.findMany({ where: { accountingMonth: currMonth, status: { in: ['CONFIRMED', 'FLAGGED'] } }, select: { amountPaise: true, method: true } }),
              prisma.monthlyClosing.count({ where: { status: { in: ['DRAFT', 'READY_FOR_APPROVAL', 'APPROVED'] } } }),
              prisma.supportTicket.count({ where: { status: { in: ['OPEN', 'IN_PROGRESS'] } } }),
            ]);

          const res = {
            accountingMonth: currMonth,
            totalCustomers: customers.length,
            activeCustomers: customers.filter((c) => c.status === 'ACTIVE').length,
            inactiveOrDisconnected: customers.filter((c) => c.status !== 'ACTIVE').length,
            cableConnections: customers.filter((c) => c.status === 'ACTIVE' && c.cableEnabled).length,
            internetConnections: customers.filter((c) => c.status === 'ACTIVE' && c.internetEnabled).length,
            monthlyBillingRupees: Math.round(currInvoices.reduce((s, i) => s + i.currentBillPaise, 0) / 100),
            totalOutstandingRupees: Math.round(currInvoices.reduce((s, i) => s + i.remainingDuePaise, 0) / 100),
            todayCollectionsRupees: Math.round(todayPayments.reduce((s, p) => s + p.amountPaise, 0) / 100),
            todayCashRupees: Math.round(todayPayments.filter((p) => p.method === 'CASH').reduce((s, p) => s + p.amountPaise, 0) / 100),
            todayUpiRupees: Math.round(todayPayments.filter((p) => p.method === 'UPI').reduce((s, p) => s + p.amountPaise, 0) / 100),
            monthCollectionsRupees: Math.round(monthPayments.reduce((s, p) => s + p.amountPaise, 0) / 100),
            pendingClosingsCount: pendingClosings,
            openSupportTickets: openTickets,
          };
          actionsTaken.push({ tool: name, label: 'Checked live dashboard summary', ok: true, summary: `₹${res.todayCollectionsRupees} today, ₹${res.totalOutstandingRupees} due` });
          return res;
        } else {
          const [todayPayments, monthPayments, pendingCount] = await Promise.all([
            prisma.payment.findMany({
              where: { collectedById: user.id, paymentDate: { gte: todayStart, lte: todayEnd }, status: { in: ['CONFIRMED', 'FLAGGED'] } },
              select: { amountPaise: true, method: true },
            }),
            prisma.payment.findMany({
              where: { collectedById: user.id, accountingMonth: currMonth, status: { in: ['CONFIRMED', 'FLAGGED'] } },
              select: { amountPaise: true },
            }),
            prisma.invoice.count({
              where: { accountingMonth: currMonth, remainingDuePaise: { gt: 0 }, customer: { isDeleted: false, status: 'ACTIVE' } },
            }),
          ]);
          const res = {
            worker: user.fullName,
            accountingMonth: currMonth,
            todayCollectionsRupees: Math.round(todayPayments.reduce((s, p) => s + p.amountPaise, 0) / 100),
            todayCashRupees: Math.round(todayPayments.filter((p) => p.method === 'CASH').reduce((s, p) => s + p.amountPaise, 0) / 100),
            todayUpiRupees: Math.round(todayPayments.filter((p) => p.method === 'UPI').reduce((s, p) => s + p.amountPaise, 0) / 100),
            todayTransactions: todayPayments.length,
            monthCollectionsRupees: Math.round(monthPayments.reduce((s, p) => s + p.amountPaise, 0) / 100),
            pendingCustomersCount: pendingCount,
          };
          actionsTaken.push({ tool: name, label: 'Checked worker summary', ok: true, summary: `₹${res.todayCollectionsRupees} today, ${pendingCount} pending` });
          return res;
        }
      }

      case 'search_customers': {
        const q = String(args.query || '').trim();
        const area = String(args.area || 'ALL');
        const status = String(args.status || 'ALL');
        const limit = Math.min(50, Math.max(1, Number(args.limit || 15)));

        const where: Record<string, unknown> = { isDeleted: false };
        if (area !== 'ALL') where.area = area;
        if (status !== 'ALL') where.status = status;
        if (q) {
          where.OR = [
            { name: { contains: q } },
            { customerCode: { contains: q } },
            { setTopBoxNo: { contains: q } },
            { cableConnectionNo: { contains: q } },
            { mobile: { contains: q } },
            { area: { contains: q } },
          ];
        }

        const customers = await prisma.customer.findMany({
          where,
          orderBy: { customerCode: 'asc' },
          take: limit,
          include: {
            invoices: { where: { accountingMonth: ist.yearMonth }, take: 1 },
          },
        });

        const rows = customers.map((c) => {
          const inv = c.invoices[0];
          const monthlyRupees = Math.round(((c.cableEnabled ? c.cableChargePaise : 0) + (c.internetEnabled ? c.internetChargePaise : 0)) / 100);
          const dueRupees = Math.round((inv ? inv.remainingDuePaise : monthlyRupees * 100 + c.openingBalancePaise) / 100);
          return {
            id: c.id,
            customerCode: c.customerCode,
            name: c.name,
            mobile: c.mobile,
            area: c.area,
            setTopBoxNo: c.setTopBoxNo,
            status: c.status,
            monthlyBillRupees: monthlyRupees,
            remainingDueRupees: dueRupees,
            remarks: c.remarks,
            whatsappConsent: c.whatsappConsent,
          };
        });
        actionsTaken.push({ tool: name, label: `Searched customers (${rows.length})`, ok: true, summary: q ? `Query "${q}" -> ${rows.length} match(es)` : `${rows.length} customer(s)` });
        return { count: rows.length, customers: rows };
      }

      case 'get_customer_details': {
        let customer = null;
        if (args.customerId) {
          customer = await prisma.customer.findUnique({ where: { id: Number(args.customerId) } });
        } else if (args.customerCode) {
          customer = await prisma.customer.findUnique({ where: { customerCode: String(args.customerCode).trim().toUpperCase() } });
        } else if (args.name) {
          customer = await prisma.customer.findFirst({ where: { isDeleted: false, name: { contains: String(args.name).trim() } } });
        }
        if (!customer || customer.isDeleted) return { error: 'Customer not found' };

        const [balance, recentPayments] = await Promise.all([
          getCustomerCurrentBalance(customer.id, ist.yearMonth),
          prisma.payment.findMany({
            where: { customerId: customer.id },
            orderBy: { paymentDate: 'desc' },
            take: 8,
            include: { collectedBy: { select: { fullName: true } } },
          }),
        ]);

        const route = user.role === 'OWNER' ? `/owner/customers/${customer.id}` : `/worker/customers/${customer.id}`;
        suggestedRoutes.push(route);
        actionsTaken.push({ tool: name, label: `Viewed ${customer.name}`, ok: true, summary: `${customer.customerCode} · Due ₹${Math.round((balance?.remainingDuePaise ?? 0) / 100)}`, route });

        return {
          customer: {
            id: customer.id,
            customerCode: customer.customerCode,
            name: customer.name,
            mobile: customer.mobile,
            area: customer.area,
            address: customer.address,
            setTopBoxNo: customer.setTopBoxNo,
            status: customer.status,
            cableEnabled: customer.cableEnabled,
            cableChargeRupees: Math.round(customer.cableChargePaise / 100),
            internetEnabled: customer.internetEnabled,
            internetChargeRupees: Math.round(customer.internetChargePaise / 100),
            internetPlanName: customer.internetPlanName,
            whatsappConsent: customer.whatsappConsent,
            whatsappConsentAt: customer.whatsappConsentAt ? formatDateTimeIST(customer.whatsappConsentAt) : null,
            whatsappConsentSource: customer.whatsappConsentSource,
            whatsappConsentRevokedAt: customer.whatsappConsentRevokedAt ? formatDateTimeIST(customer.whatsappConsentRevokedAt) : null,
            remarks: customer.remarks,
          },
          currentMonthBalance: balance
            ? {
                accountingMonth: balance.accountingMonth,
                totalPayableRupees: Math.round(balance.totalPayablePaise / 100),
                paidRupees: Math.round(balance.paidAmountPaise / 100),
                creditBalanceRupees: Math.round(balance.creditBalancePaise / 100),
                remainingDueRupees: Math.round(balance.remainingDuePaise / 100),
                status: balance.status,
              }
            : null,
          recentPayments: recentPayments.map((p) => ({
            id: p.id,
            receiptNumber: p.receiptNumber,
            amountRupees: Math.round(p.amountPaise / 100),
            method: p.method,
            status: p.status,
            dateIST: formatDateTimeIST(p.paymentDate),
            collectedBy: p.collectedBy.fullName,
          })),
        };
      }

      case 'get_outstanding_dues': {
        const month = String(args.accountingMonth || ist.yearMonth);
        const area = String(args.area || 'ALL');
        const limit = Math.min(50, Math.max(1, Number(args.limit || 20)));

        const invoices = await prisma.invoice.findMany({
          where: {
            accountingMonth: month,
            remainingDuePaise: { gt: 0 },
            customer: { isDeleted: false, ...(area !== 'ALL' ? { area } : {}) },
          },
          include: { customer: true },
          orderBy: { remainingDuePaise: 'desc' },
          take: limit,
        });

        const totalDueAll = await prisma.invoice.aggregate({
          where: {
            accountingMonth: month,
            remainingDuePaise: { gt: 0 },
            customer: { isDeleted: false, ...(area !== 'ALL' ? { area } : {}) },
          },
          _sum: { remainingDuePaise: true },
          _count: { id: true },
        });

        const route = user.role === 'OWNER' ? '/owner/outstanding' : '/worker/pending';
        suggestedRoutes.push(route);
        actionsTaken.push({ tool: name, label: 'Checked outstanding dues', ok: true, summary: `${totalDueAll._count.id} customers due (₹${Math.round((totalDueAll._sum.remainingDuePaise || 0) / 100)})`, route });

        return {
          accountingMonth: month,
          area,
          totalCustomersDue: totalDueAll._count.id,
          totalOutstandingRupees: Math.round((totalDueAll._sum.remainingDuePaise || 0) / 100),
          topRecords: invoices.map((i) => ({
            customerId: i.customerId,
            customerCode: i.customer.customerCode,
            name: i.customer.name,
            mobile: i.customer.mobile,
            area: i.customer.area,
            setTopBoxNo: i.customer.setTopBoxNo,
            remainingDueRupees: Math.round(i.remainingDuePaise / 100),
            status: i.status,
          })),
        };
      }

      case 'get_payments_list': {
        const limit = Math.min(50, Math.max(1, Number(args.limit || 20)));
        const where: Record<string, unknown> = {};
        if (user.role === 'WORKER') where.collectedById = user.id;
        if (args.accountingMonth) where.accountingMonth = String(args.accountingMonth);
        if (args.method && args.method !== 'ALL') where.method = String(args.method).toUpperCase();
        if (args.customerId) where.customerId = Number(args.customerId);
        if (args.date) {
          const { start, end } = istDateRangeToUTC(String(args.date));
          where.paymentDate = { gte: start, lte: end };
        }

        const payments = await prisma.payment.findMany({
          where,
          include: {
            customer: { select: { customerCode: true, name: true, area: true } },
            collectedBy: { select: { fullName: true } },
          },
          orderBy: { paymentDate: 'desc' },
          take: limit,
        });

        actionsTaken.push({ tool: name, label: 'Listed payments', ok: true, summary: `${payments.length} payment(s) found` });
        return {
          count: payments.length,
          payments: payments.map((p) => ({
            id: p.id,
            receiptNumber: p.receiptNumber,
            customerCode: p.customer.customerCode,
            customerName: p.customer.name,
            area: p.customer.area,
            amountRupees: Math.round(p.amountPaise / 100),
            method: p.method,
            upiReference: p.upiReference,
            status: p.status,
            collectedBy: p.collectedBy.fullName,
            dateIST: formatDateTimeIST(p.paymentDate),
          })),
        };
      }

      case 'get_service_plans': {
        const plans = await prisma.servicePlan.findMany({ orderBy: [{ serviceType: 'asc' }, { monthlyPricePaise: 'asc' }] });
        actionsTaken.push({ tool: name, label: 'Fetched service plans', ok: true, summary: `${plans.length} plan(s)` });
        return {
          plans: plans.map((p) => ({
            id: p.id,
            serviceType: p.serviceType,
            name: p.name,
            speed: p.speed,
            monthlyPriceRupees: Math.round(p.monthlyPricePaise / 100),
            isActive: p.isActive,
          })),
        };
      }

      case 'get_support_tickets': {
        const status = String(args.status || 'ALL');
        const limit = Math.min(30, Math.max(1, Number(args.limit || 15)));
        const tickets = await prisma.supportTicket.findMany({
          where: status !== 'ALL' ? { status } : {},
          orderBy: { createdAt: 'desc' },
          take: limit,
        });
        actionsTaken.push({ tool: name, label: 'Checked support tickets', ok: true, summary: `${tickets.length} ticket(s)` });
        return {
          tickets: tickets.map((t) => ({
            id: t.id,
            ticketNumber: t.ticketNumber,
            customerName: t.customerName,
            phone: t.phone,
            subject: t.subject,
            category: t.category,
            priority: t.priority,
            status: t.status,
            source: t.source,
            createdAt: formatDateTimeIST(t.createdAt),
          })),
        };
      }

      case 'get_business_settings': {
        const settings = await prisma.businessSettings.findUnique({ where: { id: 1 } });
        const waEnv = getWhatsAppEnvStatus();
        actionsTaken.push({ tool: name, label: 'Read business settings', ok: true, summary: settings?.businessName || 'Loaded' });
        return {
          businessName: settings?.businessName,
          businessAddress: settings?.businessAddress,
          contactNumber: settings?.contactNumber,
          whatsappBusinessNumber: settings?.whatsappBusinessNumber,
          monthlyBillingDay: settings?.monthlyBillingDay,
          paymentDueDay: settings?.paymentDueDay,
          defaultCableChargeRupees: Math.round((settings?.defaultCableChargePaise || 0) / 100),
          defaultInternetChargeRupees: Math.round((settings?.defaultInternetChargePaise || 0) / 100),
          whatsappEnabled: settings?.whatsappEnabled,
          whatsappEnvConfigured: waEnv.isSendConfigured,
          whatsappWebhookConfigured: waEnv.isWebhookConfigured,
        };
      }

      case 'get_area_breakdown_report': {
        const month = String(args.accountingMonth || ist.yearMonth);
        const [customers, invoices] = await Promise.all([
          prisma.customer.findMany({
            where: { isDeleted: false },
            select: { id: true, area: true, status: true, cableEnabled: true, cableChargePaise: true, internetEnabled: true, internetChargePaise: true },
          }),
          prisma.invoice.findMany({
            where: { accountingMonth: month, customer: { isDeleted: false } },
            select: { customerId: true, currentBillPaise: true, totalPayablePaise: true, paidAmountPaise: true, creditAppliedPaise: true, remainingDuePaise: true },
          }),
        ]);

        const invByCustomer = new Map(invoices.map((i) => [i.customerId, i]));
        const areas = new Map<
          string,
          {
            area: string;
            totalCustomers: number;
            activeCustomers: number;
            billedPaise: number;
            collectedPaise: number;
            outstandingPaise: number;
            dueCustomers: number;
          }
        >();

        for (const c of customers) {
          const areaKey = c.area || 'Unassigned';
          const entry = areas.get(areaKey) || {
            area: areaKey,
            totalCustomers: 0,
            activeCustomers: 0,
            billedPaise: 0,
            collectedPaise: 0,
            outstandingPaise: 0,
            dueCustomers: 0,
          };
          entry.totalCustomers += 1;
          if (c.status === 'ACTIVE') entry.activeCustomers += 1;

          const inv = invByCustomer.get(c.id);
          const billed = inv
            ? inv.currentBillPaise
            : c.status === 'ACTIVE'
            ? (c.cableEnabled ? c.cableChargePaise : 0) + (c.internetEnabled ? c.internetChargePaise : 0)
            : 0;
          const collected = inv ? inv.paidAmountPaise + inv.creditAppliedPaise : 0;
          const due = inv ? inv.remainingDuePaise : billed;

          entry.billedPaise += billed;
          entry.collectedPaise += collected;
          entry.outstandingPaise += due;
          if (due > 0) entry.dueCustomers += 1;
          areas.set(areaKey, entry);
        }

        const report = Array.from(areas.values())
          .sort((a, b) => b.outstandingPaise - a.outstandingPaise)
          .map((a) => ({
            area: a.area,
            totalCustomers: a.totalCustomers,
            activeCustomers: a.activeCustomers,
            dueCustomers: a.dueCustomers,
            monthlyBillingRupees: Math.round(a.billedPaise / 100),
            collectedRupees: Math.round(a.collectedPaise / 100),
            outstandingRupees: Math.round(a.outstandingPaise / 100),
            collectionRatePercent:
              a.billedPaise > 0 ? Math.round((a.collectedPaise / a.billedPaise) * 1000) / 10 : 0,
          }));

        actionsTaken.push({ tool: name, label: `Area report (${month})`, ok: true, summary: `${report.length} area(s) analyzed` });
        return { accountingMonth: month, monthLabel: formatMonthLabel(month), areas: report };
      }

      case 'get_monthly_accounts_report': {
        const month = String(args.accountingMonth || ist.yearMonth);
        const [customers, invoices, credits] = await Promise.all([
          prisma.customer.findMany({ where: { isDeleted: false }, select: { id: true, status: true, cableEnabled: true, cableChargePaise: true, internetEnabled: true, internetChargePaise: true, openingBalancePaise: true } }),
          prisma.invoice.findMany({ where: { accountingMonth: month } }),
          prisma.customerCredit.aggregate({ where: { remainingPaise: { gt: 0 } }, _sum: { remainingPaise: true } }),
        ]);

        const invMap = new Map(invoices.map((i) => [i.customerId, i]));
        let openingPaise = 0;
        let cablePaise = 0;
        let internetPaise = 0;
        let adjustmentsPaise = 0;
        let billedPaise = 0;
        let payablePaise = 0;
        let paidPaise = 0;
        let remainingPaise = 0;
        const statusCounts: Record<string, number> = { PAID: 0, PARTIAL: 0, UNPAID: 0, OVERDUE: 0 };

        for (const c of customers) {
          const inv = invMap.get(c.id);
          const cable = inv ? inv.cableChargePaise : (c.status === 'ACTIVE' && c.cableEnabled ? c.cableChargePaise : 0);
          const internet = inv ? inv.internetChargePaise : (c.status === 'ACTIVE' && c.internetEnabled ? c.internetChargePaise : 0);
          const opening = inv ? inv.openingBalancePaise : c.openingBalancePaise;
          const adj = inv ? inv.adjustmentPaise : 0;
          const currentBill = inv ? inv.currentBillPaise : cable + internet;
          const totalPayable = inv ? inv.totalPayablePaise : opening + currentBill;
          const totalPaid = inv ? inv.paidAmountPaise + inv.creditAppliedPaise : 0;
          const due = inv ? inv.remainingDuePaise : totalPayable;

          openingPaise += opening;
          cablePaise += cable;
          internetPaise += internet;
          adjustmentsPaise += adj;
          billedPaise += currentBill;
          payablePaise += totalPayable;
          paidPaise += totalPaid;
          remainingPaise += due;

          const st = inv?.status || (due === 0 ? 'PAID' : 'UNPAID');
          statusCounts[st] = (statusCounts[st] || 0) + 1;
        }

        suggestedRoutes.push('/owner/monthly-accounts');
        actionsTaken.push({ tool: name, label: `Monthly accounts (${month})`, ok: true, summary: `Billed ₹${Math.round(billedPaise / 100)}, Due ₹${Math.round(remainingPaise / 100)}`, route: '/owner/monthly-accounts' });
        return {
          accountingMonth: month,
          monthLabel: formatMonthLabel(month),
          totalCustomers: customers.length,
          invoicesGeneratedCount: invoices.length,
          openingBalanceRupees: Math.round(openingPaise / 100),
          cableBillingRupees: Math.round(cablePaise / 100),
          internetBillingRupees: Math.round(internetPaise / 100),
          adjustmentsRupees: Math.round(adjustmentsPaise / 100),
          currentMonthBillingRupees: Math.round(billedPaise / 100),
          totalPayableRupees: Math.round(payablePaise / 100),
          totalPaidRupees: Math.round(paidPaise / 100),
          remainingDueRupees: Math.round(remainingPaise / 100),
          availableCustomerCreditRupees: Math.round((credits._sum.remainingPaise || 0) / 100),
          statusBreakdown: statusCounts,
        };
      }

      case 'get_worker_collection_report': {
        const month = String(args.accountingMonth || ist.yearMonth);
        const { start: todayStart, end: todayEnd } = istDateRangeToUTC(ist.isoDate);
        const weekStart = istDateRangeToUTC(getISTParts(new Date(Date.now() - 6 * 86400000)).isoDate).start;

        const [workers, monthPayments, sessions, pendingCorrections] = await Promise.all([
          prisma.user.findMany({
            where: { role: { name: 'WORKER' } },
            select: { id: true, username: true, fullName: true, phone: true, isActive: true, lastLoginAt: true },
          }),
          prisma.payment.findMany({
            where: { accountingMonth: month, status: { in: ['CONFIRMED', 'FLAGGED'] } },
            select: { collectedById: true, amountPaise: true, method: true, paymentDate: true, customerId: true },
          }),
          prisma.collectionSession.findMany({
            include: { worker: { select: { fullName: true } } },
            orderBy: { sessionDate: 'desc' },
            take: 10,
          }),
          prisma.correctionRequest.count({ where: { status: 'PENDING' } }),
        ]);

        const workerSummary = workers.map((w) => {
          const wMonth = monthPayments.filter((p) => p.collectedById === w.id);
          const wToday = wMonth.filter((p) => p.paymentDate >= todayStart && p.paymentDate <= todayEnd);
          const wWeek = wMonth.filter((p) => p.paymentDate >= weekStart);
          return {
            id: w.id,
            username: w.username,
            fullName: w.fullName,
            isActive: w.isActive,
            todayCashRupees: Math.round(wToday.filter((p) => p.method === 'CASH').reduce((s, p) => s + p.amountPaise, 0) / 100),
            todayUpiRupees: Math.round(wToday.filter((p) => p.method === 'UPI').reduce((s, p) => s + p.amountPaise, 0) / 100),
            todayTotalRupees: Math.round(wToday.reduce((s, p) => s + p.amountPaise, 0) / 100),
            todayCount: wToday.length,
            weekTotalRupees: Math.round(wWeek.reduce((s, p) => s + p.amountPaise, 0) / 100),
            monthTotalRupees: Math.round(wMonth.reduce((s, p) => s + p.amountPaise, 0) / 100),
            monthTransactions: wMonth.length,
            uniqueCustomersMonth: new Set(wMonth.map((p) => p.customerId)).size,
          };
        });

        suggestedRoutes.push('/owner/workers');
        actionsTaken.push({ tool: name, label: `Worker report (${month})`, ok: true, summary: `${workers.length} worker(s), ${pendingCorrections} pending request(s)`, route: '/owner/workers' });
        return {
          accountingMonth: month,
          workers: workerSummary,
          pendingCorrectionRequests: pendingCorrections,
          recentSessions: sessions.map((s) => ({
            id: s.id,
            workerName: s.worker.fullName,
            sessionDate: s.sessionDate,
            cashRupees: Math.round(s.cashTotalPaise / 100),
            upiRupees: Math.round(s.upiTotalPaise / 100),
            transactionCount: s.transactionCount,
            status: s.status,
          })),
        };
      }

      case 'get_whatsapp_and_renewals_report': {
        const daysAhead = Math.min(60, Math.max(1, Number(args.daysAhead || 15)));
        const logLimit = Math.min(30, Math.max(1, Number(args.logLimit || 10)));
        const nowDate = new Date();
        const futureDate = new Date(Date.now() + daysAhead * 86400000);

        const [renewalCustomers, statusGroups, recentLogs] = await Promise.all([
          prisma.customer.findMany({
            where: {
              isDeleted: false,
              status: 'ACTIVE',
              renewalDate: { gte: nowDate, lte: futureDate },
            },
            orderBy: { renewalDate: 'asc' },
            take: 25,
          }),
          prisma.whatsAppMessage.groupBy({
            by: ['status'],
            _count: { id: true },
          }),
          prisma.whatsAppMessage.findMany({
            orderBy: { createdAt: 'desc' },
            take: logLimit,
            include: { customer: { select: { customerCode: true, name: true } } },
          }),
        ]);

        const deliverySummary = statusGroups.reduce<Record<string, number>>((acc, g) => {
          acc[g.status] = g._count.id;
          return acc;
        }, {});

        suggestedRoutes.push('/owner/whatsapp');
        actionsTaken.push({ tool: name, label: 'WhatsApp & renewals report', ok: true, summary: `${renewalCustomers.length} upcoming renewal(s)`, route: '/owner/whatsapp' });
        return {
          upcomingRenewalsCount: renewalCustomers.length,
          upcomingRenewals: renewalCustomers.map((c) => ({
            customerId: c.id,
            customerCode: c.customerCode,
            name: c.name,
            mobile: c.mobile,
            planName: c.internetPlanName || 'Broadband',
            renewalDate: formatDateDDMMYYYY(c.renewalDate),
            monthlyTotalRupees: Math.round(((c.cableEnabled ? c.cableChargePaise : 0) + (c.internetEnabled ? c.internetChargePaise : 0)) / 100),
          })),
          whatsappDeliverySummary: deliverySummary,
          recentWhatsAppLogs: recentLogs.map((l) => ({
            id: l.id,
            direction: l.direction,
            phone: l.phone,
            customerName: l.customer?.name || null,
            templateName: l.templateName,
            status: l.status,
            errorMessage: l.errorMessage,
            createdAt: formatDateTimeIST(l.createdAt),
          })),
        };
      }

      case 'get_closing_audit_and_backup_report': {
        const auditLimit = Math.min(30, Math.max(1, Number(args.auditLimit || 12)));
        const [closings, auditLogs, backups] = await Promise.all([
          prisma.monthlyClosing.findMany({
            orderBy: { accountingMonth: 'desc' },
            take: 6,
            include: { approvedBy: { select: { fullName: true } } },
          }),
          prisma.auditLog.findMany({
            orderBy: { createdAt: 'desc' },
            take: auditLimit,
            include: { user: { select: { fullName: true, username: true } } },
          }),
          prisma.backupRecord.findMany({
            orderBy: { createdAt: 'desc' },
            take: 5,
            include: { createdBy: { select: { fullName: true } } },
          }),
        ]);

        actionsTaken.push({ tool: name, label: 'Closings, audit & backup report', ok: true, summary: `${closings.length} closing(s), ${backups.length} backup(s)` });
        return {
          closings: closings.map((c) => ({
            accountingMonth: c.accountingMonth,
            monthLabel: c.monthLabel,
            status: c.status,
            totalBillingRupees: Math.round(c.totalMonthlyBillingPaise / 100),
            totalCollectionsRupees: Math.round(c.totalCollectionsPaise / 100),
            closingOutstandingRupees: Math.round(c.totalClosingOutstandingPaise / 100),
            approvedBy: c.approvedBy?.fullName || null,
          })),
          recentBackups: backups.map((b) => ({
            filename: b.filename,
            sizeKB: Math.round(b.sizeBytes / 1024),
            status: b.status,
            notes: b.notes,
            createdBy: b.createdBy?.fullName || null,
            createdAt: formatDateTimeIST(b.createdAt),
          })),
          recentAuditLogs: auditLogs.map((a) => ({
            actionType: a.actionType,
            entityType: a.entityType,
            entityId: a.entityId,
            actor: a.user?.fullName || a.userRole,
            reason: a.reason,
            createdAt: formatDateTimeIST(a.createdAt),
          })),
        };
      }

      case 'navigate_to_page': {
        const rawPath = String(args.path || '/');
        if (!rawPath.startsWith('/')) return { error: 'Route path must start with /' };
        if (user.role === 'WORKER' && rawPath.startsWith('/owner')) {
          return { error: 'Worker accounts cannot open Owner portal routes.' };
        }
        suggestedRoutes.push(rawPath);
        actionsTaken.push({ tool: name, label: String(args.label || `Open ${rawPath}`), ok: true, summary: rawPath, route: rawPath });
        return { ok: true, route: rawPath };
      }

      case 'record_payment': {
        let customerId = args.customerId ? Number(args.customerId) : 0;
        if (!customerId && args.customerCode) {
          const found = await prisma.customer.findUnique({ where: { customerCode: String(args.customerCode).trim().toUpperCase() } });
          if (found) customerId = found.id;
        }
        if (!customerId) return { error: 'Please specify a valid customerId or customerCode.' };
        const amountRupees = Number(args.amountRupees);
        if (!Number.isFinite(amountRupees) || amountRupees <= 0) return { error: 'Amount must be greater than 0.' };
        const method = String(args.method || '').toUpperCase();
        if (method !== 'CASH' && method !== 'UPI') return { error: 'Method must be CASH or UPI.' };

        const result = await recordPaymentTx({
          customerId,
          collectedById: user.id,
          collectedByRole: user.role,
          collectedByName: user.fullName,
          amountPaise: rupeesToPaise(amountRupees),
          method,
          upiReference: args.upiReference ? String(args.upiReference) : null,
          paymentDate: new Date(),
          remarks: args.remarks ? String(args.remarks) : `Recorded via AI Assistant by ${user.fullName}`,
          idempotencyKey: `ai-${user.id}-${crypto.randomUUID()}`,
          ipAddress,
        });

        if (!result.payment) {
          return { error: 'Payment could not be recorded.' };
        }

        triggerPaymentReceiptWhatsApp(result.payment.id, user.id).catch(() => {});
        const receiptRoute = user.role === 'OWNER' ? `/owner/receipt/${result.payment.id}` : `/worker/receipt/${result.payment.id}`;
        suggestedRoutes.push(receiptRoute);
        actionsTaken.push({
          tool: name,
          label: `Recorded ₹${amountRupees} ${method} payment`,
          ok: true,
          summary: `Receipt ${result.payment.receiptNumber}`,
          route: receiptRoute,
        });
        return {
          success: true,
          paymentId: result.payment.id,
          receiptNumber: result.payment.receiptNumber,
          amountRupees,
          method,
          receiptRoute,
        };
      }

      case 'create_support_ticket': {
        const count = await prisma.supportTicket.count();
        const ticketNumber = `CN-TKT-${String(count + 1).padStart(4, '0')}`;
        const created = await prisma.supportTicket.create({
          data: {
            ticketNumber,
            customerId: args.customerId ? Number(args.customerId) : null,
            phone: String(args.phone),
            customerName: String(args.customerName),
            subject: String(args.subject).slice(0, 120),
            description: String(args.description),
            category: ['NO_SIGNAL', 'BILLING', 'SLOW_INTERNET', 'BOX_ISSUE', 'GENERAL'].includes(String(args.category))
              ? String(args.category)
              : 'GENERAL',
            priority: args.priority === 'HIGH' ? 'HIGH' : 'NORMAL',
            status: 'OPEN',
            source: 'MANUAL',
          },
        });
        actionsTaken.push({ tool: name, label: `Created ticket ${ticketNumber}`, ok: true, summary: created.subject });
        return { ticket: created };
      }

      case 'update_support_ticket_status': {
        const ticketId = Number(args.ticketId);
        const status = String(args.status || '').toUpperCase();
        if (!['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'].includes(status)) {
          return { error: 'Invalid ticket status.' };
        }
        const updated = await prisma.supportTicket.update({
          where: { id: ticketId },
          data: {
            status,
            resolutionNote: args.resolutionNote ? String(args.resolutionNote) : undefined,
            resolvedById: status === 'RESOLVED' || status === 'CLOSED' ? user.id : undefined,
            resolvedAt: status === 'RESOLVED' || status === 'CLOSED' ? new Date() : undefined,
          },
        });
        actionsTaken.push({ tool: name, label: `Updated ${updated.ticketNumber}`, ok: true, summary: `Status -> ${status}` });
        return { ticket: updated };
      }

      case 'send_whatsapp_template': {
        const templateName = String(args.templateName || '');
        if (!ALLOWED_WHATSAPP_TEMPLATES.includes(templateName as (typeof ALLOWED_WHATSAPP_TEMPLATES)[number])) {
          return { error: 'Unsupported WhatsApp template name.' };
        }
        if (user.role === 'WORKER' && !['payment_receipt', 'payment_reminder', 'monthly_bill'].includes(templateName)) {
          return { error: 'Workers can only send payment_receipt, payment_reminder, or monthly_bill templates.' };
        }
        const settings = await prisma.businessSettings.findUnique({ where: { id: 1 } });
        const customerId = args.customerId ? Number(args.customerId) : null;
        const result =
          templateName === 'monthly_bill' && customerId
            ? await sendMonthlyPdfBillToCustomer({
                customerId,
                accountingMonth: ist.yearMonth,
                language: settings?.whatsappDefaultLanguage || 'en',
                sentById: user.id,
              })
            : await sendWhatsAppTemplate({
                to: String(args.phone),
                templateName,
                language: settings?.whatsappDefaultLanguage || 'en',
                parameters: Array.isArray(args.parameters) ? args.parameters.map(String) : [],
                customerId,
                sentById: user.id,
              });
        actionsTaken.push({ tool: name, label: `WhatsApp ${templateName}`, ok: !result.skipped, summary: result.skipped ? `Skipped: ${result.reason}` : `Sent (${result.messageId})` });
        return result;
      }

      case 'create_customer': {
        const settings = await prisma.businessSettings.findUnique({ where: { id: 1 } });
        const prefix = settings?.customerIdPrefix || 'CN-';
        const seq = (await prisma.customer.count()) + 1;
        let customerCode = `${prefix}${String(seq).padStart(4, '0')}`;
        while (await prisma.customer.findUnique({ where: { customerCode } })) {
          customerCode = `${prefix}${String(Math.floor(1000 + Math.random() * 9000))}`;
        }
        const cableChargeRupees = Number(args.cableChargeRupees ?? 0);
        const internetChargeRupees = Number(args.internetChargeRupees ?? 0);
        const cableEnabled = args.cableEnabled !== undefined ? Boolean(args.cableEnabled) : cableChargeRupees > 0;
        const internetEnabled = args.internetEnabled !== undefined ? Boolean(args.internetEnabled) : internetChargeRupees > 0;

        const consented = args.whatsappConsent !== undefined ? Boolean(args.whatsappConsent) : false;
        const now = new Date();
        const created = await prisma.$transaction(async (tx) => {
          const cust = await tx.customer.create({
            data: {
              customerCode,
              name: String(args.name).trim(),
              mobile: String(args.mobile || 'Not Provided').trim(),
              area: String(args.area || 'Main').trim(),
              address: String(args.address || `${args.area || 'Main'} Zone`).trim(),
              setTopBoxNo: args.setTopBoxNo ? String(args.setTopBoxNo).trim() : null,
              cableEnabled,
              cableChargePaise: rupeesToPaise(cableChargeRupees),
              internetEnabled,
              internetChargePaise: rupeesToPaise(internetChargeRupees),
              internetPlanName: args.internetPlanName ? String(args.internetPlanName) : null,
              openingBalancePaise: rupeesToPaise(Number(args.openingBalanceRupees ?? 0)),
              remarks: args.remarks ? String(args.remarks) : null,
              whatsappConsent: consented,
              whatsappConsentAt: consented ? now : null,
              whatsappConsentSource: consented ? 'AI_AGENT' : null,
              status: 'ACTIVE',
            },
          });
          if (consented) {
            await recordCustomerConsentChange(tx, {
              customerId: cust.id,
              consented: true,
              source: 'AI_AGENT',
              actorId: user.id,
              notes: 'Explicit opt-in recorded via AI Assistant',
            });
          }
          await ensureMonthlyInvoiceForCustomer(tx, cust.id, ist.yearMonth);
          await writeAuditLog(
            {
              userId: user.id,
              userRole: 'OWNER',
              actionType: 'CUSTOMER_CREATED_BY_AI',
              entityType: 'Customer',
              entityId: cust.id,
              newData: { customerCode: cust.customerCode, name: cust.name, whatsappConsent: consented },
              ipAddress,
            },
            tx as unknown as ReturnType<typeof getPrisma>
          );
          return cust;
        });

        triggerNewConnectionWhatsApp(created.id, user.id).catch(() => {});
        const route = `/owner/customers/${created.id}`;
        suggestedRoutes.push(route);
        actionsTaken.push({ tool: name, label: `Added customer ${created.name}`, ok: true, summary: created.customerCode, route });
        return { customer: created, route };
      }

      case 'update_customer': {
        const customerId = Number(args.customerId);
        const existing = await prisma.customer.findUnique({ where: { id: customerId } });
        if (!existing || existing.isDeleted) return { error: 'Customer not found' };

        const data: Record<string, unknown> = {};
        if (args.name !== undefined) data.name = String(args.name).trim();
        if (args.mobile !== undefined) data.mobile = String(args.mobile).trim();
        if (args.area !== undefined) data.area = String(args.area).trim();
        if (args.address !== undefined) data.address = String(args.address).trim();
        if (args.setTopBoxNo !== undefined) data.setTopBoxNo = args.setTopBoxNo ? String(args.setTopBoxNo).trim() : null;
        if (args.cableEnabled !== undefined) data.cableEnabled = Boolean(args.cableEnabled);
        if (args.cableChargeRupees !== undefined) data.cableChargePaise = rupeesToPaise(Number(args.cableChargeRupees));
        if (args.internetEnabled !== undefined) data.internetEnabled = Boolean(args.internetEnabled);
        if (args.internetChargeRupees !== undefined) data.internetChargePaise = rupeesToPaise(Number(args.internetChargeRupees));
        if (args.internetPlanName !== undefined) data.internetPlanName = args.internetPlanName ? String(args.internetPlanName) : null;
        if (args.remarks !== undefined) data.remarks = args.remarks ? String(args.remarks) : null;
        const consentChanged = args.whatsappConsent !== undefined && Boolean(args.whatsappConsent) !== existing.whatsappConsent;
        if (args.whatsappConsent !== undefined) {
          const nextConsent = Boolean(args.whatsappConsent);
          data.whatsappConsent = nextConsent;
          if (consentChanged) {
            const now = new Date();
            if (nextConsent) {
              data.whatsappConsentAt = now;
              data.whatsappConsentSource = 'AI_AGENT';
              data.whatsappConsentRevokedAt = null;
            } else {
              data.whatsappConsentRevokedAt = now;
            }
          }
        }

        const updated = await prisma.customer.update({ where: { id: customerId }, data });
        if (consentChanged) {
          await recordCustomerConsentChange(prisma, {
            customerId,
            consented: Boolean(args.whatsappConsent),
            source: 'AI_AGENT',
            actorId: user.id,
            notes: Boolean(args.whatsappConsent)
              ? 'Explicit WhatsApp opt-in recorded via AI Assistant'
              : 'WhatsApp consent revoked via AI Assistant',
          });
        }
        await writeAuditLog({
          userId: user.id,
          userRole: 'OWNER',
          actionType: 'CUSTOMER_UPDATED_BY_AI',
          entityType: 'Customer',
          entityId: customerId,
          previousData: existing,
          newData: updated,
          ipAddress,
        });
        const route = `/owner/customers/${customerId}`;
        suggestedRoutes.push(route);
        actionsTaken.push({ tool: name, label: `Updated ${updated.name}`, ok: true, summary: updated.customerCode, route });
        return { customer: updated, route };
      }

      case 'change_customer_status': {
        const customerId = Number(args.customerId);
        const status = String(args.status || '').toUpperCase();
        if (!['ACTIVE', 'INACTIVE', 'SUSPENDED', 'DISCONNECTED'].includes(status)) {
          return { error: 'Invalid status value.' };
        }
        const updated = await prisma.customer.update({ where: { id: customerId }, data: { status } });
        await writeAuditLog({
          userId: user.id,
          userRole: 'OWNER',
          actionType: 'CUSTOMER_STATUS_CHANGED_BY_AI',
          entityType: 'Customer',
          entityId: customerId,
          newData: { status },
          ipAddress,
        });
        const route = `/owner/customers/${customerId}`;
        suggestedRoutes.push(route);
        actionsTaken.push({ tool: name, label: `Set ${updated.name} -> ${status}`, ok: true, summary: updated.customerCode, route });
        return { customer: updated };
      }

      case 'generate_monthly_bills': {
        const month = String(args.accountingMonth || ist.yearMonth);
        const result = await generateMonthlyInvoicesForAllActive(month);
        await writeAuditLog({
          userId: user.id,
          userRole: 'OWNER',
          actionType: 'MONTHLY_BILLS_GENERATED_BY_AI',
          entityType: 'Invoice',
          entityId: month,
          newData: result,
          ipAddress,
        });
        suggestedRoutes.push('/owner/monthly-accounts');
        actionsTaken.push({ tool: name, label: `Generated bills (${month})`, ok: true, summary: `${result.createdCount} created, ${result.totalChecked} checked`, route: '/owner/monthly-accounts' });
        return { accountingMonth: month, ...result };
      }

      case 'apply_account_adjustment': {
        const customerId = Number(args.customerId);
        const month = String(args.accountingMonth || ist.yearMonth);
        const adjustmentType = String(args.adjustmentType || '').toUpperCase() as 'CHARGE' | 'DISCOUNT' | 'CREDIT' | 'CORRECTION';
        if (!['CHARGE', 'DISCOUNT', 'CREDIT', 'CORRECTION'].includes(adjustmentType)) {
          return { error: 'Invalid adjustmentType.' };
        }
        const res = await applyAccountAdjustmentTx({
          customerId,
          accountingMonth: month,
          adjustmentType,
          amountPaise: rupeesToPaise(Number(args.amountRupees)),
          reason: String(args.reason),
          createdById: user.id,
          createdByRole: 'OWNER',
          ipAddress,
        });
        actionsTaken.push({ tool: name, label: `Applied ${adjustmentType} ₹${args.amountRupees}`, ok: true, summary: `Month ${month}` });
        return {
          adjustmentId: res.adjustment.id,
          newRemainingDueRupees: Math.round(res.invoice.remainingDuePaise / 100),
          invoiceStatus: res.invoice.status,
        };
      }

      case 'manage_payment_action': {
        const paymentId = Number(args.paymentId);
        const action = String(args.action || '').toUpperCase() as 'FLAG' | 'UNFLAG' | 'VOID' | 'CORRECT';
        if (!['FLAG', 'UNFLAG', 'VOID', 'CORRECT'].includes(action)) {
          return { error: 'Invalid payment action.' };
        }
        const res = await flagOrCorrectOrVoidPaymentTx({
          paymentId,
          action,
          reason: String(args.reason),
          newAmountPaise: args.newAmountRupees !== undefined ? rupeesToPaise(Number(args.newAmountRupees)) : undefined,
          newMethod: args.newMethod ? (String(args.newMethod).toUpperCase() as 'CASH' | 'UPI') : undefined,
          actorId: user.id,
          actorRole: 'OWNER',
          ipAddress,
        });
        actionsTaken.push({ tool: name, label: `Payment #${paymentId} ${action}`, ok: true, summary: String(args.reason) });
        return { result: res };
      }

      case 'manage_service_plan': {
        const op = String(args.operation || '').toUpperCase();
        if (op === 'CREATE') {
          const serviceType = String(args.serviceType || 'CABLE').toUpperCase();
          if (serviceType !== 'CABLE' && serviceType !== 'INTERNET') return { error: 'serviceType must be CABLE or INTERNET' };
          const plan = await prisma.servicePlan.create({
            data: {
              serviceType,
              name: String(args.name || 'New Plan').trim(),
              speed: args.speed ? String(args.speed) : null,
              monthlyPricePaise: rupeesToPaise(Number(args.monthlyPriceRupees || 0)),
              description: args.description ? String(args.description) : null,
              isActive: true,
            },
          });
          suggestedRoutes.push('/owner/plans');
          actionsTaken.push({ tool: name, label: `Created plan ${plan.name}`, ok: true, summary: `₹${Math.round(plan.monthlyPricePaise / 100)}/mo`, route: '/owner/plans' });
          return { plan };
        } else if (op === 'TOGGLE') {
          const planId = Number(args.planId);
          const existing = await prisma.servicePlan.findUnique({ where: { id: planId } });
          if (!existing) return { error: 'Plan not found' };
          const updated = await prisma.servicePlan.update({ where: { id: planId }, data: { isActive: !existing.isActive } });
          suggestedRoutes.push('/owner/plans');
          actionsTaken.push({ tool: name, label: `Toggled ${updated.name}`, ok: true, summary: updated.isActive ? 'Active' : 'Inactive', route: '/owner/plans' });
          return { plan: updated };
        }
        return { error: 'operation must be CREATE or TOGGLE' };
      }

      case 'prepare_or_approve_closing': {
        const month = String(args.accountingMonth || ist.yearMonth);
        const step = String(args.step || '').toUpperCase();
        let closing;
        if (step === 'PREPARE') closing = await prepareMonthEndClosing(month, user.id, 'OWNER');
        else if (step === 'APPROVE') closing = await approveMonthEndClosing(month, user.id, ipAddress);
        else if (step === 'FINALIZE') closing = await finalizeMonthEndClosing(month, user.id, ipAddress);
        else return { error: 'step must be PREPARE, APPROVE, or FINALIZE' };

        suggestedRoutes.push('/owner/closing');
        actionsTaken.push({ tool: name, label: `Closing ${step} (${month})`, ok: true, summary: `Status: ${closing.status}`, route: '/owner/closing' });
        return { closing };
      }

      case 'send_bulk_whatsapp': {
        const campaignType = String(args.campaignType || '').toUpperCase();
        let summary;
        if (campaignType === 'BILL_REMINDERS') {
          summary = await sendBillReminders({
            accountingMonth: String(args.accountingMonth || ist.yearMonth),
            templateName: args.templateName === 'payment_reminder' ? 'payment_reminder' : 'monthly_bill',
            sentById: user.id,
          });
        } else if (campaignType === 'RENEWAL_REMINDERS') {
          summary = await sendRenewalReminders({
            daysAhead: Number(args.daysAhead || 7),
            sentById: user.id,
          });
        } else if (campaignType === 'OUTAGE_ALERT') {
          const service = ['CABLE', 'INTERNET', 'BOTH'].includes(String(args.service)) ? (String(args.service) as 'CABLE' | 'INTERNET' | 'BOTH') : 'CABLE';
          summary = await sendOutageAlert({
            service,
            area: String(args.area || 'ALL'),
            expectedUpdate: String(args.expectedUpdate || 'Restoration in progress'),
            sentById: user.id,
          });
        } else {
          return { error: 'campaignType must be BILL_REMINDERS, RENEWAL_REMINDERS, or OUTAGE_ALERT' };
        }
        suggestedRoutes.push('/owner/whatsapp');
        actionsTaken.push({ tool: name, label: `WhatsApp ${campaignType}`, ok: true, summary: `${summary.sent} sent, ${summary.skipped} skipped, ${summary.failed} failed`, route: '/owner/whatsapp' });
        return summary;
      }

      case 'reply_whatsapp_ticket': {
        const ticketId = Number(args.ticketId);
        const ticket = await prisma.supportTicket.findUnique({ where: { id: ticketId } });
        if (!ticket) return { error: 'Support ticket not found' };
        const sendRes = await sendWhatsAppText({
          to: ticket.phone,
          message: String(args.message),
          customerId: ticket.customerId,
          sentById: user.id,
        });
        const nextStatus = args.status === 'IN_PROGRESS' ? 'IN_PROGRESS' : 'RESOLVED';
        const updated = await prisma.supportTicket.update({
          where: { id: ticketId },
          data: {
            status: nextStatus,
            resolutionNote: String(args.message),
            resolvedById: nextStatus === 'RESOLVED' ? user.id : null,
            resolvedAt: nextStatus === 'RESOLVED' ? new Date() : null,
          },
        });
        suggestedRoutes.push('/owner/whatsapp');
        actionsTaken.push({ tool: name, label: `Replied to ${ticket.ticketNumber}`, ok: true, summary: `Status -> ${nextStatus}`, route: '/owner/whatsapp' });
        return { ticket: updated, whatsappMessageId: sendRes.messageId };
      }

      case 'update_business_settings': {
        const data: Record<string, unknown> = {};
        if (args.businessName !== undefined) data.businessName = String(args.businessName).trim();
        if (args.businessAddress !== undefined) data.businessAddress = String(args.businessAddress).trim();
        if (args.contactNumber !== undefined) data.contactNumber = String(args.contactNumber).trim();
        if (args.whatsappBusinessNumber !== undefined) data.whatsappBusinessNumber = String(args.whatsappBusinessNumber).trim();
        if (args.monthlyBillingDay !== undefined) data.monthlyBillingDay = Math.min(28, Math.max(1, Number(args.monthlyBillingDay)));
        if (args.paymentDueDay !== undefined) data.paymentDueDay = Math.min(28, Math.max(1, Number(args.paymentDueDay)));

        const updated = await prisma.businessSettings.update({ where: { id: 1 }, data });
        await writeAuditLog({
          userId: user.id,
          userRole: 'OWNER',
          actionType: 'SETTINGS_UPDATED_BY_AI',
          entityType: 'BusinessSettings',
          entityId: 1,
          newData: data,
          ipAddress,
        });
        suggestedRoutes.push('/owner/settings');
        actionsTaken.push({ tool: name, label: 'Updated business settings', ok: true, summary: updated.businessName, route: '/owner/settings' });
        return { settings: updated };
      }

      case 'send_team_announcement': {
        const targetRole = ['WORKER', 'OWNER', 'ALL'].includes(String(args.targetRole)) ? String(args.targetRole) : 'WORKER';
        await createNotification({
          targetRole: targetRole as 'WORKER' | 'OWNER' | 'ALL',
          title: String(args.title).slice(0, 120),
          message: String(args.message).slice(0, 500),
          category: 'ANNOUNCEMENT',
          linkPath: targetRole === 'WORKER' ? '/worker/notifications' : '/owner/notifications',
        });
        actionsTaken.push({ tool: name, label: `Sent announcement to ${targetRole}`, ok: true, summary: String(args.title) });
        return { sent: true, targetRole };
      }

      case 'create_database_backup': {
        const record = await createSQLiteBackup(user.id, args.notes ? String(args.notes) : 'AI Assistant triggered backup');
        suggestedRoutes.push('/owner/backup');
        actionsTaken.push({ tool: name, label: 'Created SQLite backup', ok: true, summary: record.filename, route: '/owner/backup' });
        return { backup: record };
      }

      default:
        return { error: `Unknown tool: ${name}` };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Tool execution error';
    actionsTaken.push({ tool: name, label: name.replace(/_/g, ' '), ok: false, summary: msg });
    return { error: msg };
  }
}

export async function runAIAgentTurn({
  message,
  history = [],
  currentPath,
  user,
  ipAddress,
}: {
  message: string;
  history?: AgentChatMessage[];
  currentPath?: string;
  user: AuthenticatedUser;
  ipAddress?: string;
}): Promise<{
  reply: string;
  actionsTaken: AgentActionRecord[];
  suggestedRoute: string | null;
}> {
  const ai = getAIClient();
  const ist = getISTParts();
  const prisma = getPrisma();
  const settings = await prisma.businessSettings.findUnique({ where: { id: 1 } });

  const allowedDeclarations = TOOL_DECLARATIONS.filter(
    (t) => user.role === 'OWNER' || !t.ownerOnly
  ).map(({ ownerOnly: _omit, ...decl }) => decl);

  const systemInstruction = `You are the built-in CableNet Manager AI Assistant embedded inside the web app.
You help the logged-in user hold natural conversations, clear any doubts about CableNet Manager (billing formulas, collections, Excel import, WhatsApp integration, month-end closings, backups, worker permissions), AND execute real actions across the website via your tools.

Current Context:
- User: ${user.fullName} (@${user.username}, role: ${user.role})
- Business: ${settings?.businessName || 'CableNet Manager'} | Contact: ${settings?.contactNumber || ''} | WhatsApp Sender: ${settings?.whatsappBusinessNumber || 'Not configured'}
- Current Date (IST): ${formatDateDDMMYYYY(new Date())} | Accounting Month: ${ist.yearMonth} (${formatMonthLabel(ist.yearMonth)})
- User Current Page: ${currentPath || 'Unknown'}

Operating Rules:
1. Always call read and reporting tools (get_dashboard_summary, get_area_breakdown_report, get_monthly_accounts_report, get_worker_collection_report, get_whatsapp_and_renewals_report, get_closing_audit_and_backup_report, search_customers, get_customer_details, get_outstanding_dues, get_payments_list, get_support_tickets, get_business_settings) to look up real database records before answering questions about customers, dues, payments, workers, renewals, closings, or totals. Never invent numbers.
2. When the user asks you to perform an action (create/update customer, record payment, generate bills, apply discount/adjustment, flag/void payment, manage plans, send WhatsApp reminder/alert, reply to support ticket, prepare/approve closing, send announcement, create backup, or navigate), execute the corresponding tool(s) immediately—unless critical required details (like payment amount or which customer when multiple match) are ambiguous, in which case ask briefly.
3. For destructive or high-impact Owner actions (voiding a payment, finalizing a month-end closing, or sending a bulk outage alert to many customers), verify the target record first if needed and summarize clearly what was executed (or confirm if ambiguous).
4. Respect role boundaries: Owner (${user.role === 'OWNER' ? 'CURRENT USER' : 'not current'}) has full access across the entire app; Workers (${user.role === 'WORKER' ? 'CURRENT USER' : 'not current'}) can search customers, view dues & area breakdowns, record payments, manage tickets, and send payment receipts/reminders, and cannot run Owner-only admin actions.
5. Keep replies clear, concise, friendly, and formatted in clean Markdown with INR amounts (₹). When mentioning a customer or receipt you acted on, you may also call navigate_to_page so the user has an instant link.`;

  const contents: Content[] = [
    ...history.slice(-20).map((h) => ({
      role: h.role,
      parts: [{ text: h.text }] as Part[],
    })),
    { role: 'user', parts: [{ text: message }] },
  ];

  const actionsTaken: AgentActionRecord[] = [];
  const suggestedRoutes: string[] = [];

  const candidateModels = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite', 'gemini-4-neon'];
  let preferredModelIdx = 0;

  async function callModelWithFallback() {
    let lastError: unknown;
    for (let i = preferredModelIdx; i < candidateModels.length; i++) {
      const model = candidateModels[i];
      try {
        const res = await ai.models.generateContent({
          model,
          contents,
          config: {
            systemInstruction,
            tools: [{ functionDeclarations: allowedDeclarations }],
          },
        });
        preferredModelIdx = i;
        return res;
      } catch (err) {
        lastError = err;
        const errMsg = err instanceof Error ? err.message : String(err);
        const isTransientBusy = /503|UNAVAILABLE|high demand|overloaded|try again/i.test(errMsg);
        if (!isTransientBusy || i === candidateModels.length - 1) {
          throw err;
        }
        await new Promise((r) => setTimeout(r, 250));
      }
    }
    throw lastError;
  }

  for (let round = 0; round < 8; round++) {
    const response = await callModelWithFallback();

    const candidateContent = response.candidates?.[0]?.content;
    const functionCalls = response.functionCalls;

    if (!functionCalls || functionCalls.length === 0) {
      return {
        reply: (response.text || 'Done. Let me know if you need anything else.').trim(),
        actionsTaken,
        suggestedRoute: suggestedRoutes.length > 0 ? suggestedRoutes[suggestedRoutes.length - 1] : null,
      };
    }

    if (candidateContent) {
      contents.push(candidateContent);
    }

    const responseParts: Part[] = [];
    for (const call of functionCalls) {
      const fnName = call.name || '';
      const fnArgs = (call.args || {}) as Record<string, unknown>;
      const result = await executeAgentTool(fnName, fnArgs, user, ipAddress, actionsTaken, suggestedRoutes);
      responseParts.push({
        functionResponse: {
          id: call.id,
          name: fnName,
          response: { result },
        },
      });
    }

    contents.push({
      role: 'user',
      parts: responseParts,
    });
  }

  return {
    reply: 'I completed the tool steps above. Please let me know if you would like to continue.',
    actionsTaken,
    suggestedRoute: suggestedRoutes.length > 0 ? suggestedRoutes[suggestedRoutes.length - 1] : null,
  };
}

export function getAgentCapabilities(role: 'OWNER' | 'WORKER') {
  const allowed = TOOL_DECLARATIONS.filter((t) => role === 'OWNER' || !t.ownerOnly);
  return {
    toolCount: allowed.length,
    tools: allowed.map((t) => t.name || ''),
    reportingAccess:
      role === 'OWNER'
        ? ['dashboard', 'area_breakdown', 'monthly_accounts', 'outstanding_dues', 'payments', 'worker_collections', 'whatsapp_renewals', 'closings_audit_backups']
        : ['dashboard', 'area_breakdown', 'outstanding_dues', 'payments', 'support_tickets'],
  };
}
