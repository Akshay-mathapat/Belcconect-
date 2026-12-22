"use client";

import { useState, useEffect } from "react";
import { Sun, Sunset, Moon, Zap, Calendar as CalendarIcon, Clock, AlertCircle, CheckCircle2 } from "lucide-react";
import { useTranslation } from "@/lib/i18n";

const INSTANT_SLOT = "Instant (ASAP)";

interface TimeSlotPickerProps {
  selectedDate: string; // YYYY-MM-DD format
  onDateChange: (date: string) => void;
  selectedTime: string; // e.g. "09:00 AM – 10:00 AM"
  onTimeChange: (time: string) => void;
  providerId?: string | null;
}

// Format 24-hour number (0-24) to 12-hour AM/PM string
function format12Hour(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  const isPM = h >= 12;
  const display = h > 12 ? h - 12 : h === 0 ? 12 : h;
  return `${display}:00 ${isPM ? "PM" : "AM"}`;
}

// Check if a time slot is already booked
function isSlotBooked(slot: string, bookedSlots: string[]): boolean {
  if (!bookedSlots || bookedSlots.length === 0) return false;

  const normSlot = slot.toLowerCase().replace(/\s+/g, "").replace(/–/g, "-");

  return bookedSlots.some((b) => {
    if (!b) return false;
    const normB = b.toLowerCase().replace(/\s+/g, "").replace(/–/g, "-");
    if (normSlot === normB) return true;

    // Match start time e.g. "10:00am" matching "10:00am-11:00am"
    const slotStart = normSlot.split("-")[0];
    const bStart = normB.split("-")[0];
    if (slotStart && bStart && slotStart === bStart) return true;

    return false;
  });
}

// Check if a time slot has already passed for the selected date
function isSlotInPast(slot: string, selectedDateStr: string): boolean {
  if (!selectedDateStr) return false;

  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  const todayStr = `${yyyy}-${mm}-${dd}`;

  // If selected date is in the future, it's not in the past
  if (selectedDateStr > todayStr) return false;

  // If selected date is before today (yesterday or earlier), all slots are in the past
  if (selectedDateStr < todayStr) return true;

  // Selected date IS today! Parse slot start time e.g. "9:00 AM – 10:00 AM" or "09:00 AM - 10:00 AM"
  const startPart = slot.split(/–|-/)[0]?.trim();
  if (!startPart) return false;

  const match = startPart.match(/(\d+):(\d+)\s*(AM|PM)/i);
  if (!match) return false;

  let hour = parseInt(match[1], 10);
  const minute = parseInt(match[2], 10);
  const ampm = match[3].toUpperCase();

  if (ampm === "PM" && hour < 12) hour += 12;
  if (ampm === "AM" && hour === 12) hour = 0;

  const slotStartMinutes = hour * 60 + minute;
  const currentMinutes = now.getHours() * 60 + now.getMinutes();

  // Slot has passed if slot start time is less than or equal to current time
  return slotStartMinutes <= currentMinutes;
}

// Generate next 7 days for quick date selection
function getNext7Days() {
  const days = [];
  const today = new Date();

  for (let i = 0; i < 7; i++) {
    const d = new Date();
    d.setDate(today.getDate() + i);

    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const dateStr = `${yyyy}-${mm}-${dd}`;

    const dayName = d.toLocaleDateString("en-US", { weekday: "short" });
    const fullDayName = d.toLocaleDateString("en-US", { weekday: "long" });
    const monthName = d.toLocaleDateString("en-US", { month: "short" });
    const dayNum = d.getDate();

    const displayTitle = `${fullDayName}, ${monthName} ${dayNum}`;
    const badge = i === 0 ? "Today" : i === 1 ? "Tomorrow" : dayName;

    days.push({
      dateStr,
      fullDayName,
      displayTitle,
      shortLabel: `${dayName}, ${monthName} ${dayNum}`,
      badge,
      dayOfWeek: fullDayName,
    });
  }

  return days;
}

// Compute full 24x7 hourly slots (12:00 AM - 12:00 AM)
function get24x7Slots() {
  const lateNight: string[] = [];
  const morning: string[] = [];
  const afternoon: string[] = [];
  const eveningNight: string[] = [];

  for (let h = 0; h < 24; h++) {
    const label = `${format12Hour(h)} – ${format12Hour(h + 1)}`;
    if (h < 6) {
      lateNight.push(label);
    } else if (h < 12) {
      morning.push(label);
    } else if (h < 17) {
      afternoon.push(label);
    } else {
      eveningNight.push(label);
    }
  }

  return { isOff: false, lateNight, morning, afternoon, eveningNight };
}

