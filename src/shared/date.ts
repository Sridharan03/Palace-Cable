export const IST_TIMEZONE = 'Asia/Kolkata';
export const ACTIVE_PENDING_BASELINE_MONTH = '2026-12';

export function formatINR(paise: number, showDecimals = false): string {
  const rupees = paise / 100;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  }).format(rupees);
}

export function paiseToRupees(paise: number): number {
  return Math.round(paise) / 100;
}

export function rupeesToPaise(rupees: number | string): number {
  const num = typeof rupees === 'string' ? parseFloat(rupees) : rupees;
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * 100);
}

export function getISTParts(date: Date = new Date()): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  isoDate: string;
  yearMonth: string;
} {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const year = Number(map.year);
  const month = Number(map.month);
  const day = Number(map.day);
  const hour = Number(map.hour === '24' ? '00' : map.hour);
  const minute = Number(map.minute);
  const second = Number(map.second);
  const mStr = String(month).padStart(2, '0');
  const dStr = String(day).padStart(2, '0');
  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    isoDate: `${year}-${mStr}-${dStr}`,
    yearMonth: `${year}-${mStr}`,
  };
}

export function shiftYearMonth(yearMonth: string, deltaMonths: number): string {
  const [yStr, mStr] = yearMonth.split('-');
  const y = Number(yStr);
  const m = Number(mStr) - 1;
  const dt = new Date(Date.UTC(y, m + deltaMonths, 1));
  const ny = dt.getUTCFullYear();
  const nm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  return `${ny}-${nm}`;
}

export function formatMonthLabel(yearMonth: string): string {
  const [yStr, mStr] = yearMonth.split('-');
  const dt = new Date(Date.UTC(Number(yStr), Number(mStr) - 1, 15));
  return new Intl.DateTimeFormat('en-IN', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

export function formatDateDDMMYYYY(input: Date | string | null | undefined): string {
  if (!input) return '—';
  const d = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) return '—';
  const { year, month, day } = getISTParts(d);
  return `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year}`;
}

export function formatDateTimeIST(input: Date | string | null | undefined): string {
  if (!input) return '—';
  const d = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(d.getTime())) return '—';
  const { year, month, day, hour, minute } = getISTParts(d);
  const ampm = hour >= 12 ? 'PM' : 'AM';
  const h12 = hour % 12 || 12;
  return `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}/${year} ${String(h12).padStart(2, '0')}:${String(minute).padStart(2, '0')} ${ampm}`;
}

export function istDateRangeToUTC(isoDate: string): { start: Date; end: Date } {
  const start = new Date(`${isoDate}T00:00:00.000+05:30`);
  const end = new Date(`${isoDate}T23:59:59.999+05:30`);
  return { start, end };
}

export function istMonthRangeToUTC(yearMonth: string): { start: Date; end: Date } {
  const [y, m] = yearMonth.split('-').map(Number);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const start = new Date(`${yearMonth}-01T00:00:00.000+05:30`);
  const end = new Date(`${yearMonth}-${String(lastDay).padStart(2, '0')}T23:59:59.999+05:30`);
  return { start, end };
}

export function addISTDaysToIsoDate(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const ny = dt.getUTCFullYear();
  const nm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const nd = String(dt.getUTCDate()).padStart(2, '0');
  return `${ny}-${nm}-${nd}`;
}

export function addISTCalendarDays(input: Date | string, days: number): Date {
  const d = typeof input === 'string' ? new Date(input) : input;
  const { isoDate } = getISTParts(d);
  const targetIso = addISTDaysToIsoDate(isoDate, days);
  return new Date(`${targetIso}T12:00:00.000+05:30`);
}

