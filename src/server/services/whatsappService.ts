import type { Prisma } from '@prisma/client';
import { getPrisma } from '../db.ts';
import {
  ACTIVE_PENDING_BASELINE_MONTH,
  addISTDaysToIsoDate,
  formatDateDDMMYYYY,
  getISTParts,
} from '../../shared/date.ts';
import {
  buildWhatsAppClickToChatUrl,
  buildWhatsAppTemplateMessage,
  formatIndianWhatsAppNumber,
} from '../../shared/whatsapp.ts';
import { buildPendingMonthsList } from './ledgerService.ts';

export function normalizeWhatsAppPhone(rawPhone: string | null | undefined): string | null {
  return formatIndianWhatsAppNumber(rawPhone);
}

export async function recordCustomerConsentChange(
  db: Prisma.TransactionClient | ReturnType<typeof getPrisma>,
  params: {
    customerId: number;
    consented: boolean;
    source: string;
    actorId?: number | null;
    notes?: string | null;
  }
) {
  await db.whatsAppConsentLog.create({
    data: {
      customerId: params.customerId,
      consented: params.consented,
      source: params.source,
      actorId: params.actorId ?? null,
      notes: params.notes ?? null,
    },
  });
}

export interface RollingDueCustomerItem {
  id: number;
  customerCode: string;
  name: string;
  mobile: string;
  normalizedPhone: string | null;
  area: string;
  whatsappConsent: boolean;
  lastPaymentDate: string | null;
  lastPaymentAmountPaise: number | null;
  lastPaymentMethod: string | null;
  nextPaymentDueDate: string;
  lastPaymentFormatted: string;
  nextPaymentDueFormatted: string;
  dueIsoDate: string;
  dueBucket: 'OVERDUE' | 'DUE_TODAY' | 'DUE_SOON' | 'DUE_IN_3_DAYS';
  monthlyChargePaise: number;
  remainingDuePaise: number;
  pendingMonthsCount: number;
  pendingMonthsLabels: string[];
  cableEnabled: boolean;
  internetEnabled: boolean;
  serviceLabel: string;
  messageText: string;
  clickToChatUrl: string | null;
}

