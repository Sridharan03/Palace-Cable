import React, { useEffect, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Clock, RefreshCw } from 'lucide-react';
import { apiFetch } from '../../lib/api.ts';
import { formatDateTimeIST, getISTParts, shiftYearMonth } from '../../shared/date.ts';

interface SakaInfo {
  sakaYear: number;
  monthIndex: number;
  monthName: string;
  day: number;
  formatted: string;
  shortFormatted: string;
}

interface HolidayItem {
  date: string;
  name: string;
  type: 'NATIONAL_HOLIDAY' | 'STATE_HOLIDAY' | 'OBSERVANCE';
  region: 'India' | 'Tamil Nadu';
  source: string;
}

interface BusinessEvent {
  date: string;
  title: string;
  category: 'BILLING_START' | 'DUE_DATE' | 'REMINDER_WINDOW' | 'MONTH_CLOSING' | 'WHATSAPP_RUN';
  detail: string;
}

interface CalendarDay {
  day: number;
  isoDate: string;
  weekday: number;
  isSunday: boolean;
  isToday: boolean;
  saka: SakaInfo;
  holidays: HolidayItem[];
  events: BusinessEvent[];
}

interface CalendarResponse {
  yearMonth: string;
  monthLabel: string;
  region: string;
  firstWeekday: number;
  daysInMonth: number;
  nowIST: {
    isoDate: string;
    time24: string;
    saka: SakaInfo;
  };
  syncInfo: {
    source: string;
    isLiveSynced: boolean;
    fetchedAt: string;
    note: string;
  };
  cycleStatus: {
    billingPeriodStatus: string;
    closingStatus: string;
    snapshotRef: string | null;
  };
  days: CalendarDay[];
  holidays: HolidayItem[];
  businessEvents: BusinessEvent[];
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function formatLiveISTClock(date: Date): { dateStr: string; timeStr: string } {
  const dateStr = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  }).format(date);
  const timeStr = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  }).format(date);
  return { dateStr, timeStr };
}

