/**
 * Pure calendar & Asia/Kolkata date utilities for the Provider Calendar.
 */

export interface CalendarBookingSummary {
  total: number;
  pending: number;
  accepted: number;
  completed: number;
  cancelled: number;
}

export function getTodayIstParts(now: Date = new Date()): { year: number; month: number; day: number; isoDate: string } {
  const isoDate = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const [y, m, d] = isoDate.split("-").map(Number);
  return { year: y, month: m - 1, day: d, isoDate };
}

export function getDaysInMonth(year: number, monthIndex0: number): number {
  return new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
}

export function getFirstWeekdayOfMonth(year: number, monthIndex0: number): number {
  return new Date(Date.UTC(year, monthIndex0, 1)).getUTCDay();
}

export function formatIsoDate(year: number, monthIndex0: number, day: number): string {
  const m = String(monthIndex0 + 1).padStart(2, "0");
  const d = String(day).padStart(2, "0");
  return `${year}-${m}-${d}`;
}

export function shiftMonth(year: number, monthIndex0: number, delta: number): { year: number; month: number } {
  const d = new Date(Date.UTC(year, monthIndex0 + delta, 1));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() };
}

export function formatMonthYearLabel(year: number, monthIndex0: number, locale = "en-IN"): string {
  return new Intl.DateTimeFormat(locale, {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(Date.UTC(year, monthIndex0, 1)));
}

export function classifyBookingStatus(status?: string | null): "pending" | "accepted" | "completed" | "cancelled" {
  const s = String(status || "").trim().toLowerCase();
  if (s === "completed") return "completed";
  if (["cancelled", "rejected", "declined", "expired", "providernoshow", "customernoshow"].includes(s)) {
    return "cancelled";
  }
  if (["accepted", "confirmed", "ontheway", "on the way", "arrived", "started", "in progress", "inprogress"].includes(s)) {
    return "accepted";
  }
  return "pending";
}

export function groupBookingsByDate<T extends { date?: string; status?: string }>(
  bookings: T[]
): Record<string, { items: T[]; summary: CalendarBookingSummary }> {
  const map: Record<string, { items: T[]; summary: CalendarBookingSummary }> = {};
  for (const b of bookings) {
    const key = typeof b.date === "string" ? b.date.trim().slice(0, 10) : "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) continue;
    if (!map[key]) {
      map[key] = {
        items: [],
        summary: { total: 0, pending: 0, accepted: 0, completed: 0, cancelled: 0 },
      };
    }
    map[key].items.push(b);
    map[key].summary.total += 1;
    const bucket = classifyBookingStatus(b.status);
    map[key].summary[bucket] += 1;
  }
  return map;
}
