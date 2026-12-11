import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { ciContains, getPrisma } from '../db.ts';
import { requireAuth, requireRole, type AuthedRequest } from '../auth.ts';
import { writeAuditLog } from '../audit.ts';
import {
  ACTIVE_PENDING_BASELINE_MONTH,
  formatMonthLabel,
  getISTParts,
  rupeesToPaise,
  shiftYearMonth,
} from '../../shared/date.ts';
import {
  buildPendingMonthsList,
  computeInvoiceStatus,
  ensureMonthlyInvoiceForCustomer,
  getCustomerCurrentBalance,
} from '../services/ledgerService.ts';
import {
  generateCustomerImportTemplate,
  generateCustomerMasterExport,
  parseSpreadsheetBuffer,
} from '../services/excelService.ts';
import { recordCustomerConsentChange } from '../services/whatsappService.ts';
import { enqueueGoogleSheetsSync } from '../services/googleSheetsService.ts';

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

const optionalDateString = z
  .string()
  .trim()
  .optional()
  .nullable()
  .transform((val) => {
    if (!val) return null;
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? null : d;
  });

const customerBodySchema = z.object({
  customerCode: z.string().trim().min(2).optional(),
  name: z.string().trim().min(2, 'Customer name is required'),
  mobile: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v && v.length > 0 ? v : 'Not Provided')),
  alternateMobile: z.string().trim().optional().nullable(),
  address: z.string().trim().min(1, 'Address is required'),
  area: z.string().trim().min(1, 'Area/locality is required'),
  status: z.enum(['ACTIVE', 'INACTIVE', 'SUSPENDED', 'DISCONNECTED']).default('ACTIVE'),
  remarks: z.string().trim().optional().nullable(),
  cableEnabled: z.boolean().default(false),
  cableChargeRupees: z.number().min(0).default(0),
  cableConnectionNo: z.string().trim().optional().nullable(),
  setTopBoxNo: z.string().trim().optional().nullable(),
  internetEnabled: z.boolean().default(false),
  internetChargeRupees: z.number().min(0).default(0),
  internetUsername: z.string().trim().optional().nullable(),
  internetPlanName: z.string().trim().optional().nullable(),
  internetSpeed: z.string().trim().optional().nullable(),
  installationDate: optionalDateString,
  renewalDate: optionalDateString,
  openingBalanceRupees: z.number().min(0).default(0),
  whatsappConsent: z.boolean().optional().default(false),
  assignedWorkerId: z.number().int().positive().optional().nullable(),
});

async function syncCurrentMonthInvoiceAndSubscriptionsTx(
  tx: Parameters<Parameters<ReturnType<typeof getPrisma>['$transaction']>[0]>[0],
  customer: {
    id: number;
    status: string;
    cableEnabled: boolean;
    cableChargePaise: number;
    internetEnabled: boolean;
    internetChargePaise: number;
    internetPlanName: string | null;
    internetSpeed: string | null;
    openingBalancePaise: number;
  }
) {
  const currMonth = getISTParts().yearMonth;
  const [closing, period] = await Promise.all([
    tx.monthlyClosing.findUnique({ where: { accountingMonth: currMonth } }),
    tx.billingPeriod.findUnique({ where: { billingPeriod: currMonth } }),
  ]);

  // Sync CustomerSubscription rows to mirror active service charges
  const activeSubs = await tx.customerSubscription.findMany({
    where: { customerId: customer.id },
    orderBy: { id: 'asc' },
  });

  const syncSub = async (serviceType: 'CABLE' | 'INTERNET', enabled: boolean, pricePaise: number) => {
    const existingSub = activeSubs.find((s) => s.serviceType === serviceType);
    const subStatus = customer.status === 'ACTIVE' && enabled ? 'ACTIVE' : 'INACTIVE';
    if (existingSub) {
      await tx.customerSubscription.update({
        where: { id: existingSub.id },
        data: { customPricePaise: pricePaise, status: subStatus },
      });
    } else if (enabled) {
      const plan = await tx.servicePlan.findFirst({
        where: { serviceType, isActive: true, monthlyPricePaise: pricePaise },
      });
      await tx.customerSubscription.create({
        data: {
          customerId: customer.id,
          servicePlanId: plan?.id ?? null,
          serviceType,
          customPricePaise: pricePaise,
          status: subStatus,
        },
      });
    }
  };

  await syncSub('CABLE', customer.cableEnabled, customer.cableChargePaise);
  await syncSub('INTERNET', customer.internetEnabled, customer.internetChargePaise);

  const monthLocked =
    (closing && (closing.status === 'APPROVED' || closing.status === 'FINALIZED')) ||
    (period && period.status === 'CLOSED');
  if (monthLocked) return;

  const inv = await tx.invoice.findUnique({
    where: { customerId_accountingMonth_serviceScope: { customerId: customer.id, accountingMonth: currMonth, serviceScope: 'COMBINED' } },
    include: { lines: true },
  });

  if (!inv) {
    await ensureMonthlyInvoiceForCustomer(tx, customer.id, currMonth);
    return;
  }
  if (inv.isFinalized) return;

  const priorInv = await tx.invoice.findFirst({
    where: {
      customerId: customer.id,
      accountingMonth:
        currMonth >= ACTIVE_PENDING_BASELINE_MONTH
          ? { gte: ACTIVE_PENDING_BASELINE_MONTH, lt: currMonth }
          : { lt: currMonth },
    },
    select: { id: true },
  });

  const isActive = customer.status === 'ACTIVE';
  const cableChargePaise = isActive && customer.cableEnabled ? customer.cableChargePaise : 0;
  const internetChargePaise = isActive && customer.internetEnabled ? customer.internetChargePaise : 0;
  const openingBalancePaise = priorInv
    ? customer.openingBalancePaise === 0
      ? 0
      : inv.openingBalancePaise
    : customer.openingBalancePaise;
  const currentBillPaise = cableChargePaise + internetChargePaise + inv.adjustmentPaise;
  const totalPayablePaise = openingBalancePaise + currentBillPaise;
  const remainingDuePaise = Math.max(0, totalPayablePaise - inv.paidAmountPaise - inv.creditAppliedPaise);
  const invStatus =
    !isActive && totalPayablePaise === 0 && inv.paidAmountPaise === 0 && inv.creditAppliedPaise === 0
      ? 'DEACTIVATED'
      : computeInvoiceStatus(remainingDuePaise, inv.paidAmountPaise, inv.creditAppliedPaise, inv.dueDate);

  await tx.invoice.update({
    where: { id: inv.id },
    data: {
      openingBalancePaise,
      cableChargePaise,
      internetChargePaise,
      currentBillPaise,
      totalPayablePaise,
      remainingDuePaise,
      status: invStatus,
    },
  });

  // Refresh non-adjustment invoice lines so PDF bills & statements match the edited charges
  await tx.invoiceLine.deleteMany({
    where: { invoiceId: inv.id, serviceType: { in: ['OPENING', 'CABLE', 'INTERNET'] } },
  });

  const newLines: Array<{ invoiceId: number; serviceType: string; description: string; amountPaise: number }> = [];
  if (openingBalancePaise > 0) {
    newLines.push({
      invoiceId: inv.id,
      serviceType: 'OPENING',
      description: 'Opening / Previous Balance',
      amountPaise: openingBalancePaise,
    });
  }
  if (cableChargePaise > 0) {
    newLines.push({
      invoiceId: inv.id,
      serviceType: 'CABLE',
      description: 'Monthly Cable TV Subscription',
      amountPaise: cableChargePaise,
    });
  }
  if (internetChargePaise > 0) {
    newLines.push({
      invoiceId: inv.id,
      serviceType: 'INTERNET',
      description: customer.internetPlanName
        ? `Internet: ${customer.internetPlanName}${customer.internetSpeed ? ` (${customer.internetSpeed})` : ''}`
        : 'Monthly Internet Broadband',
      amountPaise: internetChargePaise,
    });
  }
  if (newLines.length > 0) {
    await tx.invoiceLine.createMany({ data: newLines });
  }
}

