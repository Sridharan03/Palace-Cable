import crypto from 'crypto';
import type { Prisma } from '@prisma/client';
import { getPrisma } from '../db.ts';
import { createNotification, writeAuditLog } from '../audit.ts';
import { addISTCalendarDays, formatMonthLabel, getISTParts, shiftYearMonth } from '../../shared/date.ts';

type Tx = Prisma.TransactionClient;

export function computeInvoiceStatus(
  remainingDuePaise: number,
  paidAmountPaise: number,
  creditAppliedPaise: number,
  dueDate: Date,
  hasOverpaymentCredit = false
): string {
  if (hasOverpaymentCredit && remainingDuePaise === 0) {
    return 'CREDIT';
  }
  if (remainingDuePaise <= 0) {
    return 'PAID';
  }
  const now = new Date();
  if (now > dueDate) {
    return 'OVERDUE';
  }
  if (paidAmountPaise > 0 || creditAppliedPaise > 0) {
    return 'PARTIAL';
  }
  return 'UNPAID';
}

export async function ensureMonthlyInvoiceForCustomer(
  tx: Tx,
  customerId: number,
  accountingMonth: string
) {
  const existing = await tx.invoice.findUnique({
    where: { customerId_accountingMonth: { customerId, accountingMonth } },
    include: { lines: true, allocations: true },
  });
  if (existing) return existing;

  const customer = await tx.customer.findUnique({ where: { id: customerId } });
  if (!customer || customer.isDeleted) {
    throw new Error('Customer not found');
  }

  const settings = await tx.businessSettings.findUnique({ where: { id: 1 } });
  const billingDay = Math.min(28, Math.max(1, settings?.monthlyBillingDay ?? 1));
  const dueDay = Math.min(28, Math.max(1, settings?.paymentDueDay ?? 10));

  const billingDate = new Date(`${accountingMonth}-${String(billingDay).padStart(2, '0')}T09:00:00.000+05:30`);
  const dueDate = new Date(`${accountingMonth}-${String(dueDay).padStart(2, '0')}T23:59:59.000+05:30`);

  // Determine opening balance from previous month invoice or snapshot or customer opening balance
  const prevMonth = shiftYearMonth(accountingMonth, -1);
  const prevInvoice = await tx.invoice.findUnique({
    where: { customerId_accountingMonth: { customerId, accountingMonth: prevMonth } },
  });

  let openingBalancePaise = 0;
  if (prevInvoice) {
    openingBalancePaise = prevInvoice.remainingDuePaise;
  } else {
    const anyPriorInvoice = await tx.invoice.findFirst({
      where: { customerId, accountingMonth: { lt: accountingMonth } },
      orderBy: { accountingMonth: 'desc' },
    });
    if (anyPriorInvoice) {
      openingBalancePaise = anyPriorInvoice.remainingDuePaise;
    } else {
      openingBalancePaise = customer.openingBalancePaise;
    }
  }

  const isActive = customer.status === 'ACTIVE';
  const cableChargePaise = isActive && customer.cableEnabled ? customer.cableChargePaise : 0;
  const internetChargePaise = isActive && customer.internetEnabled ? customer.internetChargePaise : 0;
  const currentBillPaise = cableChargePaise + internetChargePaise;
  const totalPayablePaise = openingBalancePaise + currentBillPaise;

  // Apply available CustomerCredit automatically
  let creditAppliedPaise = 0;
  if (totalPayablePaise > 0) {
    const credits = await tx.customerCredit.findMany({
      where: { customerId, remainingPaise: { gt: 0 } },
      orderBy: { createdAt: 'asc' },
    });
    let needed = totalPayablePaise;
    for (const cr of credits) {
      if (needed <= 0) break;
      const take = Math.min(needed, cr.remainingPaise);
      await tx.customerCredit.update({
        where: { id: cr.id },
        data: { remainingPaise: cr.remainingPaise - take },
      });
      creditAppliedPaise += take;
      needed -= take;
    }
  }

  const remainingDuePaise = Math.max(0, totalPayablePaise - creditAppliedPaise);
  const status = computeInvoiceStatus(remainingDuePaise, 0, creditAppliedPaise, dueDate);

  const monthTag = accountingMonth.replace('-', '');
  const countInMonth = await tx.invoice.count({ where: { accountingMonth } });
  const invoiceNumber = `INV-${monthTag}-${String(countInMonth + 1).padStart(4, '0')}-${customer.id}`;

  const linesData: Array<{ serviceType: string; description: string; amountPaise: number }> = [];
  if (openingBalancePaise > 0) {
    linesData.push({
      serviceType: 'OPENING',
      description: `Opening / Previous Balance`,
      amountPaise: openingBalancePaise,
    });
  }
  if (cableChargePaise > 0) {
    linesData.push({
      serviceType: 'CABLE',
      description: 'Monthly Cable TV Subscription',
      amountPaise: cableChargePaise,
    });
  }
  if (internetChargePaise > 0) {
    linesData.push({
      serviceType: 'INTERNET',
      description: customer.internetPlanName
        ? `Internet: ${customer.internetPlanName}${customer.internetSpeed ? ` (${customer.internetSpeed})` : ''}`
        : 'Monthly Internet Broadband',
      amountPaise: internetChargePaise,
    });
  }

  return tx.invoice.create({
    data: {
      invoiceNumber,
      customerId,
      accountingMonth,
      billingDate,
      dueDate,
      openingBalancePaise,
      cableChargePaise,
      internetChargePaise,
      adjustmentPaise: 0,
      currentBillPaise,
      totalPayablePaise,
      paidAmountPaise: 0,
      creditAppliedPaise,
      remainingDuePaise,
      status,
      isFinalized: false,
      lines: { create: linesData },
    },
    include: { lines: true, allocations: true },
  });
}

