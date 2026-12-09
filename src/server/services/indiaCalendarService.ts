import { getPrisma } from '../db.ts';
import { formatMonthLabel, getISTParts } from '../../shared/date.ts';

// Strictly allowlisted authoritative public holiday feeds (prevents SSRF)
const GOOGLE_INDIA_HOLIDAYS_ICS =
  'https://calendar.google.com/calendar/ical/en.indian%23holiday%40group.v.calendar.google.com/public/basic.ics';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export interface SakaDateInfo {
  sakaYear: number;
  monthIndex: number; // 1..12
  monthName: string;
  day: number;
  isLeapYear: boolean;
  formatted: string;
  shortFormatted: string;
}

export interface HolidayItem {
  date: string; // YYYY-MM-DD
  name: string;
  type: 'NATIONAL_HOLIDAY' | 'STATE_HOLIDAY' | 'OBSERVANCE';
  region: 'India' | 'Tamil Nadu';
  source: string;
}

export interface BusinessCalendarEvent {
  date: string; // YYYY-MM-DD
  title: string;
  category: 'BILLING_START' | 'DUE_DATE' | 'REMINDER_WINDOW' | 'MONTH_CLOSING' | 'WHATSAPP_RUN';
  detail: string;
}

const SAKA_MONTH_NAMES = [
  'Chaitra',
  'Vaisakha',
  'Jyaishtha',
  'Ashadha',
  'Shravana',
  'Bhadra',
  'Ashwin',
  'Kartika',
  'Agrahayana',
  'Pausha',
  'Magha',
  'Phalguna',
];

export function isGregorianLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * Exact Government of India Indian National Calendar (Saka Samvat) conversion.
 * Chaitra 1 starts on March 22 (common year) or March 21 (leap year).
 */
export function gregorianToSaka(year: number, month: number, day: number): SakaDateInfo {
  const isLeap = isGregorianLeapYear(year);
  const targetMs = Date.UTC(year, month - 1, day);
  const chaitraStartDay = isLeap ? 21 : 22;
  const chaitraStartMs = Date.UTC(year, 2, chaitraStartDay); // March = month index 2

  let sakaYear: number;
  let dayOffset: number;
  let chaitraLen: number;

  if (targetMs >= chaitraStartMs) {
    sakaYear = year - 78;
    dayOffset = Math.round((targetMs - chaitraStartMs) / 86400000);
    chaitraLen = isLeap ? 31 : 30;
  } else {
    const prevYear = year - 1;
    const prevIsLeap = isGregorianLeapYear(prevYear);
    const prevChaitraStartMs = Date.UTC(prevYear, 2, prevIsLeap ? 21 : 22);
    sakaYear = year - 79;
    dayOffset = Math.round((targetMs - prevChaitraStartMs) / 86400000);
    chaitraLen = prevIsLeap ? 31 : 30;
  }

  const monthLengths = [chaitraLen, 31, 31, 31, 31, 31, 30, 30, 30, 30, 30, 30];
  let rem = dayOffset;
  let monthIndex = 0;
  while (monthIndex < 11 && rem >= monthLengths[monthIndex]) {
    rem -= monthLengths[monthIndex];
    monthIndex++;
  }

  const sakaDay = rem + 1;
  const monthName = SAKA_MONTH_NAMES[monthIndex];

  return {
    sakaYear,
    monthIndex: monthIndex + 1,
    monthName,
    day: sakaDay,
    isLeapYear: chaitraLen === 31,
    formatted: `${sakaDay} ${monthName} ${sakaYear} Saka`,
    shortFormatted: `${sakaDay} ${monthName.slice(0, 3)}`,
  };
}

function unescapeIcsText(value: string): string {
  return value.replace(/\\,/g, ',').replace(/\\;/g, ';').replace(/\\n/g, ' ').trim();
}