router.get('/areas', requireAuth, async (_req, res) => {
  const prisma = getPrisma();
  const rows = await prisma.customer.findMany({
    where: { isDeleted: false },
    select: { area: true },
    distinct: ['area'],
    orderBy: { area: 'asc' },
  });
  return res.json({ areas: rows.map((r) => r.area) });
});

router.get('/import-template', requireAuth, requireRole('OWNER'), async (req, res) => {
  const svcRaw = String(req.query.service || 'ALL').toUpperCase();
  const svc = svcRaw === 'CABLE' || svcRaw === 'INTERNET' ? svcRaw : 'ALL';
  const buf = await generateCustomerImportTemplate(svc);
  const suffix = svc === 'INTERNET' ? 'Internet_' : svc === 'CABLE' ? 'Cable_' : '';
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="CableNet_${suffix}Import_Template.xlsx"`);
  return res.send(buf);
});

router.get('/export', requireAuth, requireRole('OWNER'), async (req, res) => {
  const svcRaw = String(req.query.service || 'ALL').toUpperCase();
  const svc = svcRaw === 'CABLE' || svcRaw === 'INTERNET' ? svcRaw : 'ALL';
  const buf = await generateCustomerMasterExport(svc);
  const suffix = svc === 'INTERNET' ? 'Internet_Customers' : svc === 'CABLE' ? 'Cable_Customers' : 'Customer_Master';
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="CableNet_${suffix}.xlsx"`);
  return res.send(buf);
});

router.post('/import/parse', requireAuth, requireRole('OWNER'), upload.single('file'), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Please upload an XLSX or CSV file.' });
    const parsed = await parseSpreadsheetBuffer(req.file.buffer, req.file.originalname);
    if (parsed.headers.length === 0) {
      return res.status(400).json({ error: 'No column headers found in uploaded spreadsheet.' });
    }
    return res.json({
      filename: req.file.originalname,
      headers: parsed.headers,
      rows: parsed.rows,
      totalRows: parsed.rows.length,
    });
  } catch (err) {
    console.error('Import parse error:', err);
    return res.status(400).json({ error: 'Unable to parse spreadsheet. Ensure it is a valid .xlsx or .csv file.' });
  }
});

