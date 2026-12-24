/**
 * Provider working schedule validation and booking-slot compatibility helpers.
 */

export const DAYS_ORDER = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
export type ScheduleDayName = (typeof DAYS_ORDER)[number];

export interface WeeklyDaySchedule {
  day: ScheduleDayName;
  active: boolean;
  start: string; // HH:MM (24h)
  end: string;   // HH:MM (24h)
  breakStart?: string | null;
  breakEnd?: string | null;
}

export interface SpecialDateHours {
  date: string; // YYYY-MM-DD
  closed?: boolean;
  start?: string;
  end?: string;
  breakStart?: string | null;
  breakEnd?: string | null;
}

export interface ProviderScheduleData {
  weeklySchedule: WeeklyDaySchedule[] | null;
  unavailableDates: string[];
  specialHours: Record<string, SpecialDateHours>;
}

const HHMM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export function timeToMinutes(hhmm: string): number | null {
  if (!HHMM_REGEX.test(hhmm)) return null;
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

export function validateProviderSchedule(input: {
  weeklySchedule?: unknown;
  unavailableDates?: unknown;
  specialHours?: unknown;
}): { valid: true; data: ProviderScheduleData } | { valid: false; error: string } {
  if (!Array.isArray(input.weeklySchedule) || input.weeklySchedule.length === 0) {
    return { valid: false, error: "Weekly schedule array is required." };
  }

  const seenDays = new Set<string>();
  const cleanWeekly: WeeklyDaySchedule[] = [];

  for (const rawDay of input.weeklySchedule) {
    if (!rawDay || typeof rawDay !== "object") {
      return { valid: false, error: "Invalid day entry in weekly schedule." };
    }
    const dayObj = rawDay as Record<string, unknown>;
    const day = String(dayObj.day || "");
    if (!DAYS_ORDER.includes(day as ScheduleDayName)) {
      return { valid: false, error: `Invalid day name: ${day}` };
    }
    if (seenDays.has(day)) {
      return { valid: false, error: `Duplicate day entry in schedule: ${day}` };
    }
    seenDays.add(day);

    const active = Boolean(dayObj.active);
    const start = String(dayObj.start || "09:00").trim();
    const end = String(dayObj.end || "18:00").trim();
    const breakStart = dayObj.breakStart ? String(dayObj.breakStart).trim() : null;
    const breakEnd = dayObj.breakEnd ? String(dayObj.breakEnd).trim() : null;

    const startMin = timeToMinutes(start);
    const endMin = timeToMinutes(end);
    if (startMin === null || endMin === null) {
      return { valid: false, error: `Invalid time format for ${day}. Expected HH:MM.` };
    }
    if (active && endMin <= startMin) {
      return { valid: false, error: `Closing time must be after opening time for ${day}.` };
    }

    if (breakStart || breakEnd) {
      if (!breakStart || !breakEnd) {
        return { valid: false, error: `Both break start and break end are required for ${day}.` };
      }
      const bStartMin = timeToMinutes(breakStart);
      const bEndMin = timeToMinutes(breakEnd);
      if (bStartMin === null || bEndMin === null || bEndMin <= bStartMin) {
        return { valid: false, error: `Invalid break period for ${day}.` };
      }
      if (active && (bStartMin < startMin || bEndMin > endMin)) {
        return { valid: false, error: `Break period must be within working hours for ${day}.` };
      }
    }

    cleanWeekly.push({
      day: day as ScheduleDayName,
      active,
      start,
      end,
      breakStart,
      breakEnd,
    });
  }

  const cleanUnavailable: string[] = [];
  if (input.unavailableDates !== undefined) {
    if (!Array.isArray(input.unavailableDates)) {
      return { valid: false, error: "unavailableDates must be an array of YYYY-MM-DD strings." };
    }
    for (const d of input.unavailableDates) {
      const s = String(d || "").trim();
      if (!ISO_DATE_REGEX.test(s)) {
        return { valid: false, error: `Invalid unavailable date format: ${s}` };
      }
      if (!cleanUnavailable.includes(s)) cleanUnavailable.push(s);
    }
  }

  const cleanSpecial: Record<string, SpecialDateHours> = {};
  if (input.specialHours !== undefined && input.specialHours !== null) {
    if (typeof input.specialHours !== "object" || Array.isArray(input.specialHours)) {
      return { valid: false, error: "specialHours must be an object keyed by YYYY-MM-DD." };
    }
    for (const [dateKey, val] of Object.entries(input.specialHours as Record<string, unknown>)) {
      if (!ISO_DATE_REGEX.test(dateKey) || !val || typeof val !== "object") {
        return { valid: false, error: `Invalid special hours entry for ${dateKey}.` };
      }
      const v = val as Record<string, unknown>;
      const closed = Boolean(v.closed);
      if (!closed) {
        const s = String(v.start || "").trim();
        const e = String(v.end || "").trim();
        const sMin = timeToMinutes(s);
        const eMin = timeToMinutes(e);
        if (sMin === null || eMin === null || eMin <= sMin) {
          return { valid: false, error: `Invalid special working hours for ${dateKey}.` };
        }
        cleanSpecial[dateKey] = { date: dateKey, closed: false, start: s, end: e };
      } else {
        cleanSpecial[dateKey] = { date: dateKey, closed: true };
      }
    }
  }

  return {
    valid: true,
    data: {
      weeklySchedule: cleanWeekly,
      unavailableDates: cleanUnavailable.sort(),
      specialHours: cleanSpecial,
    },
  };
}

function parseSingleTimeToMinutes(raw: string): number | null {
  const s = raw.trim().toUpperCase();
  const ampm = s.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/);
  if (ampm) {
    let h = parseInt(ampm[1], 10);
    const m = parseInt(ampm[2], 10);
    if (h < 1 || h > 12 || m < 0 || m > 59) return null;
    if (ampm[3] === "AM" && h === 12) h = 0;
    if (ampm[3] === "PM" && h < 12) h += 12;
    return h * 60 + m;
  }
  const h24 = s.match(/^(\d{1,2}):(\d{2})$/);
  if (h24) {
    const h = parseInt(h24[1], 10);
    const m = parseInt(h24[2], 10);
    if (h < 0 || h > 23 || m < 0 || m > 59) return null;
    return h * 60 + m;
  }
  return null;
}