export async function getRollingCycleDueReminders(
  now: Date = new Date(),
  service: 'ALL' | 'CABLE' | 'INTERNET' = 'ALL'
) {
  const prisma = getPrisma();
  const ist = getISTParts(now);
  const todayIstDate = ist.isoDate;
  const threeDaysIstDate = addISTDaysToIsoDate(todayIstDate, 3);
  const currentMonth = ist.yearMonth;

  const customerWhere: Prisma.CustomerWhereInput = {
    isDeleted: false,
    status: 'ACTIVE',
    nextPaymentDueDate: { not: null },
  };
  if (service === 'CABLE') customerWhere.cableEnabled = true;
  else if (service === 'INTERNET') customerWhere.internetEnabled = true;

  const [settings, activeWithCycle] = await Promise.all([
    prisma.businessSettings.findUnique({ where: { id: 1 } }),
    prisma.customer.findMany({
      where: customerWhere,
      include: {
        invoices: {
          where: {
            accountingMonth:
              currentMonth >= ACTIVE_PENDING_BASELINE_MONTH
                ? { gte: ACTIVE_PENDING_BASELINE_MONTH, lte: currentMonth }
                : { lte: currentMonth },
            remainingDuePaise: { gt: 0 },
            status: { notIn: ['DEACTIVATED', 'CANCELLED'] },
            isDeactivatedInHistory: false,
          },
          orderBy: { accountingMonth: 'asc' },
        },
        payments: {
          where: { status: { in: ['CONFIRMED', 'FLAGGED'] } },
          orderBy: { paymentDate: 'desc' },
          take: 1,
          select: { amountPaise: true, method: true, paymentDate: true },
        },
      },
      orderBy: [{ nextPaymentDueDate: 'asc' }, { name: 'asc' }],
    }),
  ]);

  const businessName = settings?.businessName?.trim() || 'CableNet Manager';
  const dueToday: RollingDueCustomerItem[] = [];
  const dueIn3Days: RollingDueCustomerItem[] = [];
  const upcomingCollectionDue: RollingDueCustomerItem[] = [];

  for (const c of activeWithCycle) {
    if (!c.nextPaymentDueDate) continue;
    const dueIst = getISTParts(c.nextPaymentDueDate).isoDate;
    if (dueIst > threeDaysIstDate) continue;

    const dueBucket: RollingDueCustomerItem['dueBucket'] =
      dueIst < todayIstDate
        ? 'OVERDUE'
        : dueIst === todayIstDate
        ? 'DUE_TODAY'
        : dueIst === threeDaysIstDate
        ? 'DUE_IN_3_DAYS'
        : 'DUE_SOON';

    const monthlyChargePaise =
      (c.cableEnabled ? c.cableChargePaise : 0) + (c.internetEnabled ? c.internetChargePaise : 0);
    const lastPay = c.payments[0];
    const remainingDuePaise =
      c.invoices.length > 0
        ? c.invoices.reduce((s, inv) => s + inv.remainingDuePaise, 0)
        : 0;
    const pendingList = buildPendingMonthsList(c.invoices, {
      monthlyBillPaise: monthlyChargePaise,
    });
    const pendingMonthsCount = pendingList.length;
    const pendingMonthsLabels = pendingList.map((pm) => pm.monthLabel);
    const normalizedPhone = formatIndianWhatsAppNumber(c.mobile);
    const nextPaymentDueFormatted = formatDateDDMMYYYY(c.nextPaymentDueDate);
    const lastPaymentFormatted = formatDateDDMMYYYY(c.lastPaymentDate || lastPay?.paymentDate);
    const serviceLabel =
      c.cableEnabled && c.internetEnabled
        ? 'Cable TV & Internet'
        : c.internetEnabled
        ? 'Internet Broadband'
        : 'Cable TV';

    const messageText = buildWhatsAppTemplateMessage(
      'MONTHLY_REMINDER',
      {
        id: c.id,
        customerCode: c.customerCode,
        name: c.name,
        mobile: c.mobile,
        area: c.area,
        remainingDuePaise,
        monthlyBillPaise: monthlyChargePaise,
        pendingMonthsCount,
        pendingMonthsLabels,
        dueDateText: nextPaymentDueFormatted,
        serviceLabel,
      },
      businessName
    );

    const clickToChatUrl = buildWhatsAppClickToChatUrl(c.mobile, messageText);

    const item: RollingDueCustomerItem = {
      id: c.id,
      customerCode: c.customerCode,
      name: c.name,
      mobile: c.mobile,
      normalizedPhone,
      area: c.area,
      whatsappConsent: c.whatsappConsent,
      lastPaymentDate: c.lastPaymentDate ? c.lastPaymentDate.toISOString() : null,
      lastPaymentAmountPaise: lastPay?.amountPaise ?? null,
      lastPaymentMethod: lastPay?.method ?? null,
      nextPaymentDueDate: c.nextPaymentDueDate.toISOString(),
      lastPaymentFormatted,
      nextPaymentDueFormatted,
      dueIsoDate: dueIst,
      dueBucket,
      monthlyChargePaise,
      remainingDuePaise,
      pendingMonthsCount,
      pendingMonthsLabels,
      cableEnabled: c.cableEnabled,
      internetEnabled: c.internetEnabled,
      serviceLabel,
      messageText,
      clickToChatUrl,
    };

    upcomingCollectionDue.push(item);

    if (dueIst === todayIstDate) dueToday.push(item);
    else if (dueIst === threeDaysIstDate) dueIn3Days.push(item);
  }

  return {
    businessName,
    todayIstDate,
    threeDaysIstDate,
    dueToday,
    dueIn3Days,
    upcomingCollectionDue,
    activeCustomersWithRollingCycle: activeWithCycle.length,
    optedInWithRollingCycle: activeWithCycle.filter((c) => c.whatsappConsent).length,
  };
}