router.post('/import/validate', requireAuth, requireRole('OWNER'), async (req, res) => {
  const prisma = getPrisma();
  const bodySchema = z.object({
    mapping: z.record(z.string(), z.string()),
    rows: z.array(z.record(z.string(), z.unknown())),
    importServiceMode: z.enum(['AUTO', 'CABLE', 'INTERNET']).optional().default('AUTO'),
  });
  const parsed = bodySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid import validation payload' });

  const { mapping, rows, importServiceMode } = parsed.data;
  const existing = await prisma.customer.findMany({
    where: { isDeleted: false },
    select: { id: true, customerCode: true, name: true, mobile: true, setTopBoxNo: true, internetUsername: true },
  });
  const existingByCode = new Map(existing.map((e) => [e.customerCode.toUpperCase(), e]));
  const existingByBox = new Map(
    existing
      .filter((e) => e.setTopBoxNo && e.setTopBoxNo.trim())
      .map((e) => [e.setTopBoxNo!.trim().toUpperCase(), e])
  );
  const existingByNetUser = new Map(
    existing
      .filter((e) => e.internetUsername && e.internetUsername.trim())
      .map((e) => [e.internetUsername!.trim().toLowerCase(), e])
  );
  const existingMobiles = new Set(existing.map((e) => e.mobile.replace(/\D/g, '').slice(-10)).filter((m) => m.length === 10));
  const seenCodes = new Set<string>();
  const seenMobiles = new Set<string>();

  const getField = (row: Record<string, unknown>, field: string): string => {
    const col = mapping[field];
    if (!col) return '';
    return String(row[col] ?? '').trim();
  };

  const parseRupeeAmount = (raw: string): number => {
    const cleaned = raw.replace(/[₹,\s]/g, '').trim();
    if (!cleaned) return 0;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : NaN;
  };

  const parsePendingMonths = (raw: string): number => {
    const cleaned = raw.trim();
    if (!cleaned) return 0;
    const m = cleaned.match(/\d+/);
    if (!m) return 0;
    const n = Number(m[0]);
    return Number.isFinite(n) ? Math.min(24, Math.max(0, Math.floor(n))) : 0;
  };

  const validatedRows = rows.map((row, idx) => {
    const customerCode = getField(row, 'customerCode').toUpperCase();
    const name = getField(row, 'name');
    const mobileRawText = getField(row, 'mobile');
    const mobileRaw = mobileRawText.replace(/\D/g, '');
    const mobile =
      mobileRaw.length === 0
        ? 'Not Provided'
        : mobileRaw.length > 10
        ? mobileRaw.slice(-10)
        : mobileRaw;
    const alternateMobile = getField(row, 'alternateMobile');
    const address = getField(row, 'address') || 'Address Not Provided';
    const area = getField(row, 'area') || 'General';
    const statusRaw = (getField(row, 'status') || 'ACTIVE').toUpperCase();
    const status =
      statusRaw === 'DA' || statusRaw === 'DISCONNECTED'
        ? 'DISCONNECTED'
        : ['ACTIVE', 'INACTIVE', 'SUSPENDED', 'DISCONNECTED'].includes(statusRaw)
        ? statusRaw
        : 'ACTIVE';

    const cableRaw = getField(row, 'cableEnabled').toUpperCase();
    let cableChargeNum = parseRupeeAmount(getField(row, 'cableCharge'));
    let cableEnabled = cableRaw === 'YES' || cableRaw === 'TRUE' || cableRaw === '1' || (Number.isFinite(cableChargeNum) && cableChargeNum > 0);

    const netRaw = getField(row, 'internetEnabled').toUpperCase();
    let internetChargeNum = parseRupeeAmount(getField(row, 'internetCharge'));
    let internetEnabled = netRaw === 'YES' || netRaw === 'TRUE' || netRaw === '1' || (Number.isFinite(internetChargeNum) && internetChargeNum > 0);

    if (importServiceMode === 'INTERNET') {
      cableEnabled = false;
      cableChargeNum = 0;
      internetEnabled = true;
    } else if (importServiceMode === 'CABLE') {
      internetEnabled = false;
      internetChargeNum = 0;
      cableEnabled = true;
    }

    const setTopBoxNo = importServiceMode === 'INTERNET' ? '' : getField(row, 'setTopBoxNo');
    const internetUsername = importServiceMode === 'CABLE' ? '' : getField(row, 'internetUsername');

    const openingNum = parseRupeeAmount(getField(row, 'openingBalance'));
    const pendingMonths = parsePendingMonths(getField(row, 'pendingMonths'));
    const consentRaw = getField(row, 'whatsappConsent').toUpperCase();
    const whatsappConsent = consentRaw === 'YES' || consentRaw === 'TRUE' || consentRaw === '1' || consentRaw === 'OPTED_IN';

    const errors: string[] = [];
    const warnings: string[] = [];

    const normalizedName = name.replace(/\s+/g, ' ').trim().toUpperCase();
    const isSummaryRow = ['TOTAL', 'GRAND TOTAL', 'SUBTOTAL', 'SUB TOTAL', 'SUM'].includes(normalizedName);
    if (!name || name.length < 2) errors.push('Missing customer name');
    else if (isSummaryRow) errors.push('Summary/Total row excluded automatically');
    if (mobile === 'Not Provided') {
      warnings.push('No mobile number — saved as Not Provided');
    } else if (mobile.length !== 10) {
      errors.push('Mobile must be 10 digits or left blank');
    }
    if (!Number.isFinite(cableChargeNum) || cableChargeNum < 0) errors.push('Invalid cable charge');
    if (!Number.isFinite(internetChargeNum) || internetChargeNum < 0) errors.push('Invalid internet charge');
    if (!Number.isFinite(openingNum) || openingNum < 0) errors.push('Invalid pending/opening balance');

    // Detect match with existing DB customer so we can permanently attach pending balances instead of silently failing
    let matchedExisting =
      (customerCode ? existingByCode.get(customerCode) : undefined) ||
      (setTopBoxNo ? existingByBox.get(setTopBoxNo.toUpperCase()) : undefined) ||
      (internetUsername ? existingByNetUser.get(internetUsername.toLowerCase()) : undefined);

    if (!matchedExisting && normalizedName && mobile.length === 10) {
      matchedExisting = existing.find(
        (e) =>
          e.name.replace(/\s+/g, ' ').trim().toUpperCase() === normalizedName &&
          e.mobile.replace(/\D/g, '').slice(-10) === mobile
      );
    }

    let isDuplicate = false;
    if (customerCode) {
      if (seenCodes.has(customerCode)) {
        isDuplicate = true;
        errors.push(`Duplicate Customer ID in file: ${customerCode}`);
      }
      seenCodes.add(customerCode);
    }

    if (matchedExisting) {
      isDuplicate = true;
      warnings.push(`Matches existing customer ${matchedExisting.customerCode} (${matchedExisting.name}) — will permanently save pending dues`);
    } else if (mobile.length === 10) {
      if (existingMobiles.has(mobile) || seenMobiles.has(mobile)) {
        warnings.push(`Possible duplicate mobile: ${mobile}`);
      }
      seenMobiles.add(mobile);
    }

    return {
      rowIndex: idx + 1,
      customerCode,
      existingCustomerId: matchedExisting?.id ?? null,
      existingCustomerCode: matchedExisting?.customerCode ?? null,
      name,
      mobile,
      alternateMobile,
      address,
      area,
      status,
      cableEnabled,
      cableChargeRupees: Number.isFinite(cableChargeNum) ? cableChargeNum : 0,
      cableConnectionNo: importServiceMode === 'INTERNET' ? '' : getField(row, 'cableConnectionNo'),
      setTopBoxNo,
      internetEnabled,
      internetChargeRupees: Number.isFinite(internetChargeNum) ? internetChargeNum : 0,
      internetUsername,
      internetPlanName: importServiceMode === 'CABLE' ? '' : getField(row, 'internetPlanName'),
      internetSpeed: importServiceMode === 'CABLE' ? '' : getField(row, 'internetSpeed'),
      openingBalanceRupees: Number.isFinite(openingNum) ? openingNum : 0,
      pendingMonths,
      whatsappConsent,
      remarks: getField(row, 'remarks'),
      errors,
      warnings,
      isDuplicate,
      skip: errors.length > 0,
    };
  });

  return res.json({ rows: validatedRows });
});