export async function generateMonthlyInvoicesForAllActive(accountingMonth: string) {
  const prisma = getPrisma();
  const customers = await prisma.customer.findMany({
    where: {
      isDeleted: false,
      OR: [
        { status: 'ACTIVE' },
        { openingBalancePaise: { gt: 0 } },
        { invoices: { some: { accountingMonth: { lt: accountingMonth }, remainingDuePaise: { gt: 0 } } } },
      ],
    },
    select: { id: true },
  });

  let createdCount = 0;
  await prisma.$transaction(async (tx) => {
    for (const c of customers) {
      const existing = await tx.invoice.findUnique({
        where: { customerId_accountingMonth: { customerId: c.id, accountingMonth } },
      });
      if (!existing) {
        await ensureMonthlyInvoiceForCustomer(tx, c.id, accountingMonth);
        createdCount++;
      }
    }
  });
  return { totalChecked: customers.length, createdCount };
}

export interface RecordPaymentInput {
  customerId: number;
  collectedById: number;
  collectedByRole: string;
  collectedByName: string;
  amountPaise: number;
  method: 'CASH' | 'UPI';
  upiReference?: string | null;
  paymentDate?: Date;
  remarks?: string | null;
  idempotencyKey: string;
  ipAddress?: string | null;
}

export async function recordPaymentTx(input: RecordPaymentInput) {
  const prisma = getPrisma();

  // Idempotency protection against duplicate submissions
  const existing = await prisma.payment.findUnique({
    where: { idempotencyKey: input.idempotencyKey },
    include: {
      customer: true,
      collectedBy: { select: { id: true, fullName: true, username: true } },
    },
  });
  if (existing) {
    return { duplicate: true, payment: existing };
  }

  if (input.amountPaise <= 0) {
    throw new Error('Payment amount must be greater than ₹0');
  }

  const paymentDate = input.paymentDate || new Date();
  const istParts = getISTParts(paymentDate);
  const accountingMonth = istParts.yearMonth;
  const sessionDate = istParts.isoDate;

  const result = await prisma.$transaction(async (tx) => {
    const customer = await tx.customer.findUnique({ where: { id: input.customerId } });
    if (!customer || customer.isDeleted) {
      throw new Error('Customer not found');
    }

    // Check if accountingMonth is closed or finalized
    const [finalizedClosing, billingPeriod] = await Promise.all([
      tx.monthlyClosing.findUnique({ where: { accountingMonth } }),
      tx.billingPeriod.findUnique({ where: { billingPeriod: accountingMonth } }),
    ]);
    if (finalizedClosing && (finalizedClosing.status === 'FINALIZED' || finalizedClosing.status === 'APPROVED')) {
      throw new Error(`Accounting month ${formatMonthLabel(accountingMonth)} is ${finalizedClosing.status.toLowerCase()}. Reopen month before recording payments for that period.`);
    }
    if (billingPeriod && billingPeriod.status === 'CLOSED') {
      throw new Error(`Accounting month ${formatMonthLabel(accountingMonth)} is closed after month-end cutoff. Reopen month to record entries in that period.`);
    }

    // Ensure invoice exists for current accounting month
    await ensureMonthlyInvoiceForCustomer(tx, customer.id, accountingMonth);

    const settings = await tx.businessSettings.findUnique({ where: { id: 1 } });
    const prefix = settings?.receiptPrefix || 'CN-RCP';
    const monthTag = accountingMonth.replace('-', '');

    const countInMonth = await tx.payment.count({ where: { accountingMonth } });
    const receiptNumber = `${prefix}-${monthTag}-${String(countInMonth + 1).padStart(4, '0')}-${crypto.randomBytes(1).toString('hex').toUpperCase()}`;
    const transactionId = `TXN-${sessionDate.replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    // Upsert CollectionSession for worker & date
    const session = await tx.collectionSession.upsert({
      where: { workerId_sessionDate: { workerId: input.collectedById, sessionDate } },
      update: {
        cashTotalPaise: input.method === 'CASH' ? { increment: input.amountPaise } : undefined,
        upiTotalPaise: input.method === 'UPI' ? { increment: input.amountPaise } : undefined,
        transactionCount: { increment: 1 },
      },
      create: {
        workerId: input.collectedById,
        sessionDate,
        cashTotalPaise: input.method === 'CASH' ? input.amountPaise : 0,
        upiTotalPaise: input.method === 'UPI' ? input.amountPaise : 0,
        transactionCount: 1,
        status: 'OPEN',
      },
    });

    const payment = await tx.payment.create({
      data: {
        transactionId,
        receiptNumber,
        idempotencyKey: input.idempotencyKey,
        customerId: customer.id,
        collectedById: input.collectedById,
        collectionSessionId: session.id,
        accountingMonth,
        amountPaise: input.amountPaise,
        method: input.method,
        upiReference: input.method === 'UPI' ? (input.upiReference || null) : null,
        paymentDate,
        remarks: input.remarks || null,
        status: 'CONFIRMED',
      },
    });

    // Rolling 30-day payment cycle: update customer cycle only when this confirmed payment
    // is on or after the customer's existing lastPaymentDate (backdated older entries do not overwrite)
    const existingLastIst = customer.lastPaymentDate ? getISTParts(customer.lastPaymentDate).isoDate : null;
    const incomingIst = istParts.isoDate;
    const shouldUpdateRollingCycle =
      !customer.lastPaymentDate ||
      incomingIst > existingLastIst! ||
      (incomingIst === existingLastIst && paymentDate.getTime() >= customer.lastPaymentDate.getTime());

    if (shouldUpdateRollingCycle) {
      await tx.customer.update({
        where: { id: customer.id },
        data: {
          lastPaymentDate: paymentDate,
          nextPaymentDueDate: addISTCalendarDays(paymentDate, 30),
        },
      });
    }

    // Allocate payment FIFO across unpaid invoices
    const openInvoices = await tx.invoice.findMany({
      where: { customerId: customer.id, remainingDuePaise: { gt: 0 }, isFinalized: false },
      orderBy: { accountingMonth: 'asc' },
    });

    let remainingToAllocate = input.amountPaise;
    for (const inv of openInvoices) {
      if (remainingToAllocate <= 0) break;
      const alloc = Math.min(remainingToAllocate, inv.remainingDuePaise);
      await tx.paymentAllocation.create({
        data: {
          paymentId: payment.id,
          invoiceId: inv.id,
          allocatedAmountPaise: alloc,
        },
      });
      const newPaid = inv.paidAmountPaise + alloc;
      const newRem = Math.max(0, inv.remainingDuePaise - alloc);
      const newStatus = computeInvoiceStatus(newRem, newPaid, inv.creditAppliedPaise, inv.dueDate);
      await tx.invoice.update({
        where: { id: inv.id },
        data: {
          paidAmountPaise: newPaid,
          remainingDuePaise: newRem,
          status: newStatus,
        },
      });
      remainingToAllocate -= alloc;
    }

    // Overpayment -> CustomerCredit
    if (remainingToAllocate > 0) {
      await tx.customerCredit.create({
        data: {
          customerId: customer.id,
          sourcePaymentId: payment.id,
          amountPaise: remainingToAllocate,
          remainingPaise: remainingToAllocate,
          reason: `Overpayment credit from receipt ${receiptNumber}`,
        },
      });
    }

    await writeAuditLog(
      {
        userId: input.collectedById,
        userRole: input.collectedByRole,
        actionType: 'PAYMENT_CREATED',
        entityType: 'Payment',
        entityId: payment.id,
        newData: {
          receiptNumber,
          customerCode: customer.customerCode,
          customerName: customer.name,
          amountPaise: input.amountPaise,
          method: input.method,
        },
        ipAddress: input.ipAddress,
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );

    // Notify Owner & Worker
    await createNotification(
      {
        targetRole: 'OWNER',
        title: `New ${input.method} Payment Recorded`,
        message: `${input.collectedByName} collected ₹${(input.amountPaise / 100).toFixed(0)} from ${customer.name} (${customer.customerCode}) · Receipt ${receiptNumber}`,
        category: 'PAYMENT',
        linkPath: `/owner/payments/${payment.id}`,
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );

    await createNotification(
      {
        userId: input.collectedById,
        targetRole: 'WORKER',
        title: `Receipt ${receiptNumber} Generated`,
        message: `₹${(input.amountPaise / 100).toFixed(0)} (${input.method}) recorded for ${customer.name}.`,
        category: 'PAYMENT',
        linkPath: `/worker/receipt/${payment.id}`,
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );

    const fullPayment = await tx.payment.findUnique({
      where: { id: payment.id },
      include: {
        customer: true,
        collectedBy: { select: { id: true, fullName: true, username: true } },
        allocations: { include: { invoice: true } },
      },
    });

    return { duplicate: false, payment: fullPayment };
  });

  return result;
}

export async function applyAccountAdjustmentTx(params: {
  customerId: number;
  accountingMonth: string;
  adjustmentType: 'CHARGE' | 'DISCOUNT' | 'CREDIT' | 'CORRECTION';
  amountPaise: number;
  reason: string;
  createdById: number;
  createdByRole: string;
  ipAddress?: string | null;
}) {
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const [closing, billingPeriod] = await Promise.all([
      tx.monthlyClosing.findUnique({ where: { accountingMonth: params.accountingMonth } }),
      tx.billingPeriod.findUnique({ where: { billingPeriod: params.accountingMonth } }),
    ]);
    if (closing && (closing.status === 'FINALIZED' || closing.status === 'APPROVED')) {
      throw new Error('Cannot apply adjustment to an approved or finalized month without reopening.');
    }
    if (billingPeriod && billingPeriod.status === 'CLOSED') {
      throw new Error('Cannot apply adjustment to a closed month without reopening.');
    }

    const inv = await ensureMonthlyInvoiceForCustomer(tx, params.customerId, params.accountingMonth);
    if (inv.isFinalized) {
      throw new Error('Invoice is finalized and immutable.');
    }

    // For DISCOUNT/CREDIT, signed delta reduces payable; for CHARGE it increases; for CORRECTION signed as given
    const signedDelta =
      params.adjustmentType === 'DISCOUNT' || params.adjustmentType === 'CREDIT'
        ? -Math.abs(params.amountPaise)
        : params.adjustmentType === 'CHARGE'
        ? Math.abs(params.amountPaise)
        : params.amountPaise;

    const adj = await tx.accountAdjustment.create({
      data: {
        customerId: params.customerId,
        invoiceId: inv.id,
        accountingMonth: params.accountingMonth,
        adjustmentType: params.adjustmentType,
        amountPaise: signedDelta,
        reason: params.reason,
        createdById: params.createdById,
      },
    });

    await tx.invoiceLine.create({
      data: {
        invoiceId: inv.id,
        serviceType: 'ADJUSTMENT',
        description: `${params.adjustmentType}: ${params.reason}`,
        amountPaise: signedDelta,
      },
    });

    const newAdjustment = inv.adjustmentPaise + signedDelta;
    const newCurrentBill = inv.cableChargePaise + inv.internetChargePaise + newAdjustment;
    const newTotalPayable = inv.openingBalancePaise + newCurrentBill;
    const newRemaining = Math.max(0, newTotalPayable - inv.paidAmountPaise - inv.creditAppliedPaise);
    const newStatus = computeInvoiceStatus(newRemaining, inv.paidAmountPaise, inv.creditAppliedPaise, inv.dueDate);

    const updatedInv = await tx.invoice.update({
      where: { id: inv.id },
      data: {
        adjustmentPaise: newAdjustment,
        currentBillPaise: newCurrentBill,
        totalPayablePaise: newTotalPayable,
        remainingDuePaise: newRemaining,
        status: newStatus,
      },
    });

    await writeAuditLog(
      {
        userId: params.createdById,
        userRole: params.createdByRole,
        actionType: 'ADJUSTMENT_CREATED',
        entityType: 'Invoice',
        entityId: inv.id,
        previousData: { adjustmentPaise: inv.adjustmentPaise, totalPayablePaise: inv.totalPayablePaise, remainingDuePaise: inv.remainingDuePaise },
        newData: { adjustmentPaise: newAdjustment, totalPayablePaise: newTotalPayable, remainingDuePaise: newRemaining },
        reason: params.reason,
        ipAddress: params.ipAddress,
      },
      tx as unknown as ReturnType<typeof getPrisma>
    );

    return { adjustment: adj, invoice: updatedInv };
  });
}

export async function flagOrCorrectOrVoidPaymentTx(params: {
  paymentId: number;
  action: 'FLAG' | 'UNFLAG' | 'VOID' | 'CORRECT';
  reason: string;
  newAmountPaise?: number;
  newMethod?: 'CASH' | 'UPI';
  newUpiReference?: string | null;
  actorId: number;
  actorRole: string;
  ipAddress?: string | null;
}) {
  const prisma = getPrisma();
  return prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({
      where: { id: params.paymentId },
      include: { allocations: { include: { invoice: true } }, credits: true, customer: true },
    });
    if (!payment) throw new Error('Payment not found');

    const closing = await tx.monthlyClosing.findUnique({ where: { accountingMonth: payment.accountingMonth } });
    if (closing && closing.status === 'FINALIZED' && params.action !== 'FLAG' && params.action !== 'UNFLAG') {
      throw new Error('Cannot modify payments in a finalized month. Reopen month first.');
    }

    if (params.action === 'FLAG') {
      const updated = await tx.payment.update({
        where: { id: payment.id },
        data: { status: 'FLAGGED', flagReason: params.reason },
      });
      await writeAuditLog({
        userId: params.actorId,
        userRole: params.actorRole,
        actionType: 'PAYMENT_FLAGGED',
        entityType: 'Payment',
        entityId: payment.id,
        previousData: { status: payment.status },
        newData: { status: 'FLAGGED', flagReason: params.reason },
        reason: params.reason,
        ipAddress: params.ipAddress,
      }, tx as unknown as ReturnType<typeof getPrisma>);
      return { payment: updated };
    }

    if (params.action === 'UNFLAG') {
      const updated = await tx.payment.update({
        where: { id: payment.id },
        data: { status: 'CONFIRMED', flagReason: null },
      });
      await writeAuditLog({
        userId: params.actorId,
        userRole: params.actorRole,
        actionType: 'PAYMENT_UNFLAGGED',
        entityType: 'Payment',
        entityId: payment.id,
        previousData: { status: payment.status },
        newData: { status: 'CONFIRMED' },
        reason: params.reason,
        ipAddress: params.ipAddress,
      }, tx as unknown as ReturnType<typeof getPrisma>);
      return { payment: updated };
    }

    if (payment.status === 'VOIDED' || payment.status === 'CORRECTED') {
      throw new Error(`Payment is already ${payment.status}`);
    }

    // Reverse allocations on invoices
    for (const alloc of payment.allocations) {
      const inv = alloc.invoice;
      const newPaid = Math.max(0, inv.paidAmountPaise - alloc.allocatedAmountPaise);
      const newRem = Math.max(0, inv.totalPayablePaise - newPaid - inv.creditAppliedPaise);
      const newStatus = computeInvoiceStatus(newRem, newPaid, inv.creditAppliedPaise, inv.dueDate);
      await tx.invoice.update({
        where: { id: inv.id },
        data: { paidAmountPaise: newPaid, remainingDuePaise: newRem, status: newStatus },
      });
    }
    await tx.paymentAllocation.deleteMany({ where: { paymentId: payment.id } });

    // Zero out unused credit from this payment
    await tx.customerCredit.updateMany({
      where: { sourcePaymentId: payment.id },
      data: { remainingPaise: 0 },
    });

    // Update CollectionSession
    if (payment.collectionSessionId) {
      await tx.collectionSession.update({
        where: { id: payment.collectionSessionId },
        data: {
          cashTotalPaise: payment.method === 'CASH' ? { decrement: payment.amountPaise } : undefined,
          upiTotalPaise: payment.method === 'UPI' ? { decrement: payment.amountPaise } : undefined,
          transactionCount: { decrement: 1 },
        },
      });
    }

    if (params.action === 'VOID') {
      const voided = await tx.payment.update({
        where: { id: payment.id },
        data: { status: 'VOIDED', flagReason: params.reason },
      });
      await writeAuditLog({
        userId: params.actorId,
        userRole: params.actorRole,
        actionType: 'PAYMENT_VOIDED',
        entityType: 'Payment',
        entityId: payment.id,
        previousData: { amountPaise: payment.amountPaise, method: payment.method, status: payment.status },
        newData: { status: 'VOIDED' },
        reason: params.reason,
        ipAddress: params.ipAddress,
      }, tx as unknown as ReturnType<typeof getPrisma>);
      return { payment: voided };
    }

    // CORRECT action
    const newAmt = params.newAmountPaise ?? payment.amountPaise;
    const newMethod = params.newMethod ?? (payment.method as 'CASH' | 'UPI');
    if (newAmt <= 0) throw new Error('Corrected amount must be greater than ₹0');

    await tx.payment.update({
      where: { id: payment.id },
      data: { status: 'CORRECTED', flagReason: params.reason },
    });

    const settings = await tx.businessSettings.findUnique({ where: { id: 1 } });
    const prefix = settings?.receiptPrefix || 'CN-RCP';
    const monthTag = payment.accountingMonth.replace('-', '');
    const receiptNumber = `${prefix}-${monthTag}-C${payment.id}-${crypto.randomBytes(1).toString('hex').toUpperCase()}`;
    const transactionId = `TXN-CORR-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

    const newPayment = await tx.payment.create({
      data: {
        transactionId,
        receiptNumber,
        idempotencyKey: `corr-${payment.id}-${Date.now()}`,
        customerId: payment.customerId,
        collectedById: payment.collectedById,
        collectionSessionId: payment.collectionSessionId,
        accountingMonth: payment.accountingMonth,
        amountPaise: newAmt,
        method: newMethod,
        upiReference: newMethod === 'UPI' ? (params.newUpiReference ?? payment.upiReference) : null,
        paymentDate: payment.paymentDate,
        remarks: `Corrected from ${payment.receiptNumber}: ${params.reason}`,
        status: 'CONFIRMED',
        correctedFromPaymentId: payment.id,
      },
    });

    if (payment.collectionSessionId) {
      await tx.collectionSession.update({
        where: { id: payment.collectionSessionId },
        data: {
          cashTotalPaise: newMethod === 'CASH' ? { increment: newAmt } : undefined,
          upiTotalPaise: newMethod === 'UPI' ? { increment: newAmt } : undefined,
          transactionCount: { increment: 1 },
        },
      });
    }

    // Allocate new corrected payment
    const openInvoices = await tx.invoice.findMany({
      where: { customerId: payment.customerId, remainingDuePaise: { gt: 0 }, isFinalized: false },
      orderBy: { accountingMonth: 'asc' },
    });
    let remToAlloc = newAmt;
    for (const inv of openInvoices) {
      if (remToAlloc <= 0) break;
      const alloc = Math.min(remToAlloc, inv.remainingDuePaise);
      await tx.paymentAllocation.create({
        data: { paymentId: newPayment.id, invoiceId: inv.id, allocatedAmountPaise: alloc },
      });
      const newPaid = inv.paidAmountPaise + alloc;
      const newRem = Math.max(0, inv.remainingDuePaise - alloc);
      const newStatus = computeInvoiceStatus(newRem, newPaid, inv.creditAppliedPaise, inv.dueDate);
      await tx.invoice.update({
        where: { id: inv.id },
        data: { paidAmountPaise: newPaid, remainingDuePaise: newRem, status: newStatus },
      });
      remToAlloc -= alloc;
    }

    if (remToAlloc > 0) {
      await tx.customerCredit.create({
        data: {
          customerId: payment.customerId,
          sourcePaymentId: newPayment.id,
          amountPaise: remToAlloc,
          remainingPaise: remToAlloc,
          reason: `Overpayment credit from corrected receipt ${receiptNumber}`,
        },
      });
    }

    await writeAuditLog({
      userId: params.actorId,
      userRole: params.actorRole,
      actionType: 'PAYMENT_CORRECTED',
      entityType: 'Payment',
      entityId: payment.id,
      previousData: { receiptNumber: payment.receiptNumber, amountPaise: payment.amountPaise, method: payment.method },
      newData: { newPaymentId: newPayment.id, receiptNumber: newPayment.receiptNumber, amountPaise: newAmt, method: newMethod },
      reason: params.reason,
      ipAddress: params.ipAddress,
    }, tx as unknown as ReturnType<typeof getPrisma>);

    return { payment: newPayment, correctedOriginalId: payment.id };
  });
}

