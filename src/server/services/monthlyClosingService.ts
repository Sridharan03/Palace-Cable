import { getPrisma } from '../db.ts';
import { writeAuditLog } from '../audit.ts';
import { formatMonthLabel, getISTParts, shiftYearMonth } from '../../shared/date.ts';
import { prepareMonthEndClosing } from './closingService.ts';

export interface AutoCloseResult {
  billingPeriod: string;
  monthLabel: string;
  alreadyClosed: boolean;
  periodStatus: string;
  closingStatus: string;
  snapshotRef: string;
  totalBillingPaise: number;
  totalCollectionsPaise: number;
  totalClosingOutstandingPaise: number;
  exceptionCount: number;
}

export async function isMonthClosedForEntries(accountingMonth: string): Promise<boolean> {
  const prisma = getPrisma();
  const [period, closing] = await Promise.all([
    prisma.billingPeriod.findUnique({ where: { billingPeriod: accountingMonth } }),
    prisma.monthlyClosing.findUnique({ where: { accountingMonth } }),
  ]);

  if (period?.status === 'CLOSED') return true;
  if (closing && (closing.status === 'APPROVED' || closing.status === 'FINALIZED')) return true;
  return false;
}

export async function autoCloseMonth(
  billingPeriod: string,
  options: {
    actorId?: number | null;
    actorRole?: string;
    reason?: string;
  } = {}
): Promise<AutoCloseResult> {
  if (!/^\d{4}-\d{2}$/.test(billingPeriod)) {
    throw new Error('Invalid billingPeriod format. Expected YYYY-MM.');
  }

  const prisma = getPrisma();
  const monthLabel = formatMonthLabel(billingPeriod);

  const [existingPeriod, existingClosing] = await Promise.all([
    prisma.billingPeriod.findUnique({ where: { billingPeriod } }),
    prisma.monthlyClosing.findUnique({ where: { accountingMonth: billingPeriod } }),
  ]);

  // Idempotent guard: never overwrite a finalized month or re-close an already closed period
  if (
    existingPeriod?.status === 'CLOSED' &&
    existingClosing &&
    ['READY_FOR_APPROVAL', 'APPROVED', 'FINALIZED'].includes(existingClosing.status)
  ) {
    return {
      billingPeriod,
      monthLabel,
      alreadyClosed: true,
      periodStatus: existingPeriod.status,
      closingStatus: existingClosing.status,
      snapshotRef: existingClosing.snapshotRef,
      totalBillingPaise: existingClosing.totalMonthlyBillingPaise,
      totalCollectionsPaise: existingClosing.totalCollectionsPaise,
      totalClosingOutstandingPaise: existingClosing.totalClosingOutstandingPaise,
      exceptionCount: existingClosing.exceptionCount,
    };
  }

  const actorId = options.actorId ?? 0;
  const actorRole = options.actorRole ?? 'SYSTEM';

  // Generate/reconcile invoices, missing collections, pending approvals & closing summary
  const closing = await prepareMonthEndClosing(billingPeriod, actorId, actorRole);

  // Atomically mark BillingPeriod as CLOSED inside a transaction
  const now = new Date();
  const period = await prisma.$transaction(async (tx) => {
    const upserted = await tx.billingPeriod.upsert({
      where: { billingPeriod },
      update: {
        status: 'CLOSED',
        closedAt: now,
        cutoffAt: now,
        reportGeneratedAt: now,
        autoClosed: actorRole === 'SYSTEM',
        notes: options.reason || `Closed for ${monthLabel}; report prepared for owner approval.`,
      },
      create: {
        billingPeriod,
        monthLabel,
        status: 'CLOSED',
        startedAt: now,
        closedAt: now,
        cutoffAt: now,
        reportGeneratedAt: now,
        autoClosed: actorRole === 'SYSTEM',
        notes: options.reason || `Closed for ${monthLabel}; report prepared for owner approval.`,
      },
    });

    await writeAuditLog(
      {
        userId: actorId > 0 ? actorId : null,
        userRole: actorRole,
        actionType: 'BILLING_PERIOD_CLOSED',
        entityType: 'BillingPeriod',
        entityId: billingPeriod,
        newData: {
          billingPeriod,
          status: 'CLOSED',
          snapshotRef: closing.snapshotRef,
          totalMonthlyBillingPaise: closing.totalMonthlyBillingPaise,
          totalCollectionsPaise: closing.totalCollectionsPaise,
          totalClosingOutstandingPaise: closing.totalClosingOutstandingPaise,
          exceptionCount: closing.exceptionCount,
        },
        reason: options.reason || 'Automatic month-end closing cutoff',
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );

    return upserted;
  });

  return {
    billingPeriod,
    monthLabel,
    alreadyClosed: false,
    periodStatus: period.status,
    closingStatus: closing.status,
    snapshotRef: closing.snapshotRef,
    totalBillingPaise: closing.totalMonthlyBillingPaise,
    totalCollectionsPaise: closing.totalCollectionsPaise,
    totalClosingOutstandingPaise: closing.totalClosingOutstandingPaise,
    exceptionCount: closing.exceptionCount,
  };
}

export async function getMonthlyCycleOverview() {
  const prisma = getPrisma();
  const ist = getISTParts();
  const currMonth = ist.yearMonth;
  const prevMonth = shiftYearMonth(currMonth, -1);

  const [currPeriod, prevPeriod, prevClosing, currClosing, recentPeriods] = await Promise.all([
    prisma.billingPeriod.findUnique({ where: { billingPeriod: currMonth } }),
    prisma.billingPeriod.findUnique({ where: { billingPeriod: prevMonth } }),
    prisma.monthlyClosing.findUnique({
      where: { accountingMonth: prevMonth },
      include: { approvedBy: { select: { fullName: true } } },
    }),
    prisma.monthlyClosing.findUnique({
      where: { accountingMonth: currMonth },
      include: { approvedBy: { select: { fullName: true } } },
    }),
    prisma.billingPeriod.findMany({ orderBy: { billingPeriod: 'desc' }, take: 12 }),
  ]);

  return {
    currentMonth: currMonth,
    currentMonthLabel: formatMonthLabel(currMonth),
    previousMonth: prevMonth,
    previousMonthLabel: formatMonthLabel(prevMonth),
    currentPeriod: currPeriod,
    previousPeriod: prevPeriod,
    previousClosing: prevClosing,
    currentClosing: currClosing,
    periods: recentPeriods,
    todayIST: ist.isoDate,
  };
}