export function parseBookingTimeRangeToMinutes(timeStr: string): { startMin: number; endMin: number } | null {
  if (!timeStr || typeof timeStr !== "string") return null;
  const parts = timeStr.split(/[-–—]/).map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  const startMin = parseSingleTimeToMinutes(parts[0]);
  if (startMin === null) return null;
  const endMin = parts.length > 1 ? parseSingleTimeToMinutes(parts[1]) : startMin + 30;
  return { startMin, endMin: endMin !== null && endMin > startMin ? endMin : startMin + 30 };
}

function getScheduleDayName(isoDate: string): ScheduleDayName | null {
  if (!ISO_DATE_REGEX.test(isoDate)) return null;
  const [y, m, d] = isoDate.split("-").map(Number);
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun..6=Sat
  const map: ScheduleDayName[] = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  return map[weekday] || null;
}

export function isSlotAllowedBySchedule(
  schedule: ProviderScheduleData | null | undefined,
  isoDate: string,
  timeStr: string
): { allowed: true } | { allowed: false; reason: string } {
  // Backward-compatible default: existing providers without a saved schedule remain bookable
  if (!schedule || !Array.isArray(schedule.weeklySchedule) || schedule.weeklySchedule.length === 0) {
    return { allowed: true };
  }

  if (Array.isArray(schedule.unavailableDates) && schedule.unavailableDates.includes(isoDate)) {
    return { allowed: false, reason: "Provider is unavailable on the selected date." };
  }

  const slotRange = parseBookingTimeRangeToMinutes(timeStr);

  const special = schedule.specialHours?.[isoDate];
  if (special) {
    if (special.closed) {
      return { allowed: false, reason: "Provider is closed on the selected date." };
    }
    if (slotRange && special.start && special.end) {
      const openMin = timeToMinutes(special.start);
      const closeMin = timeToMinutes(special.end);
      if (openMin !== null && closeMin !== null && (slotRange.startMin < openMin || slotRange.endMin > closeMin)) {
        return { allowed: false, reason: `Selected time is outside the provider's special hours (${special.start} - ${special.end}).` };
      }
    }
    return { allowed: true };
  }

  const dayName = getScheduleDayName(isoDate);
  if (!dayName) return { allowed: true };

  const dayCfg = schedule.weeklySchedule.find((d) => d.day === dayName);
  if (!dayCfg) return { allowed: true };
  if (!dayCfg.active) {
    return { allowed: false, reason: `Provider is not working on ${dayName}.` };
  }

  if (slotRange) {
    const openMin = timeToMinutes(dayCfg.start);
    const closeMin = timeToMinutes(dayCfg.end);
    if (openMin !== null && closeMin !== null && (slotRange.startMin < openMin || slotRange.endMin > closeMin)) {
      return {
        allowed: false,
        reason: `Selected time is outside working hours for ${dayName} (${dayCfg.start} - ${dayCfg.end}).`,
      };
    }

    if (dayCfg.breakStart && dayCfg.breakEnd) {
      const bStart = timeToMinutes(dayCfg.breakStart);
      const bEnd = timeToMinutes(dayCfg.breakEnd);
      if (bStart !== null && bEnd !== null && slotRange.startMin < bEnd && slotRange.endMin > bStart) {
        return {
          allowed: false,
          reason: `Selected time overlaps the provider's break period (${dayCfg.breakStart} - ${dayCfg.breakEnd}).`,
        };
      }
    }
  }

  return { allowed: true };
}