router.post('/import/commit', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const prisma = getPrisma();
  const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
  const importServiceModeRaw = String(req.body?.importServiceMode || 'AUTO').toUpperCase();
  const importServiceMode =
    importServiceModeRaw === 'CABLE' || importServiceModeRaw === 'INTERNET' ? importServiceModeRaw : 'AUTO';
  const updateExistingPending = req.body?.updateExistingPending !== false;

  const settings = await prisma.businessSettings.findUnique({ where: { id: 1 } });
  const prefix = settings?.customerIdPrefix || 'CN-';
  let nextSeq = (await prisma.customer.count()) + 1;
  const currMonth = getISTParts().yearMonth;

  let imported = 0;
  let updatedExisting = 0;
  let skipped = 0;
  let duplicates = 0;
  let invalid = 0;

  const existingAll = await prisma.customer.findMany({
    where: { isDeleted: false },
    select: { id: true, customerCode: true },
  });
  const existingCodes = new Map(existingAll.map((c) => [c.customerCode.toUpperCase(), c.id]));

  const applyPendingImportToCustomerTx = async (
    tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
    customerId: number,
    monthlyRatePaise: number,
    pendingAmountPaise: number,
    pendingMonths: number,
    scopeLabel: 'CABLE' | 'INTERNET' | 'COMBINED'
  ) => {
    const currInv = await ensureMonthlyInvoiceForCustomer(tx, customerId, currMonth);

    if (pendingMonths > 1) {
      const priorMonthsCount = Math.min(23, pendingMonths - 1);
      const currDuePaise = currInv.remainingDuePaise;
      // Determine how much balance goes to prior months
      let priorTotalPaise = 0;
      if (pendingAmountPaise > currDuePaise && currDuePaise > 0) {
        priorTotalPaise = pendingAmountPaise - currDuePaise;
      } else if (pendingAmountPaise > 0) {
        priorTotalPaise = pendingAmountPaise;
      } else if (monthlyRatePaise > 0) {
        priorTotalPaise = priorMonthsCount * monthlyRatePaise;
      }

      if (priorTotalPaise > 0) {
        const basePerMonth = Math.floor(priorTotalPaise / priorMonthsCount);
        let remainder = priorTotalPaise - basePerMonth * priorMonthsCount;

        for (let offset = priorMonthsCount; offset >= 1; offset--) {
          const targetMonth = shiftYearMonth(currMonth, -offset);
          if (targetMonth < ACTIVE_PENDING_BASELINE_MONTH) continue;
          const monthAmountPaise = basePerMonth + (remainder > 0 ? remainder : 0);
          remainder = 0;
          if (monthAmountPaise <= 0) continue;

          const existingMonthInv = await tx.invoice.findFirst({
            where: {
              customerId,
              accountingMonth: targetMonth,
              serviceScope: { in: [scopeLabel, 'COMBINED'] },
            },
          });

          if (!existingMonthInv) {
            const monthTag = targetMonth.replace('-', '');
            const billingDate = new Date(`${targetMonth}-01T09:00:00.000+05:30`);
            const dueDate = new Date(`${targetMonth}-10T23:59:59.000+05:30`);
            const currCombinedTot = currInv.cableChargePaise + currInv.internetChargePaise;
            const histCablePaise =
              scopeLabel === 'INTERNET'
                ? 0
                : scopeLabel === 'CABLE'
                ? monthAmountPaise
                : currCombinedTot > 0
                ? Math.round((monthAmountPaise * currInv.cableChargePaise) / currCombinedTot)
                : monthAmountPaise;
            const histNetPaise = scopeLabel === 'CABLE' ? 0 : monthAmountPaise - histCablePaise;
            await tx.invoice.create({
              data: {
                invoiceNumber: `IMP-${monthTag}-${scopeLabel.slice(0, 3)}-${String(customerId).padStart(4, '0')}`,
                customerId,
                accountingMonth: targetMonth,
                billingDate,
                dueDate,
                openingBalancePaise: 0,
                cableChargePaise: histCablePaise,
                internetChargePaise: histNetPaise,
                adjustmentPaise: 0,
                currentBillPaise: monthAmountPaise,
                totalPayablePaise: monthAmountPaise,
                paidAmountPaise: 0,
                creditAppliedPaise: 0,
                remainingDuePaise: monthAmountPaise,
                status: 'OVERDUE',
                isFinalized: false,
                serviceScope: scopeLabel,
                isHistorical: true,
                historicalServiceType: scopeLabel === 'COMBINED' ? null : scopeLabel,
                historicalSource: 'EXCEL_PENDING_IMPORT',
                amountSource: 'EXCEL_PENDING_IMPORT',
                historicalImportedAt: new Date(),
                lines: {
                  create: [
                    {
                      serviceType: scopeLabel === 'COMBINED' ? 'CABLE' : scopeLabel,
                      description: `Imported Pending Balance — ${formatMonthLabel(targetMonth)}`,
                      amountPaise: monthAmountPaise,
                    },
                  ],
                },
              },
            });
          }
        }
      }
      return;
    }

    // Single-month / lump-sum pending amount: permanently save on current month invoice if not yet added
    if (pendingAmountPaise > 0 && currInv.openingBalancePaise === 0 && currInv.paidAmountPaise === 0) {
      const newOpening = pendingAmountPaise;
      const newTotal = newOpening + currInv.currentBillPaise;
      const newRem = Math.max(0, newTotal - currInv.paidAmountPaise - currInv.creditAppliedPaise);
      await tx.invoice.update({
        where: { id: currInv.id },
        data: {
          openingBalancePaise: newOpening,
          totalPayablePaise: newTotal,
          remainingDuePaise: newRem,
          status: computeInvoiceStatus(newRem, currInv.paidAmountPaise, currInv.creditAppliedPaise, currInv.dueDate),
        },
      });
      await tx.invoiceLine.create({
        data: {
          invoiceId: currInv.id,
          serviceType: 'OPENING',
          description: 'Imported Pending Balance',
          amountPaise: newOpening,
        },
      });
    }
  };

  await prisma.$transaction(async (tx) => {
    for (const r of rows) {
      if (r.skip) {
        if (r.isDuplicate) duplicates++;
        else if (Array.isArray(r.errors) && r.errors.length > 0) invalid++;
        else skipped++;
        continue;
      }

      const cleanName = String(r.name || '').replace(/\s+/g, ' ').trim();
      if (['TOTAL', 'GRAND TOTAL', 'SUBTOTAL', 'SUB TOTAL', 'SUM'].includes(cleanName.toUpperCase())) {
        skipped++;
        continue;
      }

      const mobileVal = String(r.mobile || '').trim() || 'Not Provided';
      const isValidMobile = mobileVal === 'Not Provided' || mobileVal.replace(/\D/g, '').length >= 10;
      if (!cleanName || !isValidMobile) {
        invalid++;
        continue;
      }

      const cableEnabled =
        importServiceMode === 'INTERNET' ? false : importServiceMode === 'CABLE' ? true : Boolean(r.cableEnabled);
      const internetEnabled =
        importServiceMode === 'CABLE' ? false : importServiceMode === 'INTERNET' ? true : Boolean(r.internetEnabled);
      const cableChargePaise = cableEnabled ? rupeesToPaise(r.cableChargeRupees || 0) : 0;
      const internetChargePaise = internetEnabled ? rupeesToPaise(r.internetChargeRupees || 0) : 0;
      const pendingPaise = rupeesToPaise(r.openingBalanceRupees || 0);
      const pendingMonths = Math.min(24, Math.max(0, Math.floor(Number(r.pendingMonths || 0))));
      const scopeLabel: 'CABLE' | 'INTERNET' | 'COMBINED' =
        importServiceMode === 'CABLE' ? 'CABLE' : importServiceMode === 'INTERNET' ? 'INTERNET' : 'COMBINED';

      let code = String(r.customerCode || '').trim().toUpperCase();
      const matchedExistingId: number | null =
        typeof r.existingCustomerId === 'number' && r.existingCustomerId > 0
          ? r.existingCustomerId
          : code && existingCodes.has(code)
          ? existingCodes.get(code)!
          : null;

      if (matchedExistingId) {
        if (!updateExistingPending) {
          duplicates++;
          continue;
        }
        const existingCust = await tx.customer.findUnique({ where: { id: matchedExistingId } });
        if (!existingCust || existingCust.isDeleted) {
          invalid++;
          continue;
        }
        const monthlyRate =
          (existingCust.cableEnabled ? existingCust.cableChargePaise : 0) +
          (existingCust.internetEnabled ? existingCust.internetChargePaise : 0);
        await applyPendingImportToCustomerTx(
          tx,
          existingCust.id,
          monthlyRate || cableChargePaise + internetChargePaise,
          pendingPaise,
          pendingMonths,
          scopeLabel
        );
        updatedExisting++;
        continue;
      }

      if (!code) {
        while (existingCodes.has(`${prefix}${String(nextSeq).padStart(4, '0')}`.toUpperCase())) {
          nextSeq++;
        }
        code = `${prefix}${String(nextSeq++).padStart(4, '0')}`;
      }
      existingCodes.set(code, -1);

      const consented = Boolean(r.whatsappConsent);
      const consentNow = new Date();
      // If multiple pending months were imported as prior-month invoices, keep customer openingBalancePaise=0 so currMonth isn't double counted
      const customerOpeningPaise = pendingMonths > 1 ? 0 : pendingPaise;
      const created = await tx.customer.create({
        data: {
          customerCode: code,
          name: cleanName,
          mobile: mobileVal,
          alternateMobile: r.alternateMobile ? String(r.alternateMobile).trim() : null,
          address: String(r.address || 'Address Not Provided').trim(),
          area: String(r.area || 'General').trim(),
          status: ['ACTIVE', 'INACTIVE', 'SUSPENDED', 'DISCONNECTED'].includes(r.status) ? r.status : 'ACTIVE',
          cableEnabled,
          cableChargePaise,
          cableConnectionNo: cableEnabled ? r.cableConnectionNo || null : null,
          setTopBoxNo: cableEnabled ? r.setTopBoxNo || null : null,
          internetEnabled,
          internetChargePaise,
          internetUsername: internetEnabled ? r.internetUsername || null : null,
          internetPlanName: internetEnabled ? r.internetPlanName || null : null,
          internetSpeed: internetEnabled ? r.internetSpeed || null : null,
          openingBalancePaise: customerOpeningPaise,
          whatsappConsent: consented,
          whatsappConsentAt: consented ? consentNow : null,
          whatsappConsentSource: consented ? 'EXCEL_IMPORT' : null,
          remarks: r.remarks || null,
        },
      });
      existingCodes.set(code, created.id);

      if (consented) {
        await recordCustomerConsentChange(tx, {
          customerId: created.id,
          consented: true,
          source: 'EXCEL_IMPORT',
          actorId: req.authUser!.id,
          notes: 'Explicit opt-in column mapped during Excel import',
        });
      }

      await applyPendingImportToCustomerTx(
        tx,
        created.id,
        cableChargePaise + internetChargePaise,
        pendingPaise,
        pendingMonths,
        scopeLabel
      );
      imported++;
    }

    await writeAuditLog(
      {
        userId: req.authUser!.id,
        userRole: 'OWNER',
        actionType: 'CUSTOMERS_IMPORTED',
        entityType: 'Customer',
        entityId: 'BULK_IMPORT',
        newData: { total: rows.length, imported, updatedExisting, skipped, duplicates, invalid },
        ipAddress: req.ip,
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );
  });

  if (imported > 0 || updatedExisting > 0) {
    await enqueueGoogleSheetsSync({
      eventType: 'FULL_SYNC',
      entityType: 'Customer',
      entityId: 'BULK_IMPORT',
      reason: `Bulk imported ${imported} new and updated ${updatedExisting} customers`,
    });
  }

  return res.json({
    summary: {
      totalRows: rows.length,
      imported,
      updatedExisting,
      skipped,
      duplicates,
      invalid,
    },
  });
});