export const IndianCalendarPage: React.FC<{ onNavigate?: (path: string) => void }> = ({ onNavigate }) => {
  const [yearMonth, setYearMonth] = useState(getISTParts().yearMonth);
  const [region, setRegion] = useState<'IN-TN' | 'IN'>('IN-TN');
  const [data, setData] = useState<CalendarResponse | null>(null);
  const [selectedDay, setSelectedDay] = useState<CalendarDay | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [clock, setClock] = useState(() => formatLiveISTClock(new Date()));

  useEffect(() => {
    const id = setInterval(() => setClock(formatLiveISTClock(new Date())), 1000);
    return () => clearInterval(id);
  }, []);

  const loadCalendar = async (month: string, reg: 'IN-TN' | 'IN', forceRefresh = false) => {
    if (forceRefresh) setRefreshing(true);
    else setLoading(true);
    setError('');
    try {
      const res = await apiFetch<CalendarResponse>(
        `/api/calendar/holidays?month=${encodeURIComponent(month)}&region=${reg}&refresh=${forceRefresh ? 'true' : 'false'}`
      );
      setData(res);
      const todayMatch = res.days.find((d) => d.isToday);
      setSelectedDay(todayMatch || res.days[0] || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load Indian calendar');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => {
    loadCalendar(yearMonth, region, false);
  }, [yearMonth, region]);

  const leadingEmpties = data ? Array.from({ length: data.firstWeekday }) : [];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Indian Calendar &amp; Billing Schedule</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Asia/Kolkata (IST) · Gregorian &amp; Indian National Calendar (Saka Era) · India + Tamil Nadu Regional Holidays
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={region}
            onChange={(e) => setRegion(e.target.value as 'IN-TN' | 'IN')}
            className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg"
          >
            <option value="IN-TN">India + Tamil Nadu (Default)</option>
            <option value="IN">India National Holidays</option>
          </select>

          <button
            type="button"
            disabled={refreshing}
            onClick={() => loadCalendar(yearMonth, region, true)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Sync Live Holidays
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs text-red-700">
          {error}
        </div>
      )}

      {/* Live IST & Saka Date Hero Strip */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-slate-900 text-white rounded-xl p-4 flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Live India Time (IST)</p>
            <p className="mt-1 text-xl font-bold font-mono tabular-nums">{clock.timeStr}</p>
            <p className="mt-1 text-xs text-slate-300">{clock.dateStr}</p>
          </div>
          <Clock className="w-5 h-5 text-blue-400 shrink-0" />
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Indian National Calendar (Saka)</p>
          <p className="mt-1 text-lg font-bold text-slate-900">
            {data?.nowIST.saka.formatted || '—'}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Month {data?.nowIST.saka.monthIndex || '—'} of 12 · Rashtriya Panchang
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            {data?.monthLabel || yearMonth} Billing Cycle
          </p>
          <p className="mt-1 text-sm font-bold text-slate-900">
            Period: {data?.cycleStatus.billingPeriodStatus || 'OPEN'} · Report: {data?.cycleStatus.closingStatus || 'DRAFT'}
          </p>
          <p className="mt-1 text-xs text-slate-500 truncate">
            {data?.syncInfo.isLiveSynced ? 'Live holiday feed synced' : 'Using cached/standard regional calendar'} ·{' '}
            {data?.syncInfo.fetchedAt ? formatDateTimeIST(data.syncInfo.fetchedAt) : ''}
          </p>
        </div>
      </div>

      {/* Main Calendar + Day Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <CalendarDays className="w-4 h-4 text-blue-700" />
              <h2 className="text-base font-bold text-slate-900">{data?.monthLabel || yearMonth}</h2>
              <span className="text-xs text-slate-500">· India (IST)</span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setYearMonth(shiftYearMonth(yearMonth, -1))}
                className="p-1.5 text-slate-600 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                aria-label="Previous month"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setYearMonth(getISTParts().yearMonth)}
                className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => setYearMonth(shiftYearMonth(yearMonth, 1))}
                className="p-1.5 text-slate-600 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                aria-label="Next month"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <input
                type="month"
                value={yearMonth}
                onChange={(e) => e.target.value && setYearMonth(e.target.value)}
                className="px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
              />
            </div>
          </div>

          {loading ? (
            <div className="p-8 text-center text-xs text-slate-500">Loading Indian calendar &amp; regional holidays...</div>
          ) : (
            <div className="p-4">
              {/* Legend */}
              <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-600 mb-3 pb-3 border-b border-slate-100">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-emerald-600" />
                  National / TN Holiday
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-purple-600" />
                  Festival / Observance
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-blue-600" />
                  Billing / Due Date
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-amber-600" />
                  Final 5-Day Reminder / Closing
                </span>
              </div>

              {/* Weekday Headers */}
              <div className="grid grid-cols-7 gap-1.5 mb-1.5">
                {WEEKDAYS.map((wd, idx) => (
                  <div
                    key={wd}
                    className={`text-center text-xs font-semibold py-1.5 ${
                      idx === 0 ? 'text-red-600' : 'text-slate-500'
                    }`}
                  >
                    {wd}
                  </div>
                ))}
              </div>

              {/* Month Grid */}
              <div className="grid grid-cols-7 gap-1.5">
                {leadingEmpties.map((_, idx) => (
                  <div key={`empty-${idx}`} className="min-h-[82px] bg-slate-50/70 rounded-lg border border-slate-100" />
                ))}
                {data?.days.map((d) => {
                  const isSelected = selectedDay?.isoDate === d.isoDate;
                  const hasPublicHoliday = d.holidays.some((h) => h.type !== 'OBSERVANCE');
                  const hasObservance = d.holidays.some((h) => h.type === 'OBSERVANCE');
                  const billingEvent = d.events.find(
                    (e) => e.category === 'BILLING_START' || e.category === 'DUE_DATE'
                  );
                  const closingOrReminder = d.events.find(
                    (e) => e.category === 'MONTH_CLOSING' || e.category === 'REMINDER_WINDOW'
                  );

                  return (
                    <button
                      key={d.isoDate}
                      type="button"
                      onClick={() => setSelectedDay(d)}
                      className={`min-h-[82px] p-1.5 rounded-lg border text-left flex flex-col justify-between transition-colors cursor-pointer ${
                        isSelected
                          ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600'
                          : d.isToday
                          ? 'border-blue-400 bg-blue-50/30'
                          : hasPublicHoliday
                          ? 'border-emerald-200 bg-emerald-50/30 hover:bg-emerald-50/60'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-1 w-full">
                        <span
                          className={`text-xs font-bold font-mono ${
                            d.isToday
                              ? 'text-blue-700'
                              : d.isSunday || hasPublicHoliday
                              ? 'text-red-600'
                              : 'text-slate-900'
                          }`}
                        >
                          {d.day}
                        </span>
                        <span className="text-[10px] text-slate-400 font-mono truncate">
                          {d.saka.shortFormatted}
                        </span>
                      </div>

                      <div className="space-y-0.5 mt-1 w-full">
                        {d.holidays.slice(0, 2).map((h, i) => (
                          <div
                            key={i}
                            className={`text-[10px] leading-tight font-medium px-1 py-0.5 rounded truncate ${
                              h.type === 'OBSERVANCE'
                                ? 'bg-purple-100 text-purple-800'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                            title={h.name}
                          >
                            {h.name}
                          </div>
                        ))}
                        {billingEvent && (
                          <div
                            className="text-[10px] leading-tight font-medium px-1 py-0.5 rounded bg-blue-100 text-blue-800 truncate"
                            title={billingEvent.title}
                          >
                            {billingEvent.title}
                          </div>
                        )}
                        {!billingEvent && closingOrReminder && (
                          <div
                            className="text-[10px] leading-tight font-medium px-1 py-0.5 rounded bg-amber-100 text-amber-800 truncate"
                            title={closingOrReminder.title}
                          >
                            {closingOrReminder.category === 'MONTH_CLOSING' ? 'Month Closing' : 'Due Reminder'}
                          </div>
                        )}
                        {hasObservance && d.holidays.length > 2 && (
                          <div className="text-[9px] text-slate-500 px-1">+{d.holidays.length - 2} more</div>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Right Side: Selected Day + Holidays & Cycle Milestones */}
        <div className="space-y-5">
          {selectedDay && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="border-b border-slate-100 pb-3">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Selected Date</p>
                <h3 className="text-base font-bold text-slate-900 mt-0.5">
                  {new Intl.DateTimeFormat('en-IN', {
                    weekday: 'long',
                    day: '2-digit',
                    month: 'long',
                    year: 'numeric',
                    timeZone: 'UTC',
                  }).format(new Date(`${selectedDay.isoDate}T00:00:00Z`))}
                </h3>
                <p className="text-xs text-blue-700 font-medium mt-1">
                  Indian National Calendar: {selectedDay.saka.formatted}
                </p>
              </div>

              <div className="space-y-2.5">
                <p className="text-xs font-semibold text-slate-700">Holidays &amp; Festivals</p>
                {selectedDay.holidays.length === 0 ? (
                  <p className="text-xs text-slate-400">No national or Tamil Nadu holiday on this date.</p>
                ) : (
                  selectedDay.holidays.map((h, idx) => (
                    <div key={idx} className="p-2.5 rounded-lg border border-slate-200 bg-slate-50 text-xs">
                      <p className="font-semibold text-slate-900">{h.name}</p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {h.region} · {h.type.replace('_', ' ')} · {h.source}
                      </p>
                    </div>
                  ))
                )}
              </div>

              <div className="space-y-2.5 pt-2 border-t border-slate-100">
                <p className="text-xs font-semibold text-slate-700">CableNet Automation Schedule</p>
                {selectedDay.events.length === 0 ? (
                  <p className="text-xs text-slate-400">Regular daily collection &amp; field operations.</p>
                ) : (
                  selectedDay.events.map((ev, idx) => (
                    <div key={idx} className="p-2.5 rounded-lg border border-blue-200 bg-blue-50/50 text-xs">
                      <p className="font-semibold text-blue-900">{ev.title}</p>
                      <p className="text-[11px] text-blue-800 mt-0.5">{ev.detail}</p>
                    </div>
                  ))
                )}
              </div>

              {onNavigate && (
                <div className="pt-2 border-t border-slate-100 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => onNavigate('/owner/closing')}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 cursor-pointer"
                  >
                    Open Monthly Closing
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('/owner/whatsapp')}
                    className="px-3 py-1.5 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer"
                  >
                    WhatsApp Schedule
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Monthly Holidays & Key Billing Dates List */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">
              {data?.monthLabel || yearMonth} Holidays &amp; Milestones
            </h3>
            <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto text-xs">
              {data?.holidays.map((h, idx) => (
                <div key={`h-${idx}`} className="py-2 flex items-start justify-between gap-2">
                  <div>
                    <p className="font-medium text-slate-900">{h.name}</p>
                    <p className="text-[11px] text-slate-500">{h.region} · {h.type === 'OBSERVANCE' ? 'Festival' : 'Public Holiday'}</p>
                  </div>
                  <span className="font-mono text-slate-600 shrink-0">{h.date.slice(8, 10)}/{h.date.slice(5, 7)}</span>
                </div>
              ))}
              {data?.businessEvents
                .filter((e, i, arr) => e.category !== 'REMINDER_WINDOW' || arr.findIndex((x) => x.category === 'REMINDER_WINDOW') === i)
                .map((ev, idx) => (
                  <div key={`ev-${idx}`} className="py-2 flex items-start justify-between gap-2">
                    <div>
                      <p className="font-medium text-blue-800">{ev.title}</p>
                      <p className="text-[11px] text-slate-500">CableNet Automated Cycle</p>
                    </div>
                    <span className="font-mono text-blue-700 shrink-0">{ev.date.slice(8, 10)}/{ev.date.slice(5, 7)}</span>
                  </div>
                ))}
            </div>
            {data?.syncInfo.note && (
              <p className="text-[11px] text-slate-400 pt-2 border-t border-slate-100">
                {data.syncInfo.note}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