export async function getCustomerCurrentBalance(customerId: number, accountingMonth?: string) {
  const prisma = getPrisma();
  const month = accountingMonth || getISTParts().yearMonth;
  const inv = await prisma.invoice.findUnique({
    where: { customerId_accountingMonth: { customerId, accountingMonth: month } },
  });
  const credits = await prisma.customerCredit.aggregate({
    where: { customerId, remainingPaise: { gt: 0 } },
    _sum: { remainingPaise: true },
  });
  const creditBalancePaise = credits._sum.remainingPaise || 0;

  if (inv) {
    return {
      accountingMonth: month,
      openingBalancePaise: inv.openingBalancePaise,
      cableChargePaise: inv.cableChargePaise,
      internetChargePaise: inv.internetChargePaise,
      adjustmentPaise: inv.adjustmentPaise,
      currentBillPaise: inv.currentBillPaise,
      totalPayablePaise: inv.totalPayablePaise,
      paidAmountPaise: inv.paidAmountPaise,
      creditAppliedPaise: inv.creditAppliedPaise,
      remainingDuePaise: inv.remainingDuePaise,
      creditBalancePaise,
      status: computeInvoiceStatus(inv.remainingDuePaise, inv.paidAmountPaise, inv.creditAppliedPaise, inv.dueDate, creditBalancePaise > 0),
    };
  }

  const cust = await prisma.customer.findUnique({ where: { id: customerId } });
  if (!cust) return null;
  const cable = cust.status === 'ACTIVE' && cust.cableEnabled ? cust.cableChargePaise : 0;
  const internet = cust.status === 'ACTIVE' && cust.internetEnabled ? cust.internetChargePaise : 0;
  const currentBill = cable + internet;
  const totalPayable = cust.openingBalancePaise + currentBill;
  return {
    accountingMonth: month,
    openingBalancePaise: cust.openingBalancePaise,
    cableChargePaise: cable,
    internetChargePaise: internet,
    adjustmentPaise: 0,
    currentBillPaise: currentBill,
    totalPayablePaise: totalPayable,
    paidAmountPaise: 0,
    creditAppliedPaise: 0,
    remainingDuePaise: totalPayable,
    creditBalancePaise,
    status: totalPayable === 0 ? 'PAID' : 'UNPAID',
  };
}