router.get('/', requireAuth, async (req, res) => {
  const prisma = getPrisma();
  const search = String(req.query.search || '').trim();
  const service = String(req.query.service || 'ALL');
  const area = String(req.query.area || 'ALL');
  const status = String(req.query.status || 'ALL');
  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = Math.min(1000, Math.max(10, Number(req.query.pageSize || 25)));
  const currMonth = getISTParts().yearMonth;

  const baseWhere: Record<string, unknown> = { isDeleted: false };
  if (status !== 'ALL') baseWhere.status = status;
  if (area !== 'ALL') baseWhere.area = area;

  if (search) {
    const qFilter = ciContains(search);
    baseWhere.OR = [
      { name: qFilter },
      { customerCode: qFilter },
      { setTopBoxNo: qFilter },
      { cableConnectionNo: qFilter },
      { internetUsername: qFilter },
      { internetPlanName: qFilter },
      { mobile: qFilter },
      { area: qFilter },
      { address: qFilter },
    ];
  }

  const where: Record<string, unknown> = { ...baseWhere };
  if (service === 'CABLE') where.cableEnabled = true;
  else if (service === 'INTERNET') where.internetEnabled = true;
  else if (service === 'BOTH') {
    where.cableEnabled = true;
    where.internetEnabled = true;
  }

  const [total, allCount, cableCount, internetCount, customers] = await Promise.all([
    prisma.customer.count({ where }),
    prisma.customer.count({ where: baseWhere }),
    prisma.customer.count({ where: { ...baseWhere, cableEnabled: true } }),
    prisma.customer.count({ where: { ...baseWhere, internetEnabled: true } }),
    prisma.customer.findMany({
      where,
      orderBy: { customerCode: 'asc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        invoices: {
          where: { accountingMonth: currMonth },
          take: 1,
        },
        credits: {
          where: { remainingPaise: { gt: 0 } },
        },
      },
    }),
  ]);

  const customerIds = customers.map((c) => c.id);
  const [latestPayments, unpaidInvoices] = customerIds.length
    ? await Promise.all([
        prisma.payment.findMany({
          where: {
            customerId: { in: customerIds },
            status: { in: ['CONFIRMED', 'FLAGGED'] },
          },
          orderBy: { paymentDate: 'desc' },
          distinct: ['customerId'],
          select: {
            customerId: true,
            paymentDate: true,
            amountPaise: true,
            method: true,
            receiptNumber: true,
          },
        }),
        prisma.invoice.findMany({
          where: {
            customerId: { in: customerIds },
            accountingMonth:
              currMonth >= ACTIVE_PENDING_BASELINE_MONTH
                ? { gte: ACTIVE_PENDING_BASELINE_MONTH, lte: currMonth }
                : { lte: currMonth },
            remainingDuePaise: { gt: 0 },
            status: { notIn: ['DEACTIVATED', 'CANCELLED'] },
            isDeactivatedInHistory: false,
          },
          orderBy: [{ accountingMonth: 'asc' }, { id: 'asc' }],
          select: {
            customerId: true,
            accountingMonth: true,
            openingBalancePaise: true,
            currentBillPaise: true,
            totalPayablePaise: true,
            paidAmountPaise: true,
            creditAppliedPaise: true,
            remainingDuePaise: true,
            status: true,
          },
        }),
      ])
    : [[], []];

  const latestPayMap = new Map(latestPayments.map((p) => [p.customerId, p]));
  const unpaidByCust = new Map<number, typeof unpaidInvoices>();
  for (const ui of unpaidInvoices) {
    const arr = unpaidByCust.get(ui.customerId) || [];
    arr.push(ui);
    unpaidByCust.set(ui.customerId, arr);
  }

  const enriched = customers.map((c) => {
    const inv = c.invoices[0];
    const custUnpaid = unpaidByCust.get(c.id) || [];
    const creditPaise = c.credits.reduce((s, cr) => s + cr.remainingPaise, 0);
    const isActive = c.status === 'ACTIVE';
    const planMonthlyPaise =
      (c.cableEnabled ? c.cableChargePaise : 0) + (c.internetEnabled ? c.internetChargePaise : 0);
    const monthlyBillPaise = isActive ? planMonthlyPaise : 0;
    const invValidDue =
      inv && inv.status !== 'DEACTIVATED' && inv.status !== 'CANCELLED' ? inv.remainingDuePaise : 0;
    const fallbackUnbilledDue = isActive ? monthlyBillPaise + c.openingBalancePaise : 0;
    const currentMonthDuePaise = inv ? invValidDue : fallbackUnbilledDue;
    const cumulativeOutstandingPaise =
      custUnpaid.length > 0
        ? custUnpaid.reduce((s, u) => s + u.remainingDuePaise, 0)
        : inv
        ? invValidDue
        : fallbackUnbilledDue;

    const pendingMonthsList = buildPendingMonthsList(custUnpaid, {
      monthlyBillPaise: monthlyBillPaise || planMonthlyPaise,
      fallbackMonth: !inv && custUnpaid.length === 0 && fallbackUnbilledDue > 0 ? currMonth : undefined,
      totalRemainingDuePaise:
        !inv && custUnpaid.length === 0 && fallbackUnbilledDue > 0 ? cumulativeOutstandingPaise : undefined,
    });

    const paidAmountPaise = inv ? inv.paidAmountPaise : 0;
    const totalPayablePaise = inv ? inv.totalPayablePaise : fallbackUnbilledDue;
    const prevPay = latestPayMap.get(c.id);

    return {
      ...c,
      invoices: undefined,
      credits: undefined,
      monthlyBillPaise,
      totalPayablePaise,
      paidAmountPaise,
      currentMonthDuePaise,
      remainingDuePaise: cumulativeOutstandingPaise,
      pendingMonthsCount: pendingMonthsList.length,
      pendingMonthsList,
      oldestUnpaidMonth: pendingMonthsList[0]?.accountingMonth ?? null,
      creditPaise,
      invoiceStatus:
        !isActive && cumulativeOutstandingPaise === 0
          ? 'DEACTIVATED'
          : pendingMonthsList.length > 1 && cumulativeOutstandingPaise > 0
          ? 'OVERDUE'
          : inv?.status || (cumulativeOutstandingPaise === 0 ? 'PAID' : 'UNPAID'),
      previousPayment: prevPay
        ? {
            paymentDate: prevPay.paymentDate.toISOString(),
            amountPaise: prevPay.amountPaise,
            method: prevPay.method,
            receiptNumber: prevPay.receiptNumber,
          }
        : null,
    };
  });

  return res.json({
    customers: enriched,
    total,
    counts: {
      all: allCount,
      cable: cableCount,
      internet: internetCount,
    },
    page,
    pageSize,
    totalPages: Math.ceil(total / pageSize),
  });
});