function parseGoogleIndiaIcs(icsRaw: string, targetYear: number): HolidayItem[] {
  const unfolded = icsRaw.replace(/\r?\n[ \t]/g, '');
  const lines = unfolded.split(/\r?\n/);

  const items: HolidayItem[] = [];
  let inEvent = false;
  let dtStart = '';
  let summary = '';
  let description = '';

  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') {
      inEvent = true;
      dtStart = '';
      summary = '';
      description = '';
      continue;
    }
    if (line === 'END:VEVENT') {
      if (inEvent && dtStart && summary) {
        const y = Number(dtStart.slice(0, 4));
        if (y === targetYear && /^\d{8}$/.test(dtStart)) {
          const isoDate = `${dtStart.slice(0, 4)}-${dtStart.slice(4, 6)}-${dtStart.slice(6, 8)}`;
          const isPublic = description.toLowerCase().includes('public holiday');
          items.push({
            date: isoDate,
            name: unescapeIcsText(summary),
            type: isPublic ? 'NATIONAL_HOLIDAY' : 'OBSERVANCE',
            region: 'India',
            source: 'Google India Public Calendar (Live ICS)',
          });
        }
      }
      inEvent = false;
      continue;
    }
    if (!inEvent) continue;

    if (line.startsWith('DTSTART')) {
      const idx = line.indexOf(':');
      if (idx !== -1) dtStart = line.slice(idx + 1).trim().slice(0, 8);
    } else if (line.startsWith('SUMMARY:')) {
      summary = line.slice('SUMMARY:'.length);
    } else if (line.startsWith('DESCRIPTION:')) {
      description = line.slice('DESCRIPTION:'.length);
    }
  }

  return items;
}

/**
 * Tamil Nadu regional state holidays & fixed national observances to complement
 * the live India public holiday feed (Pongal/Thiruvalluvar/Tamil New Year/May Day).
 */
function getTamilNaduStateHolidays(year: number, existingHolidays: HolidayItem[]): HolidayItem[] {
  const hasSummary = (date: string, needle: string) =>
    existingHolidays.some((h) => h.date === date && h.name.toLowerCase().includes(needle.toLowerCase()));

  // Check if Pongal was parsed from the live ICS feed (usually Jan 14 or Jan 15)
  const livePongal = existingHolidays.find(
    (h) => h.date.startsWith(`${year}-01-`) && h.name.toLowerCase().includes('pongal')
  );
  const pongalDate = livePongal ? livePongal.date : `${year}-01-15`;
  const pongalDay = Number(pongalDate.slice(8, 10));
  const thiruvalluvarDate = `${year}-01-${String(pongalDay + 1).padStart(2, '0')}`;
  const uzhavarDate = `${year}-01-${String(pongalDay + 2).padStart(2, '0')}`;

  const tnHolidays: HolidayItem[] = [
    {
      date: pongalDate,
      name: 'Thai Pongal (Tamil Nadu State Holiday)',
      type: 'STATE_HOLIDAY',
      region: 'Tamil Nadu',
      source: 'Tamil Nadu State Calendar',
    },
    {
      date: thiruvalluvarDate,
      name: 'Thiruvalluvar Day',
      type: 'STATE_HOLIDAY',
      region: 'Tamil Nadu',
      source: 'Tamil Nadu State Calendar',
    },
    {
      date: uzhavarDate,
      name: 'Uzhavar Thirunal',
      type: 'STATE_HOLIDAY',
      region: 'Tamil Nadu',
      source: 'Tamil Nadu State Calendar',
    },
    {
      date: `${year}-01-26`,
      name: 'Republic Day',
      type: 'NATIONAL_HOLIDAY',
      region: 'India',
      source: 'National Portal of India',
    },
    {
      date: `${year}-04-14`,
      name: 'Tamil New Year (Puthandu) / Ambedkar Jayanti',
      type: 'STATE_HOLIDAY',
      region: 'Tamil Nadu',
      source: 'Tamil Nadu State Calendar',
    },
    {
      date: `${year}-05-01`,
      name: 'May Day (Labour Day)',
      type: 'STATE_HOLIDAY',
      region: 'Tamil Nadu',
      source: 'Tamil Nadu State Calendar',
    },
    {
      date: `${year}-08-15`,
      name: 'Independence Day',
      type: 'NATIONAL_HOLIDAY',
      region: 'India',
      source: 'National Portal of India',
    },
    {
      date: `${year}-10-02`,
      name: 'Gandhi Jayanti',
      type: 'NATIONAL_HOLIDAY',
      region: 'India',
      source: 'National Portal of India',
    },
    {
      date: `${year}-12-25`,
      name: 'Christmas Day',
      type: 'NATIONAL_HOLIDAY',
      region: 'India',
      source: 'National Portal of India',
    },
  ];

  const merged = [...existingHolidays];
  for (const tn of tnHolidays) {
    if (tn.name.includes('Pongal') && hasSummary(tn.date, 'pongal')) {
      // Upgrade existing Pongal observance to Tamil Nadu state holiday
      const existing = merged.find((h) => h.date === tn.date && h.name.toLowerCase().includes('pongal'));
      if (existing) {
        existing.type = 'STATE_HOLIDAY';
        existing.region = 'Tamil Nadu';
      }
      continue;
    }
    if (tn.date.endsWith('-04-14') && hasSummary(tn.date, 'ambedkar')) {
      const existing = merged.find((h) => h.date === tn.date && h.name.toLowerCase().includes('ambedkar'));
      if (existing) {
        existing.name = 'Tamil New Year (Puthandu) & Ambedkar Jayanti';
        existing.region = 'Tamil Nadu';
      }
      continue;
    }
    const alreadyExact = merged.some(
      (h) => h.date === tn.date && h.name.toLowerCase().includes(tn.name.split(' ')[0].toLowerCase())
    );
    if (!alreadyExact) {
      merged.push(tn);
    }
  }

  return merged.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
}

