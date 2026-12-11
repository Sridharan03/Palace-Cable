import '../src/server/env.ts';
import { getPrisma } from '../src/server/db.ts';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { formatMonthLabel, getISTParts, shiftYearMonth } from '../src/shared/date.ts';
import { INTERNET_CUSTOMER_DATASET, PDF_CUSTOMER_DATASET } from './customerDataset.ts';

const prisma = new Proxy({} as ReturnType<typeof getPrisma>, {
  get: (_target, prop) => {
    const client = getPrisma() as unknown as Record<string | symbol, unknown>;
    const val = client[prop];
    return typeof val === 'function' ? val.bind(client) : val;
  },
});

export async function runSeed(force = false) {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_PRODUCTION_SEED !== 'true') {
    throw new Error('Refusing sample-data seeding in production without ALLOW_PRODUCTION_SEED=true.');
  }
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

  const netRes = await ensurePermanentInternetDatasetLoaded();

  return {
    seeded: true,
    customersCount: createdCustomers.length + (netRes.imported ? netRes.internetCustomersCount || 0 : 0),
    internetPlansCount: internetPlans.length,
  };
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

  const isProduction = process.env.NODE_ENV === 'production';
  const envOwnerPass = (process.env.SEED_OWNER_PASSWORD || '').trim();
  const envWorkerPass = (process.env.SEED_WORKER_PASSWORD || '').trim();

  // In production, never seed hardcoded weak default passwords.
  // Either use configured SEED_OWNER_PASSWORD / SEED_WORKER_PASSWORD or allow the Owner
  // to claim the initial account via the one-time First-Run Owner Setup screen.
  if (isProduction && !envOwnerPass) {
    console.warn(
      '[CableNet Security] Empty production database with SEED_OWNER_PASSWORD unset. Initial Owner account must be claimed via the one-time First-Run Setup screen on the login page.'
    );
    return { bootstrapped: true, demoCustomersSeeded: 0, awaitingOwnerSetup: true };
  }

  const ownerPass = envOwnerPass || 'Owner@1234';
  const ownerHash = await bcrypt.hash(ownerPass, 12);

  await prisma.user.create({
    data: {
      username: 'owner',
      email: 'owner@cablenet.in',
      fullName: 'Nitheesh',
      phone: '+91 98450 12345',
      passwordHash: ownerHash,
      roleId: ownerRole.id,
      isActive: true,
    },
  });

  if (!isProduction || envWorkerPass) {
    const workerPass = envWorkerPass || 'Worker@1234';
    const workerHash = await bcrypt.hash(workerPass, 12);
    await prisma.user.create({
      data: {
        username: 'worker',
        email: 'worker@cablenet.in',
        fullName: 'Balaji',
        phone: '+91 98450 67890',
        passwordHash: workerHash,
        roleId: workerRole.id,
        isActive: true,
      },
    });
  }

  return { bootstrapped: true, demoCustomersSeeded: 0 };
}

/**
 * Permanently imports the user's 195-customer Cable TV dataset + default Cable & Internet plans
 * ONLY when the database has 0 customers and has never completed this initial dataset import.
 * Never overwrites, resets, or deletes existing customer records or edits.
 */