router.get('/:id', requireAuth, async (req: AuthedRequest, res) => {
  const prisma = getPrisma();
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid customer ID' });

  const customer = await prisma.customer.findUnique({
    where: { id },
    include: {
      assignedWorker: { select: { id: true, fullName: true, username: true } },
      subscriptions: { include: { servicePlan: true }, orderBy: { createdAt: 'desc' } },
      invoices: {
        include: {
          lines: true,
          allocations: {
            include: {
              payment: {
                select: {
                  id: true,
                  receiptNumber: true,
                  paymentDate: true,
                  method: true,
                  amountPaise: true,
                  status: true,
                },
              },
            },
            orderBy: { createdAt: 'asc' },
          },
        },
        orderBy: { accountingMonth: 'desc' },
        take: 120,
      },
      payments: {
        include: {
          collectedBy: { select: { id: true, fullName: true } },
          allocations: {
            include: { invoice: { select: { id: true, invoiceNumber: true, accountingMonth: true } } },
          },
        },
        orderBy: { paymentDate: 'desc' },
        take: 50,
      },
      adjustments: {
        include: { createdBy: { select: { fullName: true } } },
        orderBy: { createdAt: 'desc' },
        take: 15,
      },
      credits: { where: { remainingPaise: { gt: 0 } } },
      consentHistory: { orderBy: { createdAt: 'desc' }, take: 20 },
    },
  });

  if (!customer || customer.isDeleted) {
    return res.status(404).json({ error: 'Customer not found' });
  }

  const currentLedger = await getCustomerCurrentBalance(customer.id);

  let auditHistory: unknown[] = [];
  if (req.authUser?.role === 'OWNER') {
    auditHistory = await prisma.auditLog.findMany({
      where: { entityType: 'Customer', entityId: String(customer.id) },
      include: { user: { select: { fullName: true } } },
      orderBy: { createdAt: 'desc' },
      take: 20,
    });
  }

  return res.json({ customer, currentLedger, auditHistory });
});