export async function getIndianHolidaysForYear(
  year: number,
  options: { forceRefresh?: boolean; region?: string } = {}
): Promise<{
  year: number;
  region: string;
  holidays: HolidayItem[];
  source: string;
  isLiveSynced: boolean;
  fetchedAt: string;
}> {
  const prisma = getPrisma();
  const region = options.region || 'IN-TN';

  const cached = await prisma.calendarHolidayCache.findUnique({
    where: { year_region: { year, region } },
  });

  if (!options.forceRefresh && cached && Date.now() - cached.fetchedAt.getTime() < CACHE_TTL_MS) {
    try {
      const parsed = JSON.parse(cached.holidaysJson) as HolidayItem[];
      return {
        year,
        region,
        holidays: parsed,
        source: cached.sourceUrl,
        isLiveSynced: true,
        fetchedAt: cached.fetchedAt.toISOString(),
      };
    } catch {
      // fall through to refresh
    }
  }

  let liveItems: HolidayItem[] = [];
  let source = GOOGLE_INDIA_HOLIDAYS_ICS;
  let isLiveSynced = false;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    const response = await fetch(GOOGLE_INDIA_HOLIDAYS_ICS, {
      signal: controller.signal,
      headers: { Accept: 'text/calendar' },
    });
    clearTimeout(timeout);

    if (response.ok) {
      const text = await response.text();
      liveItems = parseGoogleIndiaIcs(text, year);
      isLiveSynced = liveItems.length > 0;
    }
  } catch {
    isLiveSynced = false;
  }

  if (!isLiveSynced && cached) {
    try {
      const parsed = JSON.parse(cached.holidaysJson) as HolidayItem[];
      return {
        year,
        region,
        holidays: parsed,
        source: `${cached.sourceUrl} (Cached)`,
        isLiveSynced: false,
        fetchedAt: cached.fetchedAt.toISOString(),
      };
    } catch {
      // continue to fallback
    }
  }

  const combined = getTamilNaduStateHolidays(year, liveItems);
  const now = new Date();

  if (isLiveSynced) {
    await prisma.calendarHolidayCache.upsert({
      where: { year_region: { year, region } },
      update: {
        sourceUrl: source,
        holidaysJson: JSON.stringify(combined),
        fetchedAt: now,
      },
      create: {
        year,
        region,
        sourceUrl: source,
        holidaysJson: JSON.stringify(combined),
        fetchedAt: now,
      },
    });
  } else {
    source = 'National Portal + Tamil Nadu Fixed Calendar (Live feed unavailable)';
  }

  return {
    year,
    region,
    holidays: combined,
    source,
    isLiveSynced,
    fetchedAt: now.toISOString(),
  };
}

