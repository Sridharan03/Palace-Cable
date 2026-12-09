import { getPrisma } from '../src/server/db.ts';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { formatMonthLabel, getISTParts, shiftYearMonth } from '../src/shared/date.ts';
import { PDF_CUSTOMER_DATASET } from './customerDataset.ts';

const prisma = getPrisma();

export async function runSeed(force = false) {
  if (force && process.env.NODE_ENV === 'production' && process.env.ALLOW_DESTRUCTIVE_SEED !== 'true') {
    throw new Error('Refusing destructive seed reset in production without ALLOW_DESTRUCTIVE_SEED=true.');
  }

  const existingUsers = await prisma.user.count();
  if (existingUsers > 0 && !force) {
    return { seeded: false, message: 'Database already contains records.' };
  }

  if (force) {
    await prisma.$transaction([
      prisma.whatsAppWebhookEvent.deleteMany(),
      prisma.whatsAppMessage.deleteMany(),
      prisma.whatsAppConsentLog.deleteMany(),
      prisma.supportTicket.deleteMany(),
      prisma.monthlyClosingTransactionSnapshot.deleteMany(),
      prisma.monthlyClosingCustomerSnapshot.deleteMany(),
      prisma.monthlyClosing.deleteMany(),
      prisma.correctionRequest.deleteMany(),
      prisma.paymentAllocation.deleteMany(),
      prisma.customerCredit.deleteMany(),
      prisma.accountAdjustment.deleteMany(),
      prisma.payment.deleteMany(),
      prisma.collectionSession.deleteMany(),
      prisma.invoiceLine.deleteMany(),
      prisma.invoice.deleteMany(),
      prisma.customerSubscription.deleteMany(),
      prisma.customer.deleteMany(),
      prisma.servicePlan.deleteMany(),
      prisma.notification.deleteMany(),
      prisma.auditLog.deleteMany(),
      prisma.passwordResetToken.deleteMany(),
      prisma.session.deleteMany(),
    ]);
  }

  const ownerRole = await prisma.role.upsert({
    where: { name: 'OWNER' },
    update: {},
    create: { name: 'OWNER', description: 'Business Owner with full administrative and financial approval access' },
  });

  const workerRole = await prisma.role.upsert({
    where: { name: 'WORKER' },
    update: {},
    create: { name: 'WORKER', description: 'Field Collection Worker for daily cash and UPI collections' },
  });

  const ownerPass = process.env.SEED_OWNER_PASSWORD || 'Owner@1234';
  const workerPass = process.env.SEED_WORKER_PASSWORD || 'Worker@1234';

  const ownerHash = await bcrypt.hash(ownerPass, 10);
  const workerHash = await bcrypt.hash(workerPass, 10);

  const owner = await prisma.user.upsert({
    where: { email: 'owner@cablenet.in' },
    update: {
      username: 'owner',
      fullName: 'Nitheesh',
      passwordHash: ownerHash,
      isActive: true,
    },
    create: {
      username: 'owner',
      email: 'owner@cablenet.in',
      fullName: 'Nitheesh',
      phone: '+91 98450 12345',
      passwordHash: ownerHash,
      roleId: ownerRole.id,
      isActive: true,
    },
  });

  const worker = await prisma.user.upsert({
    where: { email: 'worker@cablenet.in' },
    update: {
      username: 'worker',
      fullName: 'Balaji',
      passwordHash: workerHash,
      isActive: true,
    },
    create: {
      username: 'worker',
      email: 'worker@cablenet.in',
      fullName: 'Balaji',
      phone: '+91 98450 67890',
      passwordHash: workerHash,
      roleId: workerRole.id,
      isActive: true,
    },
  });

  await prisma.businessSettings.upsert({
    where: { id: 1 },
    update: {},
    create: {
      id: 1,
      businessName: 'CableNet Manager',
      businessAddress: 'Main Network Office, Local Cable & Broadband Services',
      contactNumber: '+91 98450 12345',
      defaultCurrency: 'INR',
      timezone: 'Asia/Kolkata',
      financialYear: '2026-27',
      monthlyBillingDay: 1,
      paymentDueDay: 10,
      defaultCableChargePaise: 30000,
      defaultInternetChargePaise: 50000,
      receiptPrefix: 'CN-RCP',
      customerIdPrefix: 'CN-',
      autoBackupSchedule: 'DAILY',
      whatsappBusinessNumber: '',
    },
  });

  const cablePlans = [
    await prisma.servicePlan.create({
      data: { serviceType: 'CABLE', name: 'Cable Economy ₹200', monthlyPricePaise: 20000, description: 'Basic regional & FTA pack', isActive: true },
    }),
    await prisma.servicePlan.create({
      data: { serviceType: 'CABLE', name: 'Cable Standard ₹250', monthlyPricePaise: 25000, description: 'Standard regional entertainment pack', isActive: true },
    }),
    await prisma.servicePlan.create({
      data: { serviceType: 'CABLE', name: 'Cable Value ₹280', monthlyPricePaise: 28000, description: 'Popular regional + sports & movies pack', isActive: true },
    }),
    await prisma.servicePlan.create({
      data: { serviceType: 'CABLE', name: 'Cable Family HD ₹300', monthlyPricePaise: 30000, description: 'Full family entertainment + HD channels', isActive: true },
    }),
    await prisma.servicePlan.create({
      data: { serviceType: 'CABLE', name: 'Cable Premium ₹500', monthlyPricePaise: 50000, description: 'Multi-TV / commercial all-channel pack', isActive: true },
    }),
  ];

  const internetPlans = [
    await prisma.servicePlan.create({
      data: { serviceType: 'INTERNET', name: 'Fiber 40 Unlimited', speed: '40 Mbps', monthlyPricePaise: 40000, description: 'Unlimited FTTH broadband up to 40 Mbps', isActive: true },
    }),
    await prisma.servicePlan.create({
      data: { serviceType: 'INTERNET', name: 'Fiber 75 Stream', speed: '75 Mbps', monthlyPricePaise: 55000, description: 'Unlimited FTTH broadband up to 75 Mbps', isActive: true },
    }),
    await prisma.servicePlan.create({
      data: { serviceType: 'INTERNET', name: 'Fiber 100 Pro', speed: '100 Mbps', monthlyPricePaise: 70000, description: 'Unlimited fiber up to 100 Mbps', isActive: true },
    }),
  ];

  const istNow = getISTParts();
  const currMonth = istNow.yearMonth;
  const prevMonth = shiftYearMonth(currMonth, -1);

  const prevMonthDate = new Date(`${prevMonth}-01T09:00:00.000+05:30`);
  const prevDueDate = new Date(`${prevMonth}-10T23:59:59.000+05:30`);
  const currMonthDate = new Date(`${currMonth}-01T09:00:00.000+05:30`);
  const currDueDate = new Date(`${currMonth}-10T23:59:59.000+05:30`);

  const createdCustomers: Array<{
    id: number;
    customerCode: string;
    name: string;
    mobile: string;
    address: string;
    area: string;
    status: string;
    remarks: string | null;
    cableChargePaise: number;
    internetChargePaise: number;
    openingBalancePaise: number;
  }> = [];

  for (let idx = 0; idx < PDF_CUSTOMER_DATASET.length; idx++) {
    const row = PDF_CUSTOMER_DATASET[idx];
    const seq = idx + 1;
    const customerCode = `CN-${String(seq).padStart(4, '0')}`;
    const mobile = row.phone ? row.phone : 'Not Provided';
    const amountRupees = row.amountRupees ?? 0;
    const cableChargePaise = amountRupees * 100;
    const cableEnabled = Boolean(row.boxNo) || amountRupees > 0;

    let status = 'ACTIVE';
    if (row.isDA) status = 'DISCONNECTED';
    else if (row.amountRupees === null) status = 'INACTIVE';

    const matchedPlan =
      cablePlans.find((p) => p.monthlyPricePaise === cableChargePaise) ||
      cablePlans[3]; // ₹300 fallback plan reference with custom price

    const regDate = new Date(prevMonthDate.getTime() - ((seq % 60) + 5) * 86400000);

    const cust = await prisma.customer.create({
      data: {
        customerCode,
        name: row.name,
        mobile,
        alternateMobile: null,
        address: `${row.area} Zone${row.boxNo ? ` · Box ${row.boxNo}` : ''}`,
        area: row.area,
        registrationDate: regDate,
        status,
        remarks: row.remarks,
        cableEnabled,
        cableChargePaise,
        cableConnectionNo: row.boxNo,
        setTopBoxNo: row.boxNo,
        internetEnabled: false,
        internetChargePaise: 0,
        internetUsername: null,
        internetPlanName: null,
        internetSpeed: null,
        installationDate: regDate,
        renewalDate: null,
        openingBalancePaise: 0,
        whatsappConsent: false,
        assignedWorkerId: row.collectorTag === 'N' ? owner.id : worker.id,
      },
    });

    if (cableEnabled) {
      await prisma.customerSubscription.create({
        data: {
          customerId: cust.id,
          servicePlanId: matchedPlan.id,
          serviceType: 'CABLE',
          customPricePaise: cableChargePaise,
          startDate: regDate,
          status: status === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE',
        },
      });
    }

    createdCustomers.push(cust);
  }

  // Fresh start: NO fabricated previous-month invoices, closings, payments, credits, or collection sessions.
  // Only generate clean unpaid invoices for the current month based on the given customer cable amounts.
  for (let idx = 0; idx < createdCustomers.length; idx++) {
    const c = createdCustomers[idx];
    const isActive = c.status === 'ACTIVE';
    const cable = isActive ? c.cableChargePaise : 0;
    const currentBill = cable;
    const totalPayable = currentBill;

    await prisma.invoice.create({
      data: {
        invoiceNumber: `INV-${currMonth.replace('-', '')}-${String(idx + 1).padStart(4, '0')}`,
        customerId: c.id,
        accountingMonth: currMonth,
        billingDate: currMonthDate,
        dueDate: currDueDate,
        openingBalancePaise: 0,
        cableChargePaise: cable,
        internetChargePaise: 0,
        adjustmentPaise: 0,
        currentBillPaise: currentBill,
        totalPayablePaise: totalPayable,
        paidAmountPaise: 0,
        creditAppliedPaise: 0,
        remainingDuePaise: totalPayable,
        status: totalPayable === 0 ? 'PAID' : 'UNPAID',
        isFinalized: false,
        lines: {
          create: [
            ...(cable > 0 ? [{ serviceType: 'CABLE', description: 'Monthly Cable TV Subscription', amountPaise: cable }] : []),
          ],
        },
      },
    });
  }

  await prisma.auditLog.create({
    data: {
      eventId: `AUD-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      userId: owner.id,
      userRole: 'OWNER',
      actionType: 'DATASET_IMPORTED',
      entityType: 'Customer',
      entityId: 'BULK_PDF_SEED',
      newDataJson: JSON.stringify({
        totalRows: createdCustomers.length,
        activeBillingPaise: createdCustomers.filter((c) => c.status === 'ACTIVE').reduce((s, c) => s + c.cableChargePaise, 0),
        freshStart: true,
      }),
      reason: 'Imported 195 customer records from spreadsheet dataset (fresh accounting start, zero prior payments)',
    },
  });

  await prisma.notification.createMany({
    data: [
      {
        targetRole: 'OWNER',
        title: 'Customer Dataset Ready (195 Subscribers)',
        message: 'All 195 subscribers across SPN (63), AKS (13), and NN (119) zones are loaded with ₹49,378 monthly billing and ₹0 collected.',
        category: 'SYSTEM',
        linkPath: '/owner/customers',
      },
      {
        userId: worker.id,
        targetRole: 'WORKER',
        title: 'Collection Route Ready',
        message: `Assigned customers across SPN, AKS, and NN zones are ready for ${formatMonthLabel(currMonth)}.`,
        category: 'ANNOUNCEMENT',
        linkPath: '/worker/pending',
      },
    ],
  });

  return { seeded: true, customersCount: createdCustomers.length, internetPlansCount: internetPlans.length };
}

/**
 * Safely restores any missing customers from PDF_CUSTOMER_DATASET if initial seeding
 * was interrupted mid-loop (before DATASET_IMPORTED audit log was recorded).
 * Never overwrites or deletes existing customer records, payments, or invoices.
 */
export async function repairIncompleteInitialSeed(): Promise<{ restored: number; totalCustomers: number }> {
  const alreadyCompleted = await prisma.auditLog.findFirst({
    where: { actionType: 'DATASET_IMPORTED', entityId: 'BULK_PDF_SEED' },
    select: { id: true },
  });
  const totalBefore = await prisma.customer.count();
  if (alreadyCompleted || totalBefore >= PDF_CUSTOMER_DATASET.length) {
    return { restored: 0, totalCustomers: totalBefore };
  }

  // Only auto-repair if database clearly contains the partial CN-0001.. seed
  const firstSeeded = await prisma.customer.findUnique({ where: { customerCode: 'CN-0001' } });
  if (!firstSeeded) {
    return { restored: 0, totalCustomers: totalBefore };
  }

  const [worker, owner, cablePlans, existingCustomers] = await Promise.all([
    prisma.user.findFirst({ where: { role: { name: 'WORKER' } }, orderBy: { id: 'asc' } }),
    prisma.user.findFirst({ where: { role: { name: 'OWNER' } }, orderBy: { id: 'asc' } }),
    prisma.servicePlan.findMany({ where: { serviceType: 'CABLE' } }),
    prisma.customer.findMany({ select: { id: true, customerCode: true } }),
  ]);

  const existingCodes = new Set(existingCustomers.map((c) => c.customerCode));
  const istNow = getISTParts();
  const currMonth = istNow.yearMonth;
  const prevMonth = shiftYearMonth(currMonth, -1);
  const prevMonthDate = new Date(`${prevMonth}-01T09:00:00.000+05:30`);
  const currMonthDate = new Date(`${currMonth}-01T09:00:00.000+05:30`);
  const currDueDate = new Date(`${currMonth}-10T23:59:59.000+05:30`);

  const fallbackPlan = cablePlans[0] || (await prisma.servicePlan.create({
    data: { serviceType: 'CABLE', name: 'Cable Family HD ₹300', monthlyPricePaise: 30000, description: 'Full family entertainment + HD channels', isActive: true },
  }));

  let restored = 0;

  for (let idx = 0; idx < PDF_CUSTOMER_DATASET.length; idx++) {
    const seq = idx + 1;
    const customerCode = `CN-${String(seq).padStart(4, '0')}`;
    if (existingCodes.has(customerCode)) continue;

    const row = PDF_CUSTOMER_DATASET[idx];
    const mobile = row.phone ? row.phone : 'Not Provided';
    const amountRupees = row.amountRupees ?? 0;
    const cableChargePaise = amountRupees * 100;
    const cableEnabled = Boolean(row.boxNo) || amountRupees > 0;

    let status = 'ACTIVE';
    if (row.isDA) status = 'DISCONNECTED';
    else if (row.amountRupees === null) status = 'INACTIVE';

    const matchedPlan =
      cablePlans.find((p) => p.monthlyPricePaise === cableChargePaise) || fallbackPlan;
    const regDate = new Date(prevMonthDate.getTime() - ((seq % 60) + 5) * 86400000);

    const cust = await prisma.customer.create({
      data: {
        customerCode,
        name: row.name,
        mobile,
        alternateMobile: null,
        address: `${row.area} Zone${row.boxNo ? ` · Box ${row.boxNo}` : ''}`,
        area: row.area,
        registrationDate: regDate,
        status,
        remarks: row.remarks,
        cableEnabled,
        cableChargePaise,
        cableConnectionNo: row.boxNo,
        setTopBoxNo: row.boxNo,
        internetEnabled: false,
        internetChargePaise: 0,
        internetUsername: null,
        internetPlanName: null,
        internetSpeed: null,
        installationDate: regDate,
        renewalDate: null,
        openingBalancePaise: 0,
        whatsappConsent: false,
        assignedWorkerId: worker?.id ?? null,
      },
    });

    if (cableEnabled) {
      await prisma.customerSubscription.create({
        data: {
          customerId: cust.id,
          servicePlanId: matchedPlan.id,
          serviceType: 'CABLE',
          customPricePaise: cableChargePaise,
          startDate: regDate,
          status: status === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE',
        },
      });
    }

    const isActive = status === 'ACTIVE';
    const cable = isActive ? cableChargePaise : 0;
    const invoiceNumber = `INV-${currMonth.replace('-', '')}-${String(seq).padStart(4, '0')}`;
    const existingInv = await prisma.invoice.findFirst({
      where: { OR: [{ customerId: cust.id, accountingMonth: currMonth }, { invoiceNumber }] },
    });
    if (!existingInv) {
      await prisma.invoice.create({
        data: {
          invoiceNumber,
          customerId: cust.id,
          accountingMonth: currMonth,
          billingDate: currMonthDate,
          dueDate: currDueDate,
          openingBalancePaise: 0,
          cableChargePaise: cable,
          internetChargePaise: 0,
          adjustmentPaise: 0,
          currentBillPaise: cable,
          totalPayablePaise: cable,
          paidAmountPaise: 0,
          creditAppliedPaise: 0,
          remainingDuePaise: cable,
          status: cable === 0 ? 'PAID' : 'UNPAID',
          isFinalized: false,
          lines: {
            create: [
              ...(cable > 0 ? [{ serviceType: 'CABLE', description: 'Monthly Cable TV Subscription', amountPaise: cable }] : []),
            ],
          },
        },
      });
    }

    restored++;
  }

  const totalAfter = await prisma.customer.count();
  await prisma.auditLog.create({
    data: {
      eventId: `AUD-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      userId: owner?.id ?? null,
      userRole: 'SYSTEM',
      actionType: 'DATASET_IMPORTED',
      entityType: 'Customer',
      entityId: 'BULK_PDF_SEED',
      newDataJson: JSON.stringify({
        totalRows: totalAfter,
        restoredRows: restored,
        repairedPartialSeed: true,
      }),
      reason: `Restored ${restored} missing customer records from interrupted initial dataset (${totalAfter} total subscribers)`,
    },
  });

  // Update open billing period invoice count if present
  const invoiceCount = await prisma.invoice.count({ where: { accountingMonth: currMonth } });
  await prisma.billingPeriod.updateMany({
    where: { billingPeriod: currMonth, status: 'OPEN' },
    data: { totalInvoicesCreated: invoiceCount },
  });

  return { restored, totalCustomers: totalAfter };
}