router.post('/', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const parsed = customerBodySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Validation failed' });
  }

  const prisma = getPrisma();
  const d = parsed.data;
  const settings = await prisma.businessSettings.findUnique({ where: { id: 1 } });
  const prefix = settings?.customerIdPrefix || 'CN-';

  let code = d.customerCode?.toUpperCase();
  if (!code) {
    const count = await prisma.customer.count();
    code = `${prefix}${String(count + 1).padStart(4, '0')}`;
    while (await prisma.customer.findUnique({ where: { customerCode: code } })) {
      code = `${prefix}${String(Math.floor(1000 + Math.random() * 9000))}`;
    }
  } else {
    const dup = await prisma.customer.findUnique({ where: { customerCode: code } });
    if (dup) return res.status(409).json({ error: `Customer ID ${code} already exists.` });
  }

  const currMonth = getISTParts().yearMonth;
  const now = new Date();
  const consented = Boolean(d.whatsappConsent);
  const created = await prisma.$transaction(async (tx) => {
    const c = await tx.customer.create({
      data: {
        customerCode: code!,
        name: d.name,
        mobile: d.mobile,
        alternateMobile: d.alternateMobile || null,
        address: d.address,
        area: d.area,
        status: d.status,
        remarks: d.remarks || null,
        cableEnabled: d.cableEnabled,
        cableChargePaise: d.cableEnabled ? rupeesToPaise(d.cableChargeRupees) : 0,
        cableConnectionNo: d.cableConnectionNo || null,
        setTopBoxNo: d.setTopBoxNo || null,
        internetEnabled: d.internetEnabled,
        internetChargePaise: d.internetEnabled ? rupeesToPaise(d.internetChargeRupees) : 0,
        internetUsername: d.internetUsername || null,
        internetPlanName: d.internetPlanName || null,
        internetSpeed: d.internetSpeed || null,
        installationDate: d.installationDate || now,
        renewalDate: d.renewalDate || null,
        openingBalancePaise: rupeesToPaise(d.openingBalanceRupees),
        whatsappConsent: consented,
        whatsappConsentAt: consented ? now : null,
        whatsappConsentSource: consented ? 'OWNER_FORM' : null,
        whatsappConsentRevokedAt: null,
        assignedWorkerId: d.assignedWorkerId || null,
      },
    });

    if (consented) {
      await recordCustomerConsentChange(tx, {
        customerId: c.id,
        consented: true,
        source: 'OWNER_FORM',
        actorId: req.authUser!.id,
        notes: 'Owner confirmed explicit customer WhatsApp opt-in on creation',
      });
    }

    await syncCurrentMonthInvoiceAndSubscriptionsTx(tx, c);

    await writeAuditLog(
      {
        userId: req.authUser!.id,
        userRole: 'OWNER',
        actionType: 'CUSTOMER_CREATED',
        entityType: 'Customer',
        entityId: c.id,
        newData: { customerCode: c.customerCode, name: c.name, mobile: c.mobile, whatsappConsent: consented },
        ipAddress: req.ip,
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );

    return c;
  });

  await enqueueGoogleSheetsSync({
    eventType: 'CUSTOMER_UPSERT',
    entityType: 'Customer',
    entityId: created.id,
    reason: `Customer ${created.customerCode} created`,
  });

  return res.status(201).json({ customer: created });
});