export default function TimeSlotPicker({
  selectedDate,
  onDateChange,
  selectedTime,
  onTimeChange,
  providerId,
}: TimeSlotPickerProps) {
  const { t } = useTranslation();
  const days = getNext7Days();

  const [bookedSlots, setBookedSlots] = useState<string[]>([]);
  const [isLoadingSlots, setIsLoadingSlots] = useState(false);

  // If no date selected yet, default to today
  useEffect(() => {
    if (!selectedDate && days.length > 0) {
      onDateChange(days[0].dateStr);
    }
  }, [selectedDate, days, onDateChange]);

  // Fetch already booked slots for the selected date
  useEffect(() => {
    if (!selectedDate) return;

    let isMounted = true;
    setIsLoadingSlots(true);

    const url = `/api/bookings/booked-slots?date=${encodeURIComponent(selectedDate)}${
      providerId ? `&providerId=${encodeURIComponent(providerId)}` : ""
    }`;

    fetch(url)
      .then((res) => res.json())
      .then((data) => {
        if (isMounted && data.bookedSlots && Array.isArray(data.bookedSlots)) {
          setBookedSlots(data.bookedSlots);
        }
      })
      .catch((err) => {
        console.error("Error loading booked slots:", err);
      })
      .finally(() => {
        if (isMounted) setIsLoadingSlots(false);
      });

    return () => {
      isMounted = false;
    };
  }, [selectedDate, providerId]);

  // Reset selected time if it becomes booked or has passed
  useEffect(() => {
    if (selectedTime && (isSlotBooked(selectedTime, bookedSlots) || isSlotInPast(selectedTime, selectedDate))) {
      onTimeChange("");
    }
  }, [selectedTime, bookedSlots, selectedDate, onTimeChange]);

  // Determine current day info
  const selectedDayObj = days.find((d) => d.dateStr === selectedDate) || {
    dateStr: selectedDate,
    fullDayName: new Date(selectedDate || Date.now()).toLocaleDateString("en-US", { weekday: "long" }),
    displayTitle: new Date(selectedDate || Date.now()).toLocaleDateString("en-US", {
      weekday: "long",
      month: "short",
      day: "numeric",
    }),
    shortLabel: new Date(selectedDate || Date.now()).toLocaleDateString("en-US", {
      weekday: "short",
      month: "short",
      day: "numeric",
    }),
    badge: "",
    dayOfWeek: new Date(selectedDate || Date.now()).toLocaleDateString("en-US", { weekday: "long" }),
  };

  const rawSlotData = get24x7Slots();
  const allRawSlots = rawSlotData.lateNight.concat(
    rawSlotData.morning,
    rawSlotData.afternoon,
    rawSlotData.eveningNight
  );

  // Filter out already-booked or past time slots so earlier/passed timings are NOT shown/selectable
  const slotData = {
    isOff: rawSlotData.isOff,
    lateNight: rawSlotData.lateNight.filter((slot) => !isSlotBooked(slot, bookedSlots) && !isSlotInPast(slot, selectedDate)),
    morning: rawSlotData.morning.filter((slot) => !isSlotBooked(slot, bookedSlots) && !isSlotInPast(slot, selectedDate)),
    afternoon: rawSlotData.afternoon.filter((slot) => !isSlotBooked(slot, bookedSlots) && !isSlotInPast(slot, selectedDate)),
    eveningNight: rawSlotData.eveningNight.filter((slot) => !isSlotBooked(slot, bookedSlots) && !isSlotInPast(slot, selectedDate)),
    totalBooked: allRawSlots.filter((slot) => isSlotBooked(slot, bookedSlots)).length,
    totalPassed: allRawSlots.filter((slot) => isSlotInPast(slot, selectedDate)).length,
  };

  // Compute current today string for date comparison
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, "0");
  const dd = String(now.getDate()).padStart(2, "0");
  const todayStr = `${yyyy}-${mm}-${dd}`;
  const isTodaySelected = Boolean(selectedDate && selectedDate === todayStr);

  const totalAvailableCount =
    (isTodaySelected ? 1 : 0) +
    slotData.lateNight.length +
    slotData.morning.length +
    slotData.afternoon.length +
    slotData.eveningNight.length;

  const getEmptySlotMessage = () => {
    const isPastDate = Boolean(selectedDate && selectedDate < todayStr);
    const isToday = Boolean(selectedDate && selectedDate === todayStr);

    if (isPastDate) {
      return {
        title: t("booking.selectedDatePassed"),
        description: t("booking.datePassedDesc", { date: selectedDayObj.displayTitle }),
        variant: "amber" as const,
      };
    }

    if (isToday && slotData.totalPassed > 0 && slotData.totalBooked === 0) {
      return {
        title: t("booking.todaySlotsPassed"),
        description: t("booking.todaySlotsPassedDesc", { date: selectedDayObj.displayTitle }),
        variant: "amber" as const,
      };
    }

    if (slotData.totalPassed > 0 && slotData.totalBooked > 0) {
      return {
        title: t("booking.noAvailableSlots"),
        description: t("booking.noAvailableSlotsDesc", { date: selectedDayObj.displayTitle }),
        variant: "rose" as const,
      };
    }

    return {
      title: t("booking.allSlotsBooked"),
      description: t("booking.allSlotsBookedDesc", { date: selectedDayObj.displayTitle }),
      variant: "rose" as const,
    };
  };

  return (
    <div className="space-y-6">
      {/* 1. Date Selection Header & Chips */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
            <CalendarIcon className="w-4 h-4 text-primary" />
            {t("booking.selectServiceDate")}
          </label>
          <span className="text-xs font-semibold text-primary">{selectedDayObj.displayTitle}</span>
        </div>

        {/* Scrollable Horizontal Date Chips */}
        <div className="flex gap-2.5 overflow-x-auto pb-2 scrollbar-none">
          {days.map((d) => {
            const isSelected = selectedDate === d.dateStr;
            return (
              <button
                key={d.dateStr}
                type="button"
                onClick={() => {
                  onDateChange(d.dateStr);
                  onTimeChange("");
                }}
                className={`flex-shrink-0 px-4 py-3 rounded-2xl border text-left transition-all cursor-pointer min-w-[120px] flex flex-col justify-between ${
                  isSelected
                    ? "border-primary bg-primary/10 ring-2 ring-primary/30 shadow-md"
                    : "border-border bg-card hover:border-primary/50 hover:bg-muted/30"
                }`}
              >
                <div className="flex items-center justify-between w-full mb-1">
                  <span
                    className={`text-[10px] font-bold uppercase tracking-wider ${
                      isSelected ? "text-primary" : "text-muted-foreground"
                    }`}
                  >
                    {d.badge || d.fullDayName.slice(0, 3)}
                  </span>
                  {isSelected && <CheckCircle2 className="w-3.5 h-3.5 text-primary" />}
                </div>
                <span className={`text-xs font-extrabold ${isSelected ? "text-foreground" : "text-foreground/80"}`}>
                  {d.shortLabel}
                </span>
              </button>
            );
          })}
        </div>

        {/* Custom Calendar Picker fallback */}
        <div className="mt-3 flex items-center gap-2">
          <span className="text-[11px] text-muted-foreground font-medium">{t("booking.pickAnotherDate")}</span>
          <input
            type="date"
            min={todayStr}
            value={selectedDate}
            onChange={(e) => {
              if (e.target.value) {
                onDateChange(e.target.value);
                onTimeChange("");
              }
            }}
            className="px-3 py-1.5 rounded-xl border border-border bg-card text-xs text-foreground font-medium focus:ring-2 focus:ring-primary focus:border-transparent outline-none cursor-pointer"
          />
        </div>
      </div>

      {/* 2. Provider Working Hours & Slots Status */}
      {slotData.isOff ? (
        <div className="p-5 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-600 dark:text-amber-400 text-xs font-semibold flex items-center gap-3">
          <AlertCircle className="w-5 h-5 shrink-0 text-amber-500" />
          <div>
            <p className="font-bold text-sm text-foreground">{t("booking.providerOffDuty")}</p>
            <p className="text-[11px] opacity-90 mt-0.5">
              {t("booking.providerOffDutyDesc", { day: selectedDayObj.fullDayName })}
            </p>
          </div>
        </div>
      ) : totalAvailableCount === 0 ? (() => {
        const emptyInfo = getEmptySlotMessage();
        const isAmber = emptyInfo.variant === "amber";
        return (
          <div className={`p-5 rounded-2xl text-xs font-semibold flex items-start gap-3 border ${
            isAmber
              ? "bg-amber-500/10 border-amber-500/20 text-amber-600 dark:text-amber-400"
              : "bg-rose-500/10 border-rose-500/20 text-rose-600 dark:text-rose-400"
          }`}>
            <AlertCircle className={`w-5 h-5 shrink-0 mt-0.5 ${isAmber ? "text-amber-500" : "text-rose-500"}`} />
            <div>
              <p className="font-bold text-sm text-foreground">{emptyInfo.title}</p>
              <p className="text-[11px] opacity-90 mt-0.5 leading-relaxed">
                {emptyInfo.description}
              </p>
            </div>
          </div>
        );
      })() : (
        <div className="space-y-5 border-t border-border/80 pt-5">
          <div className="flex items-center justify-between">
            <label className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-primary" />
              {t("booking.availableTimeSlots")}
            </label>
            <div className="flex items-center gap-2">
              {slotData.totalBooked > 0 && (
                <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400 bg-amber-500/10 px-2 py-0.5 rounded-full">
                  {slotData.totalBooked} slot{slotData.totalBooked > 1 ? "s" : ""} booked
                </span>
              )}
              {slotData.totalPassed > 0 && (
                <span className="text-[10px] font-bold text-muted-foreground bg-muted px-2 py-0.5 rounded-full">
                  {slotData.totalPassed} slot{slotData.totalPassed > 1 ? "s" : ""} passed
                </span>
              )}
              {selectedTime ? (
                <span className="text-xs font-bold text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2.5 py-0.5 rounded-full">
                  Selected: {selectedTime}
                </span>
              ) : (
                <span className="text-[11px] text-muted-foreground font-medium">{t("booking.selectAvailableSlot")}</span>
              )}
            </div>
          </div>

          {isTodaySelected && (
            <button
              type="button"
              onClick={() => onTimeChange(INSTANT_SLOT)}
              className={`w-full py-3 px-4 rounded-xl border text-xs sm:text-sm font-bold flex items-center justify-between gap-3 transition-all cursor-pointer ${
                selectedTime === INSTANT_SLOT
                  ? "border-emerald-500 bg-emerald-600 text-white shadow-md ring-2 ring-emerald-500/40"
                  : "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20"
              }`}
            >
              <span className="flex items-center gap-2">
                <Zap className="w-4 h-4 shrink-0" />
                <span>Book Right Now (24×7 Instant / ASAP)</span>
              </span>
              <span className="text-[11px] font-semibold opacity-90">Available Now</span>
            </button>
          )}

          {[
            { id: "morning", label: t("booking.morning"), icon: <Sun className="w-4 h-4 text-amber-500" />, slots: slotData.morning },
            { id: "afternoon", label: t("booking.afternoon"), icon: <Sunset className="w-4 h-4 text-orange-500" />, slots: slotData.afternoon },
            { id: "evening", label: "Evening & Night", icon: <Moon className="w-4 h-4 text-indigo-400" />, slots: slotData.eveningNight },
            { id: "lateNight", label: "Late Night / Early Morning", icon: <Moon className="w-4 h-4 text-blue-400" />, slots: slotData.lateNight },
          ]
            .filter((group) => group.slots.length > 0)
            .map((group) => (
              <div key={group.id} className="space-y-2.5 pt-1">
                <div className="flex items-center gap-2 text-xs font-bold text-foreground">
                  {group.icon}
                  <span>{group.label}</span>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {group.slots.map((slot) => {
                    const isSelected = selectedTime === slot;
                    return (
                      <button
                        key={slot}
                        type="button"
                        onClick={() => onTimeChange(slot)}
                        className={`py-2.5 px-3 rounded-xl border text-xs font-semibold flex items-center justify-start gap-2 transition-all cursor-pointer ${
                          isSelected
                            ? "border-primary bg-primary text-primary-foreground shadow-md ring-2 ring-primary/40 font-bold"
                            : "border-border bg-card text-foreground hover:border-primary/50 hover:bg-primary/5"
                        }`}
                      >
                        <span
                          className={`w-3.5 h-3.5 rounded-full border-2 flex items-center justify-center shrink-0 ${
                            isSelected ? "border-white bg-white" : "border-muted-foreground/60"
                          }`}
                        >
                          {isSelected && <span className="w-1.5 h-1.5 rounded-full bg-primary" />}
                        </span>
                        <span className="truncate">{slot}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
        </div>
      )}
    </div>
  );
}
