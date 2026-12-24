"use client";

import { useState, useEffect, useMemo, useCallback } from "react";
import Link from "next/link";
import {
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
  Clock,
  MapPin,
  UserCheck,
  Loader2,
  AlertCircle,
  RefreshCw,
} from "lucide-react";
import { useProviderStore } from "@/store/useProviderStore";
import { useTranslation } from "@/lib/i18n";
import {
  getTodayIstParts,
  getDaysInMonth,
  getFirstWeekdayOfMonth,
  formatIsoDate,
  shiftMonth,
  formatMonthYearLabel,
  classifyBookingStatus,
  groupBookingsByDate,
} from "@/lib/calendarUtils";

const DAYS_OF_WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export default function CalendarPage() {
  const { bookings, fetchProviderBookings } = useProviderStore();
  const { t } = useTranslation();

  const todayIst = useMemo(() => getTodayIstParts(), []);
  const [viewYear, setViewYear] = useState<number>(todayIst.year);
  const [viewMonth, setViewMonth] = useState<number>(todayIst.month);
  const [selectedIsoDate, setSelectedIsoDate] = useState<string>(todayIst.isoDate);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const loadBookings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      await fetchProviderBookings();
    } catch {
      setError("Could not load your calendar appointments. Please try again.");
    } finally {
      setLoading(false);
    }
  }, [fetchProviderBookings]);

  useEffect(() => {
    let active = true;
    fetchProviderBookings()
      .catch(() => {
        if (active) setError("Could not load your calendar appointments. Please try again.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchProviderBookings]);

  const grouped = useMemo(() => groupBookingsByDate(bookings), [bookings]);
  const daysInMonth = useMemo(() => getDaysInMonth(viewYear, viewMonth), [viewYear, viewMonth]);
  const firstWeekday = useMemo(() => getFirstWeekdayOfMonth(viewYear, viewMonth), [viewYear, viewMonth]);
  const monthLabel = useMemo(() => formatMonthYearLabel(viewYear, viewMonth), [viewYear, viewMonth]);

  const selectedDayBookings = useMemo(
    () => grouped[selectedIsoDate]?.items || [],
    [grouped, selectedIsoDate]
  );

  const upcomingBookings = useMemo(() => {
    return bookings
      .filter((b) => {
        const d = typeof b.date === "string" ? b.date.slice(0, 10) : "";
        const bucket = classifyBookingStatus(b.status);
        return d >= todayIst.isoDate && (bucket === "pending" || bucket === "accepted");
      })
      .sort((a, b) => String(a.date || "").localeCompare(String(b.date || "")))
      .slice(0, 5);
  }, [bookings, todayIst.isoDate]);

  const handlePrevMonth = () => {
    const next = shiftMonth(viewYear, viewMonth, -1);
    setViewYear(next.year);
    setViewMonth(next.month);
  };

  const handleNextMonth = () => {
    const next = shiftMonth(viewYear, viewMonth, 1);
    setViewYear(next.year);
    setViewMonth(next.month);
  };

  const handleToday = () => {
    const current = getTodayIstParts();
    setViewYear(current.year);
    setViewMonth(current.month);
    setSelectedIsoDate(current.isoDate);
  };

  const statusBadgeClass = (status: string) => {
    const bucket = classifyBookingStatus(status);
    if (bucket === "completed") return "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300";
    if (bucket === "accepted") return "bg-blue-500/15 text-blue-700 dark:text-blue-300";
    if (bucket === "cancelled") return "bg-rose-500/15 text-rose-700 dark:text-rose-300";
    return "bg-amber-500/15 text-amber-700 dark:text-amber-300";
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
            {t("serviceProvider.scheduleAndJobCalendar")}
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground mt-1">
            {t("serviceProvider.scheduleCalendarDesc")}
          </p>
        </div>

        <Link
          href="/provider/availability"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-card border border-border hover:bg-muted text-xs font-bold text-foreground self-start sm:self-auto"
        >
          <Clock className="h-4 w-4 text-[#1F5F5B]" />
          <span>{t("serviceProvider.configureWorkingHours")}</span>
        </Link>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 flex items-center justify-between gap-3 text-xs text-rose-700 dark:text-rose-300">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={loadBookings}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 text-white font-bold hover:bg-rose-700"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Calendar Grid (2 cols) */}
        <div className="lg:col-span-2 rounded-2xl border border-border bg-card p-4 sm:p-6 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-4">
            <div className="flex items-center gap-2 font-heading font-bold text-base text-foreground">
              <CalendarIcon className="h-5 w-5 text-[#1F5F5B]" />
              <span>{monthLabel}</span>
              {loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleToday}
                className="px-2.5 py-1.5 rounded-lg border border-border hover:bg-muted text-xs font-bold text-foreground"
              >
                Today
              </button>
              <button
                type="button"
                onClick={handlePrevMonth}
                aria-label="Previous month"
                className="p-1.5 rounded-lg border border-border hover:bg-muted text-foreground"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={handleNextMonth}
                aria-label="Next month"
                className="p-1.5 rounded-lg border border-border hover:bg-muted text-foreground"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Days header */}
          <div className="grid grid-cols-7 gap-1 text-center font-bold text-xs text-muted-foreground">
            {DAYS_OF_WEEK.map((d) => (
              <div key={d} className="py-2">{d}</div>
            ))}
          </div>

          {/* Date Cells */}
          <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
            {Array.from({ length: firstWeekday }).map((_, idx) => (
              <div key={`empty-${idx}`} className="h-14 sm:h-20 rounded-xl bg-muted/20" />
            ))}
            {Array.from({ length: daysInMonth }).map((_, i) => {
              const dayNum = i + 1;
              const iso = formatIsoDate(viewYear, viewMonth, dayNum);
              const isSelected = selectedIsoDate === iso;
              const isToday = iso === todayIst.isoDate;
              const summary = grouped[iso]?.summary;

              return (
                <button
                  key={iso}
                  type="button"
                  onClick={() => setSelectedIsoDate(iso)}
                  className={`h-14 sm:h-20 p-1 sm:p-2 rounded-xl border text-left flex flex-col justify-between transition-all ${
                    isSelected
                      ? "bg-blue-600/10 border-blue-600 text-blue-600 shadow-sm font-bold"
                      : isToday
                        ? "bg-emerald-500/5 border-emerald-500/40 text-foreground"
                        : "bg-card border-border/70 hover:bg-muted/40 text-foreground"
                  }`}
                >
                  <div className="flex items-center justify-between w-full">
                    <span className="text-[10px] sm:text-xs font-bold">{dayNum}</span>
                    {isToday && (
                      <span className="hidden sm:inline text-[9px] font-bold px-1.5 py-0.2 rounded bg-emerald-600 text-white">
                        Today
                      </span>
                    )}
                  </div>

                  {summary && summary.total > 0 && (
                    <div className="space-y-0.5 w-full">
                      <div className="flex items-center gap-0.5 flex-wrap">
                        {summary.pending > 0 && <span className="w-1.5 h-1.5 rounded-full bg-amber-500" title="Pending" />}
                        {summary.accepted > 0 && <span className="w-1.5 h-1.5 rounded-full bg-blue-600" title="Accepted" />}
                        {summary.completed > 0 && <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" title="Completed" />}
                        {summary.cancelled > 0 && <span className="w-1.5 h-1.5 rounded-full bg-rose-500" title="Cancelled" />}
                      </div>
                      <span className="block text-[8px] sm:text-[9px] font-bold px-1 py-0.2 rounded bg-blue-600/15 text-blue-700 dark:text-blue-300 truncate">
                        {summary.total} {summary.total === 1 ? "Job" : "Jobs"}
                      </span>
                    </div>
                  )}
                </button>
              );
            })}
          </div>

          {/* Legend */}
          <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-border text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-amber-500" />Pending</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-blue-600" />Accepted / Active</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-emerald-600" />Completed</span>
            <span className="inline-flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-rose-500" />Cancelled / Rejected</span>
          </div>
        </div>

        {/* Selected Date Appointments + Upcoming Sidebar */}
        <div className="space-y-4">
          <div className="rounded-2xl border border-border bg-card p-5 shadow-sm space-y-4">
            <div className="border-b border-border pb-3 flex items-center justify-between gap-2">
              <h3 className="font-heading text-base font-bold text-foreground">
                {selectedIsoDate}
              </h3>
              <span className="text-xs font-bold text-[#1F5F5B]">
                {selectedDayBookings.length} {selectedDayBookings.length === 1 ? "Appointment" : "Appointments"}
              </span>
            </div>

            {selectedDayBookings.length === 0 ? (
              <div className="py-8 text-center text-xs text-muted-foreground space-y-1">
                <CalendarIcon className="h-6 w-6 mx-auto opacity-40" />
                <p className="font-semibold text-foreground">No appointments on this date</p>
                <p>Select a highlighted date or switch months to view other bookings.</p>
              </div>
            ) : (
              <div className="space-y-3">
                {selectedDayBookings.map((b) => (
                  <Link
                    key={b.id}
                    href={`/provider/bookings/${b.id}`}
                    className="block p-4 rounded-xl border border-border/80 bg-muted/20 hover:bg-muted/40 transition-colors space-y-2"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-[#1F5F5B]">{b.time}</span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${statusBadgeClass(b.status)}`}>
                        {b.status}
                      </span>
                    </div>
                    <h4 className="text-xs font-bold text-foreground">{b.serviceName}</h4>
                    <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                      <UserCheck className="h-3.5 w-3.5" />
                      {b.customerName}
                    </p>
                    <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                      <MapPin className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{b.address}</span>
                    </p>
                  </Link>
                ))}
              </div>
            )}
          </div>

          {/* Upcoming Appointments */}
          <div className="rounded-2xl border border-border bg-card p-5 shadow-sm space-y-3">
            <h3 className="font-heading text-sm font-bold text-foreground border-b border-border pb-2">
              Upcoming Appointments
            </h3>
            {upcomingBookings.length === 0 ? (
              <p className="text-xs text-muted-foreground py-2">No upcoming pending or accepted appointments.</p>
            ) : (
              <div className="space-y-2">
                {upcomingBookings.map((b) => (
                  <Link
                    key={b.id}
                    href={`/provider/bookings/${b.id}`}
                    className="flex items-center justify-between p-2.5 rounded-lg border border-border/60 hover:bg-muted/30 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-bold text-foreground truncate">{b.serviceName}</p>
                      <p className="text-[11px] text-muted-foreground">{b.date} • {b.time}</p>
                    </div>
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${statusBadgeClass(b.status)}`}>
                      {b.status}
                    </span>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