export async function ensurePermanentCustomerDatasetLoaded() {
  const [customerCount, alreadyImported] = await Promise.all([
    prisma.customer.count(),
    prisma.auditLog.findFirst({
      where: { actionType: 'DATASET_IMPORTED', entityId: 'BULK_PDF_SEED' },
      select: { id: true },
    }),
  ]);

  if (customerCount > 0 || alreadyImported) {
    return { imported: false, existingCustomers: customerCount };
  }

  // Ensure service plans exist
  let cablePlans = await prisma.servicePlan.findMany({ where: { serviceType: 'CABLE' } });
  if (cablePlans.length === 0) {
    cablePlans = [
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
  }

  const netPlanCount = await prisma.servicePlan.count({ where: { serviceType: 'INTERNET' } });
  if (netPlanCount === 0) {
    await prisma.servicePlan.createMany({
      data: [
        { serviceType: 'INTERNET', name: 'Fiber 40 Unlimited', speed: '40 Mbps', monthlyPricePaise: 40000, description: 'Unlimited FTTH broadband up to 40 Mbps', isActive: true },
        { serviceType: 'INTERNET', name: 'Fiber 75 Stream', speed: '75 Mbps', monthlyPricePaise: 55000, description: 'Unlimited FTTH broadband up to 75 Mbps', isActive: true },
        { serviceType: 'INTERNET', name: 'Fiber 100 Pro', speed: '100 Mbps', monthlyPricePaise: 70000, description: 'Unlimited fiber up to 100 Mbps', isActive: true },
      ],
    });
  }

  const [owner, worker] = await Promise.all([
    prisma.user.findFirst({ where: { role: { name: 'OWNER' } }, orderBy: { id: 'asc' } }),
    prisma.user.findFirst({ where: { role: { name: 'WORKER' } }, orderBy: { id: 'asc' } }),
  ]);

  const istNow = getISTParts();
  const currMonth = istNow.yearMonth;
  const prevMonth = shiftYearMonth(currMonth, -1);
  const prevMonthDate = new Date(`${prevMonth}-01T09:00:00.000+05:30`);
  const currMonthDate = new Date(`${currMonth}-01T09:00:00.000+05:30`);
  const currDueDate = new Date(`${currMonth}-10T23:59:59.000+05:30`);
  const fallbackPlan = cablePlans.find((p) => p.monthlyPricePaise === 30000) || cablePlans[0];

  const createdCustomers: Array<{ id: number; status: string; cableChargePaise: number }> = [];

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
        assignedWorkerId: row.collectorTag === 'N' ? (owner?.id ?? null) : (worker?.id ?? null),
      },
    });

    if (cableEnabled && matchedPlan) {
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
    await prisma.invoice.create({
      data: {
        invoiceNumber: `INV-${currMonth.replace('-', '')}-${String(seq).padStart(4, '0')}`,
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

    createdCustomers.push({ id: cust.id, status, cableChargePaise });
  }

  await prisma.auditLog.create({
    data: {
      eventId: `AUD-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      userId: owner?.id ?? null,
      userRole: 'OWNER',
      actionType: 'DATASET_IMPORTED',
      entityType: 'Customer',
      entityId: 'BULK_PDF_SEED',
      newDataJson: JSON.stringify({
        totalRows: createdCustomers.length,
        activeBillingPaise: createdCustomers.filter((c) => c.status === 'ACTIVE').reduce((s, c) => s + c.cableChargePaise, 0),
        permanentInitialDataset: true,
      }),
      reason: 'Permanently loaded 195 Cable TV customers from owner dataset into PostgreSQL',
    },
  });

  await prisma.notification.createMany({
    data: [
      {
        targetRole: 'OWNER',
        title: 'Permanent Cable Dataset Loaded (195 Subscribers)',
        message: 'All 195 Cable TV subscribers across SPN (63), AKS (13), and NN (119) zones are saved permanently in PostgreSQL and editable anytime.',
        category: 'SYSTEM',
        linkPath: '/owner/customers',
      },
      ...(worker
        ? [
            {
              userId: worker.id,
              targetRole: 'WORKER',
              title: 'Collection Route Ready',
              message: `Assigned customers across SPN, AKS, and NN zones are ready for ${formatMonthLabel(currMonth)}.`,
              category: 'ANNOUNCEMENT',
              linkPath: '/worker/pending',
            },
          ]
        : []),
    ],
  });

  return { imported: true, customersCount: createdCustomers.length };
}

/**
 * Permanently imports/reconciles the user's 52-customer Internet broadband dataset
 * ONLY when BULK_INTERNET_SEED has never run.
 * Never overwrites, resets, or deletes customer records or edits after initial load.
 */
export async function ensurePermanentInternetDatasetLoaded() {
  const alreadyImported = await prisma.auditLog.findFirst({
    where: { actionType: 'DATASET_IMPORTED', entityId: 'BULK_INTERNET_SEED' },
    select: { id: true },
  });

  if (alreadyImported) {
    const existingInternetCustomers = await prisma.customer.count({ where: { internetEnabled: true } });
    return { imported: false, existingInternetCustomers };
  }

  // Ensure default Owner/Worker placeholder names reflect Nitheesh (N) & Balaji (B)
  await prisma.user.updateMany({
    where: { username: 'owner', fullName: 'Owner' },
    data: { fullName: 'Nitheesh' },
  });
  await prisma.user.updateMany({
    where: { username: 'worker', fullName: 'Field Worker' },
    data: { fullName: 'Balaji' },
  });

  // Ensure Internet service plans matching customer rates exist
  let internetPlans = await prisma.servicePlan.findMany({ where: { serviceType: 'INTERNET' } });
  const requiredInternetPlans = [
    { name: 'Broadband ₹200', speed: 'Basic', monthlyPricePaise: 20000, description: 'Monthly broadband plan ₹200' },
    { name: 'Broadband ₹500', speed: 'Standard', monthlyPricePaise: 50000, description: 'Standard monthly broadband plan ₹500' },
    { name: 'Broadband ₹1000', speed: 'High Speed', monthlyPricePaise: 100000, description: 'Commercial / high-speed broadband plan ₹1000' },
  ];
  for (const planDef of requiredInternetPlans) {
    const exists = internetPlans.some((p) => p.monthlyPricePaise === planDef.monthlyPricePaise);
    if (!exists) {
      const created = await prisma.servicePlan.create({
        data: {
          serviceType: 'INTERNET',
          name: planDef.name,
          speed: planDef.speed,
          monthlyPricePaise: planDef.monthlyPricePaise,
          description: planDef.description,
          isActive: true,
        },
      });
      internetPlans.push(created);
    }
  }

  const [owner, worker, existingCodesRows, existingInvRows, existingInternetRows] = await Promise.all([
    prisma.user.findFirst({ where: { role: { name: 'OWNER' } }, orderBy: { id: 'asc' } }),
    prisma.user.findFirst({ where: { role: { name: 'WORKER' } }, orderBy: { id: 'asc' } }),
    prisma.customer.findMany({ select: { customerCode: true } }),
    prisma.invoice.findMany({ select: { invoiceNumber: true } }),
    prisma.customer.findMany({
      where: { internetEnabled: true, cableEnabled: false, isDeleted: false },
      include: {
        subscriptions: { where: { serviceType: 'INTERNET' } },
        invoices: { orderBy: { accountingMonth: 'desc' }, take: 1 },
        payments: { select: { id: true }, take: 1 },
      },
    }),
  ]);

  const existingByName = new Map(
    existingInternetRows.map((c) => [c.name.trim().toLowerCase(), c])
  );
  const existingCodes = new Set(existingCodesRows.map((c) => c.customerCode.toUpperCase()));
  const existingInvNumbers = new Set(existingInvRows.map((i) => i.invoiceNumber.toUpperCase()));

  let nextSeq = existingCodesRows.length + 1;
  const istNow = getISTParts();
  const currMonth = istNow.yearMonth;
  const prevMonth = shiftYearMonth(currMonth, -1);
  const prevMonthDate = new Date(`${prevMonth}-01T09:00:00.000+05:30`);
  const currMonthDate = new Date(`${currMonth}-01T09:00:00.000+05:30`);
  const currDueDate = new Date(`${currMonth}-10T23:59:59.000+05:30`);
  const fallbackPlan = internetPlans.find((p) => p.monthlyPricePaise === 50000) || internetPlans[0];

  const processedInternetCustomers: Array<{ id: number; status: string; internetChargePaise: number; isPaid: boolean }> = [];
  let createdCount = 0;
  let updatedCount = 0;

  for (let idx = 0; idx < INTERNET_CUSTOMER_DATASET.length; idx++) {
    const row = INTERNET_CUSTOMER_DATASET[idx];
    const amountRupees = row.amountRupees ?? 0;
    const internetChargePaise = amountRupees * 100;
    const status = row.isDA ? 'DISCONNECTED' : 'ACTIVE';
    const matchedPlan =
      (internetChargePaise > 0
        ? internetPlans.find((p) => p.monthlyPricePaise === internetChargePaise)
        : undefined) || fallbackPlan;

    const assignedWorkerId =
      row.paymentCode === 'N'
        ? owner?.id ?? null
        : row.paymentCode === 'B'
        ? worker?.id ?? null
        : null;

    const regDate = new Date(prevMonthDate.getTime() - ((idx % 45) + 3) * 86400000);
    const planLabel = row.amountRupees ? (matchedPlan?.name || `Broadband ₹${row.amountRupees}`) : null;
    const speedLabel = row.amountRupees && matchedPlan?.speed ? matchedPlan.speed : null;
    const billablePaise = status === 'ACTIVE' && !row.isPaid ? internetChargePaise : 0;

    const existingMatch = existingByName.get(row.name.trim().toLowerCase());
    if (existingMatch && existingMatch.payments.length === 0) {
      const cust = await prisma.customer.update({
        where: { id: existingMatch.id },
        data: {
          area: existingMatch.area === 'General' ? 'Internet' : existingMatch.area,
          address: existingMatch.address === 'Address Not Provided' ? 'Internet Broadband Zone' : existingMatch.address,
          status,
          remarks: row.remarks ?? existingMatch.remarks,
          internetEnabled: true,
          internetChargePaise,
          internetPlanName: planLabel,
          internetSpeed: speedLabel,
          assignedWorkerId,
        },
      });

      if (matchedPlan) {
        if (existingMatch.subscriptions.length > 0) {
          await prisma.customerSubscription.update({
            where: { id: existingMatch.subscriptions[0].id },
            data: {
              servicePlanId: matchedPlan.id,
              customPricePaise: internetChargePaise,
              status: status === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE',
            },
          });
        } else {
          await prisma.customerSubscription.create({
            data: {
              customerId: cust.id,
              servicePlanId: matchedPlan.id,
              serviceType: 'INTERNET',
              customPricePaise: internetChargePaise,
              startDate: regDate,
              status: status === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE',
            },
          });
        }
      }

      const currInv = existingMatch.invoices.find((i) => i.accountingMonth === currMonth && !i.isFinalized);
      if (currInv && currInv.paidAmountPaise === 0) {
        await prisma.invoiceLine.deleteMany({
          where: { invoiceId: currInv.id, serviceType: 'INTERNET' },
        });
        await prisma.invoice.update({
          where: { id: currInv.id },
          data: {
            cableChargePaise: 0,
            internetChargePaise: billablePaise,
            currentBillPaise: billablePaise,
            totalPayablePaise: billablePaise + currInv.openingBalancePaise + currInv.adjustmentPaise,
            remainingDuePaise: Math.max(0, billablePaise + currInv.openingBalancePaise + currInv.adjustmentPaise - currInv.creditAppliedPaise),
            status: billablePaise === 0 ? 'PAID' : 'UNPAID',
          },
        });
        if (billablePaise > 0) {
          await prisma.invoiceLine.create({
            data: {
              invoiceId: currInv.id,
              serviceType: 'INTERNET',
              description: 'Monthly Internet Broadband Subscription',
              amountPaise: billablePaise,
            },
          });
        }
      }

      updatedCount += 1;
      processedInternetCustomers.push({
        id: cust.id,
        status,
        internetChargePaise,
        isPaid: row.isPaid,
      });
      continue;
    }

    if (existingMatch) {
      processedInternetCustomers.push({
        id: existingMatch.id,
        status: existingMatch.status,
        internetChargePaise: existingMatch.internetChargePaise,
        isPaid: row.isPaid,
      });
      continue;
    }

    let customerCode = `CN-${String(nextSeq).padStart(4, '0')}`;
    while (existingCodes.has(customerCode.toUpperCase())) {
      nextSeq += 1;
      customerCode = `CN-${String(nextSeq).padStart(4, '0')}`;
    }
    existingCodes.add(customerCode.toUpperCase());
    nextSeq += 1;

    const cust = await prisma.customer.create({
      data: {
        customerCode,
        name: row.name,
        mobile: 'Not Provided',
        alternateMobile: null,
        address: 'Internet Broadband Zone',
        area: 'Internet',
        registrationDate: regDate,
        status,
        remarks: row.remarks,
        cableEnabled: false,
        cableChargePaise: 0,
        cableConnectionNo: null,
        setTopBoxNo: null,
        internetEnabled: true,
        internetChargePaise,
        internetUsername: null,
        internetPlanName: planLabel,
        internetSpeed: speedLabel,
        installationDate: regDate,
        renewalDate: null,
        openingBalancePaise: 0,
        whatsappConsent: false,
        assignedWorkerId,
      },
    });

    if (matchedPlan) {
      await prisma.customerSubscription.create({
        data: {
          customerId: cust.id,
          servicePlanId: matchedPlan.id,
          serviceType: 'INTERNET',
          customPricePaise: internetChargePaise,
          startDate: regDate,
          status: status === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE',
        },
      });
    }

    const codeDigits = customerCode.replace(/\D/g, '') || String(196 + idx).padStart(4, '0');
    let invNumber = `INV-${currMonth.replace('-', '')}-${codeDigits}`;
    while (existingInvNumbers.has(invNumber.toUpperCase())) {
      invNumber = `${invNumber}-I`;
    }
    existingInvNumbers.add(invNumber.toUpperCase());

    await prisma.invoice.create({
      data: {
        invoiceNumber: invNumber,
        customerId: cust.id,
        accountingMonth: currMonth,
        billingDate: currMonthDate,
        dueDate: currDueDate,
        openingBalancePaise: 0,
        cableChargePaise: 0,
        internetChargePaise: billablePaise,
        adjustmentPaise: 0,
        currentBillPaise: billablePaise,
        totalPayablePaise: billablePaise,
        paidAmountPaise: 0,
        creditAppliedPaise: 0,
        remainingDuePaise: billablePaise,
        status: billablePaise === 0 ? 'PAID' : 'UNPAID',
        isFinalized: false,
        lines: {
          create: [
            ...(billablePaise > 0
              ? [{ serviceType: 'INTERNET', description: 'Monthly Internet Broadband Subscription', amountPaise: billablePaise }]
              : []),
          ],
        },
      },
    });

    createdCount += 1;
    processedInternetCustomers.push({
      id: cust.id,
      status,
      internetChargePaise,
      isPaid: row.isPaid,
    });
  }

  await prisma.auditLog.create({
    data: {
      eventId: `AUD-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
      userId: owner?.id ?? null,
      userRole: 'OWNER',
      actionType: 'DATASET_IMPORTED',
      entityType: 'Customer',
      entityId: 'BULK_INTERNET_SEED',
      newDataJson: JSON.stringify({
        totalRows: processedInternetCustomers.length,
        createdCount,
        updatedCount,
        activeBillingPaise: processedInternetCustomers
          .filter((c) => c.status === 'ACTIVE' && !c.isPaid)
          .reduce((s, c) => s + c.internetChargePaise, 0),
        paidCount: processedInternetCustomers.filter((c) => c.isPaid).length,
        disconnectedCount: processedInternetCustomers.filter((c) => c.status === 'DISCONNECTED').length,
        permanentInitialDataset: true,
      }),
      reason: 'Permanently loaded 52 Internet broadband customers from owner dataset into PostgreSQL',
    },
  });

  await prisma.notification.create({
    data: {
      targetRole: 'OWNER',
      title: 'Permanent Internet Dataset Loaded (52 Subscribers)',
      message: 'All 52 Internet broadband customers (assigned to Nitheesh, Balaji, Paid, and DA) are saved permanently in PostgreSQL and editable anytime.',
      category: 'SYSTEM',
      linkPath: '/owner/customers/internet',
    },
  });

  return { imported: true, internetCustomersCount: processedInternetCustomers.length, createdCount, updatedCount };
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

