import { getPrisma } from '../db.ts';
import { createNotification, writeAuditLog } from '../audit.ts';
import { formatMonthLabel, getISTParts, shiftYearMonth } from '../../shared/date.ts';
import { generateMonthlyInvoicesForAllActive } from './ledgerService.ts';
import { autoCloseMonth, type AutoCloseResult } from './monthlyClosingService.ts';

export interface StartMonthResult {
  billingPeriod: string;
  monthLabel: string;
  alreadyStarted: boolean;
  totalInvoicesCreated: number;
  totalChecked: number;
  previousMonthClosed?: AutoCloseResult | null;
}

export async function startNewBillingPeriod(
  billingPeriod: string,
  options: {
    actorId?: number | null;
    actorRole?: string;
    closePreviousIfOpen?: boolean;
  } = {}
): Promise<StartMonthResult> {
  if (!/^\d{4}-\d{2}$/.test(billingPeriod)) {
    throw new Error('Invalid billingPeriod format. Expected YYYY-MM.');
  }

  const prisma = getPrisma();
  const monthLabel = formatMonthLabel(billingPeriod);
  const prevMonth = shiftYearMonth(billingPeriod, -1);

  let previousMonthClosed: AutoCloseResult | null = null;
  if (options.closePreviousIfOpen !== false) {
    const [prevInvCount, prevPayCount, prevPeriod] = await Promise.all([
      prisma.invoice.count({ where: { accountingMonth: prevMonth } }),
      prisma.payment.count({ where: { accountingMonth: prevMonth } }),
      prisma.billingPeriod.findUnique({ where: { billingPeriod: prevMonth } }),
    ]);

    if ((prevInvCount > 0 || prevPayCount > 0) && prevPeriod?.status !== 'CLOSED' && prevPeriod?.status !== 'REOPENED') {
      previousMonthClosed = await autoCloseMonth(prevMonth, {
        actorId: options.actorId,
        actorRole: options.actorRole || 'SYSTEM',
        reason: `Auto-closed ${formatMonthLabel(prevMonth)} before starting ${monthLabel}`,
      });
    }
  }

  const existingPeriod = await prisma.billingPeriod.findUnique({
    where: { billingPeriod },
  });

  // Always check if any new active/carry-forward invoices need creation for this open period,
  // while never resetting/deleting existing payments or invoices.
  const billingRun = await generateMonthlyInvoicesForAllActive(billingPeriod);

  if (existingPeriod && existingPeriod.status === 'OPEN') {
    if (billingRun.createdCount > 0) {
      await prisma.billingPeriod.update({
        where: { billingPeriod },
        data: {
          totalInvoicesCreated: existingPeriod.totalInvoicesCreated + billingRun.createdCount,
        },
      });
    }
    return {
      billingPeriod,
      monthLabel,
      alreadyStarted: true,
      totalInvoicesCreated: billingRun.createdCount,
      totalChecked: billingRun.totalChecked,
      previousMonthClosed,
    };
  }

  const actorId = options.actorId ?? null;
  const actorRole = options.actorRole || 'SYSTEM';
  const now = new Date();

  await prisma.$transaction(async (tx) => {
    await tx.billingPeriod.upsert({
      where: { billingPeriod },
      update: {
        status: 'OPEN',
        totalInvoicesCreated: { increment: billingRun.createdCount },
        autoStarted: actorRole === 'SYSTEM',
        notes: `${monthLabel} active billing & collection period started`,
      },
      create: {
        billingPeriod,
        monthLabel,
        status: 'OPEN',
        startedAt: now,
        totalInvoicesCreated: billingRun.createdCount,
        autoStarted: actorRole === 'SYSTEM',
        notes: `${monthLabel} active billing & collection period started`,
      },
    });

    await writeAuditLog(
      {
        userId: actorId,
        userRole: actorRole,
        actionType: 'BILLING_PERIOD_STARTED',
        entityType: 'BillingPeriod',
        entityId: billingPeriod,
        newData: {
          billingPeriod,
          monthLabel,
          totalChecked: billingRun.totalChecked,
          createdInvoices: billingRun.createdCount,
        },
        reason: `Initialized ${monthLabel} billing cycle with carry-forward balances`,
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );

    await createNotification(
      {
        targetRole: 'OWNER',
        title: `${monthLabel} Billing Period Started`,
        message: `${billingRun.createdCount} new monthly bills prepared (${billingRun.totalChecked} accounts checked). Previous unpaid balances carried forward; monthly counters start fresh at ₹0.`,
        category: 'CLOSING',
        linkPath: '/owner/monthly-accounts',
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );
  });

  return {
    billingPeriod,
    monthLabel,
    alreadyStarted: false,
    totalInvoicesCreated: billingRun.createdCount,
    totalChecked: billingRun.totalChecked,
    previousMonthClosed,
  };
}

export async function catchUpMonthlyCycle(now: Date = new Date()): Promise<{
  currentMonth: string;
  closedMonths: AutoCloseResult[];
  startedCurrentMonth: StartMonthResult;
  alreadyUpToDate: boolean;
}> {
  const prisma = getPrisma();
  const ist = getISTParts(now);
  const currMonth = ist.yearMonth;

  // Find all non-historical accountingMonths (< currMonth) from live billing invoices, payments, or open billing periods
  // Historical / pending-import invoices (isHistorical: true) must NOT trigger auto-closing or fabricate bills for all other customers.
  const [invMonths, payMonths, openPeriods] = await Promise.all([
    prisma.invoice.findMany({
      where: { accountingMonth: { lt: currMonth }, isHistorical: false },
      distinct: ['accountingMonth'],
      select: { accountingMonth: true },
    }),
    prisma.payment.findMany({
      where: { accountingMonth: { lt: currMonth }, isHistorical: false },
      distinct: ['accountingMonth'],
      select: { accountingMonth: true },
    }),
    prisma.billingPeriod.findMany({
      where: { billingPeriod: { lt: currMonth }, status: 'OPEN' },
      select: { billingPeriod: true },
    }),
  ]);

  const priorMonthSet = new Set<string>([
    ...invMonths.map((r) => r.accountingMonth),
    ...payMonths.map((r) => r.accountingMonth),
    ...openPeriods.map((r) => r.billingPeriod),
  ]);

  const sortedPriorMonths = Array.from(priorMonthSet).sort();
  const closedMonths: AutoCloseResult[] = [];

  for (const m of sortedPriorMonths) {
    const period = await prisma.billingPeriod.findUnique({ where: { billingPeriod: m } });
    if (period && (period.status === 'CLOSED' || period.status === 'REOPENED')) {
      continue;
    }
    const closed = await autoCloseMonth(m, {
      actorRole: 'SYSTEM',
      reason: `Automatic month-end closing catch-up before ${formatMonthLabel(currMonth)}`,
    });
    if (!closed.alreadyClosed) {
      closedMonths.push(closed);
    }
  }

  const startedCurrentMonth = await startNewBillingPeriod(currMonth, {
    actorRole: 'SYSTEM',
    closePreviousIfOpen: false, // already handled cleanly above
  });

  return {
    currentMonth: currMonth,
    closedMonths,
    startedCurrentMonth,
    alreadyUpToDate: closedMonths.length === 0 && startedCurrentMonth.alreadyStarted,
  };
}

let monthlyCycleTimer: NodeJS.Timeout | null = null;
let monthlyCycleRunning = false;

export function startMonthlyCycleScheduler() {
  if (monthlyCycleTimer) return;

  const enabledRaw = (process.env.MONTHLY_AUTOMATION_ENABLED ?? 'true').trim().toLowerCase();
  if (enabledRaw === 'false' || enabledRaw === '0' || enabledRaw === 'no') {
    return;
  }

  const tick = async () => {
    if (monthlyCycleRunning) return;
    monthlyCycleRunning = true;
    try {
      const now = new Date();
      const ist = getISTParts(now);
      const daysInMonth = new Date(Date.UTC(ist.year, ist.month, 0)).getUTCDate();

      await catchUpMonthlyCycle(now);

      if (ist.day === daysInMonth && (ist.hour > 23 || (ist.hour === 23 && ist.minute >= 30))) {
        await autoCloseMonth(ist.yearMonth, {
          actorRole: 'SYSTEM',
          reason: `Automatic month-end cutoff closing on ${ist.isoDate}`,
        });
      }
    } catch (err) {
      console.error('[Monthly Cycle] Scheduler tick error:', err);
    } finally {
      monthlyCycleRunning = false;
    }
  };

  console.log('[Monthly Cycle Scheduler] Started (Asia/Kolkata)');
  monthlyCycleTimer = setInterval(() => {
    void tick();
  }, 15 * 60 * 1000);
}