export async function getMonthlyIndianCalendar(
  yearMonth: string,
  options: { forceRefresh?: boolean; region?: string } = {}
) {
  if (!/^\d{4}-\d{2}$/.test(yearMonth)) {
    throw new Error('Invalid month format. Expected YYYY-MM.');
  }

  const prisma = getPrisma();
  const [year, month] = yearMonth.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay(); // 0=Sun..6=Sat

  const [holidayFeed, settings, period, closing] = await Promise.all([
    getIndianHolidaysForYear(year, options),
    prisma.businessSettings.findUnique({ where: { id: 1 } }),
    prisma.billingPeriod.findUnique({ where: { billingPeriod: yearMonth } }),
    prisma.monthlyClosing.findUnique({
      where: { accountingMonth: yearMonth },
      select: { status: true, snapshotRef: true, approvedAt: true, finalizedAt: true },
    }),
  ]);

  const billingDay = Math.min(28, Math.max(1, settings?.monthlyBillingDay ?? 1));
  const dueDay = Math.min(28, Math.max(1, settings?.paymentDueDay ?? 10));
  const reminderStartDay = Math.max(1, daysInMonth - 4);

  const monthHolidays = holidayFeed.holidays.filter((h) => h.date.startsWith(`${yearMonth}-`));

  // Build CableNet business events for the month
  const businessEvents: BusinessCalendarEvent[] = [
    {
      date: `${yearMonth}-${String(billingDay).padStart(2, '0')}`,
      title: 'Monthly Billing Starts',
      category: 'BILLING_START',
      detail: 'New billing period opens, prior unpaid dues carry forward, monthly counters start at ₹0, and PDF bills / WhatsApp Click-to-Chat reminders are ready.',
    },
    {
      date: `${yearMonth}-${String(dueDay).padStart(2, '0')}`,
      title: 'Monthly Payment Due Date',
      category: 'DUE_DATE',
      detail: 'Target payment cutoff before accounts move to Overdue status.',
    },
  ];

  for (let d = reminderStartDay; d <= daysInMonth; d++) {
    businessEvents.push({
      date: `${yearMonth}-${String(d).padStart(2, '0')}`,
      title: d === reminderStartDay ? 'Final 5-Day Reminders Start' : 'Final Payment Reminder Window',
      category: 'REMINDER_WINDOW',
      detail: 'Send payment reminders manually using WhatsApp Click-to-Chat to unpaid active customers.',
    });
  }

  businessEvents.push({
    date: `${yearMonth}-${String(daysInMonth).padStart(2, '0')}`,
    title: 'Monthly Closing & Report Generation',
    category: 'MONTH_CLOSING',
    detail: 'Month-end cutoff, exception check, and automatic generation of the monthly business report for Owner approval.',
  });

  const istNow = getISTParts();
  const todaySaka = gregorianToSaka(istNow.year, istNow.month, istNow.day);

  const days = [];
  for (let d = 1; d <= daysInMonth; d++) {
    const isoDate = `${yearMonth}-${String(d).padStart(2, '0')}`;
    const weekday = new Date(Date.UTC(year, month - 1, d)).getUTCDay();
    const saka = gregorianToSaka(year, month, d);
    const holidays = monthHolidays.filter((h) => h.date === isoDate);
    const events = businessEvents.filter((e) => e.date === isoDate);
    days.push({
      day: d,
      isoDate,
      weekday,
      isSunday: weekday === 0,
      isToday: isoDate === istNow.isoDate,
      saka,
      holidays,
      events,
    });
  }

  return {
    yearMonth,
    monthLabel: formatMonthLabel(yearMonth),
    region: holidayFeed.region,
    firstWeekday,
    daysInMonth,
    nowIST: {
      isoDate: istNow.isoDate,
      time24: `${String(istNow.hour).padStart(2, '0')}:${String(istNow.minute).padStart(2, '0')}:${String(istNow.second).padStart(2, '0')}`,
      saka: todaySaka,
    },
    syncInfo: {
      source: holidayFeed.source,
      isLiveSynced: holidayFeed.isLiveSynced,
      fetchedAt: holidayFeed.fetchedAt,
      note: 'Lunar-sighting festival dates update automatically from the live Indian holiday feed.',
    },
    cycleStatus: {
      billingPeriodStatus: period?.status || (yearMonth === istNow.yearMonth ? 'OPEN' : 'PENDING'),
      closingStatus: closing?.status || 'DRAFT',
      snapshotRef: closing?.snapshotRef || null,
    },
    days,
    holidays: monthHolidays,
    businessEvents,
  };
}