router.put('/:id', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid customer ID' });

  const parsed = customerBodySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Validation failed' });
  }

  const prisma = getPrisma();
  const existing = await prisma.customer.findUnique({ where: { id } });
  if (!existing || existing.isDeleted) return res.status(404).json({ error: 'Customer not found' });

  const d = parsed.data;
  const nextCode = d.customerCode ? d.customerCode.toUpperCase() : existing.customerCode;
  if (nextCode !== existing.customerCode) {
    const dup = await prisma.customer.findFirst({
      where: { customerCode: nextCode, id: { not: id } },
      select: { id: true },
    });
    if (dup) return res.status(409).json({ error: `Customer ID ${nextCode} is already in use.` });
  }

  const newCablePaise = d.cableEnabled ? rupeesToPaise(d.cableChargeRupees) : 0;
  const newNetPaise = d.internetEnabled ? rupeesToPaise(d.internetChargeRupees) : 0;

  const updated = await prisma.$transaction(async (tx) => {
    const now = new Date();
    const consentChanged = d.whatsappConsent !== existing.whatsappConsent;
    const c = await tx.customer.update({
      where: { id },
      data: {
        customerCode: nextCode,
        name: d.name,
        mobile: d.mobile,
        alternateMobile: d.alternateMobile || null,
        address: d.address,
        area: d.area,
        status: d.status,
        remarks: d.remarks || null,
        cableEnabled: d.cableEnabled,
        cableChargePaise: newCablePaise,
        cableConnectionNo: d.cableConnectionNo || null,
        setTopBoxNo: d.setTopBoxNo || null,
        internetEnabled: d.internetEnabled,
        internetChargePaise: newNetPaise,
        internetUsername: d.internetUsername || null,
        internetPlanName: d.internetPlanName || null,
        internetSpeed: d.internetSpeed || null,
        ...(d.installationDate !== undefined ? { installationDate: d.installationDate } : {}),
        ...(d.renewalDate !== undefined ? { renewalDate: d.renewalDate } : {}),
        openingBalancePaise: rupeesToPaise(d.openingBalanceRupees),
        whatsappConsent: d.whatsappConsent,
        ...(consentChanged
          ? d.whatsappConsent
            ? {
                whatsappConsentAt: now,
                whatsappConsentSource: 'OWNER_FORM',
                whatsappConsentRevokedAt: null,
              }
            : {
                whatsappConsentRevokedAt: now,
              }
          : {}),
        assignedWorkerId: d.assignedWorkerId ?? null,
      },
    });

    if (consentChanged) {
      await recordCustomerConsentChange(tx, {
        customerId: c.id,
        consented: d.whatsappConsent,
        source: 'OWNER_FORM',
        actorId: req.authUser!.id,
        notes: d.whatsappConsent
          ? 'Owner confirmed explicit customer WhatsApp opt-in'
          : 'Owner revoked customer WhatsApp consent',
      });
    }

    await syncCurrentMonthInvoiceAndSubscriptionsTx(tx, c);

    await writeAuditLog(
      {
        userId: req.authUser!.id,
        userRole: 'OWNER',
        actionType:
          existing.cableChargePaise !== newCablePaise || existing.internetChargePaise !== newNetPaise
            ? 'PRICE_CHANGED'
            : 'CUSTOMER_UPDATED',
        entityType: 'Customer',
        entityId: c.id,
        previousData: {
          customerCode: existing.customerCode,
          name: existing.name,
          mobile: existing.mobile,
          area: existing.area,
          status: existing.status,
          cableEnabled: existing.cableEnabled,
          cableChargePaise: existing.cableChargePaise,
          internetEnabled: existing.internetEnabled,
          internetChargePaise: existing.internetChargePaise,
          setTopBoxNo: existing.setTopBoxNo,
          internetUsername: existing.internetUsername,
          internetPlanName: existing.internetPlanName,
        },
        newData: {
          customerCode: c.customerCode,
          name: c.name,
          mobile: c.mobile,
          area: c.area,
          status: c.status,
          cableEnabled: c.cableEnabled,
          cableChargePaise: c.cableChargePaise,
          internetEnabled: c.internetEnabled,
          internetChargePaise: c.internetChargePaise,
          setTopBoxNo: c.setTopBoxNo,
          internetUsername: c.internetUsername,
          internetPlanName: c.internetPlanName,
        },
        ipAddress: req.ip,
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );

    return c;
  });

  await enqueueGoogleSheetsSync({
    eventType: 'CUSTOMER_UPSERT',
    entityType: 'Customer',
    entityId: updated.id,
    reason: `Customer ${updated.customerCode} updated`,
  });

  return res.json({ customer: updated });
});

router.patch('/:id/status', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  const schema = z.object({ status: z.enum(['ACTIVE', 'INACTIVE', 'SUSPENDED', 'DISCONNECTED']), reason: z.string().optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid status' });

  const prisma = getPrisma();
  const existing = await prisma.customer.findUnique({ where: { id } });
  if (!existing || existing.isDeleted) return res.status(404).json({ error: 'Customer not found' });

  const updated = await prisma.$transaction(async (tx) => {
    const c = await tx.customer.update({
      where: { id },
      data: { status: parsed.data.status },
    });

    await syncCurrentMonthInvoiceAndSubscriptionsTx(tx, c);

    await writeAuditLog(
      {
        userId: req.authUser!.id,
        userRole: 'OWNER',
        actionType: 'CUSTOMER_STATUS_CHANGED',
        entityType: 'Customer',
        entityId: id,
        previousData: { status: existing.status },
        newData: { status: parsed.data.status },
        reason: parsed.data.reason || null,
        ipAddress: req.ip,
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );

    return c;
  });

  await enqueueGoogleSheetsSync({
    eventType: 'CUSTOMER_UPSERT',
    entityType: 'Customer',
    entityId: updated.id,
    reason: `Customer ${updated.customerCode} status changed to ${parsed.data.status}`,
  });

  return res.json({ customer: updated });
});

router.delete('/:id', requireAuth, requireRole('OWNER'), async (req: AuthedRequest, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid customer ID' });

  const prisma = getPrisma();
  const existing = await prisma.customer.findUnique({ where: { id } });
  if (!existing || existing.isDeleted) return res.status(404).json({ error: 'Customer not found' });

  const [paymentCount, unpaidInvoiceCount] = await Promise.all([
    prisma.payment.count({
      where: { customerId: id, status: { in: ['CONFIRMED', 'FLAGGED', 'PENDING_APPROVAL'] } },
    }),
    prisma.invoice.count({
      where: { customerId: id, remainingDuePaise: { gt: 0 } },
    }),
  ]);
  if (paymentCount > 0) {
    return res.status(400).json({
      error: 'Customers with recorded payments cannot be archived. Set their status to Disconnected or Inactive instead.',
    });
  }
  if (unpaidInvoiceCount > 0) {
    return res.status(400).json({
      error: 'Customers with pending unpaid balances cannot be archived. Clear or adjust dues with an audit note, or set status to Disconnected.',
    });
  }

  await prisma.$transaction(async (tx) => {
    await tx.customer.update({
      where: { id },
      data: { isDeleted: true, status: 'DISCONNECTED' },
    });

    await writeAuditLog(
      {
        userId: req.authUser!.id,
        userRole: 'OWNER',
        actionType: 'CUSTOMER_ARCHIVED',
        entityType: 'Customer',
        entityId: id,
        previousData: { customerCode: existing.customerCode, name: existing.name, status: existing.status },
        newData: { isDeleted: true, status: 'DISCONNECTED' },
        ipAddress: req.ip,
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );
  });

  await enqueueGoogleSheetsSync({
    eventType: 'FULL_SYNC',
    entityType: 'Customer',
    entityId: id,
    reason: `Customer ${existing.customerCode} archived`,
  });

  return res.json({ ok: true });
});

export default router;