/**
 * Production-safe empty database bootstrap:
 * Ensures only Roles, initial Owner/Worker accounts (only when zero users exist),
 * and default BusinessSettings exist — NEVER inserts demo customers, invoices, or payments,
 * and NEVER overwrites or resets existing records.
 */
export async function ensureProductionBootstrap() {
  const existingUsers = await prisma.user.count();
  const ownerRole = await prisma.role.upsert({
    where: { name: 'OWNER' },
    update: {},
    create: { name: 'OWNER', description: 'Business Owner with full administrative and financial approval access' },
  });

  const workerRole = await prisma.role.upsert({
    where: { name: 'WORKER' },
    update: {},
    create: { name: 'WORKER', description: 'Field Collection Worker for daily cash and UPI collections' },
  });

  await prisma.businessSettings.upsert({
    where: { id: 1 },
    update: {},
    create: {
      id: 1,
      businessName: 'CableNet Manager',
      businessAddress: 'Main Network Office, Local Cable & Broadband Services',
      contactNumber: '+91 98450 12345',
      defaultCurrency: 'INR',
      timezone: 'Asia/Kolkata',
      financialYear: '2026-27',
      monthlyBillingDay: 1,
      paymentDueDay: 10,
      defaultCableChargePaise: 30000,
      defaultInternetChargePaise: 50000,
      receiptPrefix: 'CN-RCP',
      customerIdPrefix: 'CN-',
      autoBackupSchedule: 'DAILY',
      whatsappBusinessNumber: '',
    },
  });

  if (existingUsers > 0) {
    return { bootstrapped: false, reason: 'Users already exist; no records modified.' };
  }

  const ownerPass = process.env.SEED_OWNER_PASSWORD || 'Owner@1234';
  const workerPass = process.env.SEED_WORKER_PASSWORD || 'Worker@1234';
  const [ownerHash, workerHash] = await Promise.all([
    bcrypt.hash(ownerPass, 10),
    bcrypt.hash(workerPass, 10),
  ]);

  await prisma.user.create({
    data: {
      username: 'owner',
      email: 'owner@cablenet.in',
      fullName: 'Owner',
      phone: '+91 98450 12345',
      passwordHash: ownerHash,
      roleId: ownerRole.id,
      isActive: true,
    },
  });

  await prisma.user.create({
    data: {
      username: 'worker',
      email: 'worker@cablenet.in',
      fullName: 'Field Worker',
      phone: '+91 98450 67890',
      passwordHash: workerHash,
      roleId: workerRole.id,
      isActive: true,
    },
  });

  return { bootstrapped: true, demoCustomersSeeded: 0 };
}

const isMain = process.argv[1]?.endsWith('seed.ts');
if (isMain) {
  const force = process.argv.includes('--force');
  runSeed(force)
    .then((res) => {
      console.log('Seed completed:', res);
      return prisma.$disconnect();
    })
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}

