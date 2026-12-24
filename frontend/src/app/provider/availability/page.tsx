"use client";

import { useState, useEffect } from "react";
import { Clock, Calendar, CheckCircle2, ShieldAlert, Zap, Sparkles, ChevronDown, Loader2 } from "lucide-react";
import { useProviderStore } from "@/store/useProviderStore";

// Generate 30-minute interval dropdown time options for optimal UX
const TIME_OPTIONS: { label: string; value: string }[] = [];

for (let hour = 6; hour <= 23; hour++) {
  for (const min of [0, 30]) {
    const isPM = hour >= 12;
    const displayHour = hour > 12 ? hour - 12 : hour === 0 ? 12 : hour;
    const formattedHour = displayHour.toString().padStart(2, "0");
    const formattedMin = min.toString().padStart(2, "0");
    const period = isPM ? "PM" : "AM";
    const label = `${formattedHour}:${formattedMin} ${period}`;
    
    // Convert to 24h string value for state
    const value24 = `${hour.toString().padStart(2, "0")}:${formattedMin}`;
    TIME_OPTIONS.push({ label, value: value24 });
  }
}

// Convert 24h format string (e.g. "09:00") to formatted label or fallback
function formatTimeLabel(val: string): string {
  if (!val) return "Select Time";
  const matched = TIME_OPTIONS.find(t => t.value === val);
  if (matched) return matched.label;
  
  const [hStr, mStr] = val.split(":");
  const h = parseInt(hStr, 10);
  if (isNaN(h)) return val;
  const isPM = h >= 12;
  const displayHour = h > 12 ? h - 12 : h === 0 ? 12 : h;
  return `${displayHour.toString().padStart(2, "0")}:${mStr || "00"} ${isPM ? "PM" : "AM"}`;
}

export default function AvailabilityPage() {
  const {
    schedule,
    unavailableDates,
    specialHours,
    updateAvailabilitySchedule,
    isOnline,
    setAvailability,
    fetchProviderAvailability,
    saveProviderSchedule,
    profile
  } = useProviderStore();
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [scheduleError, setScheduleError] = useState<string | null>(null);
  const [scheduleWarnings, setScheduleWarnings] = useState<string[]>([]);
  const [localUnavailableDates, setLocalUnavailableDates] = useState<string[]>(unavailableDates || []);
  const [newUnavailableDate, setNewUnavailableDate] = useState("");
  const [localSpecialHours, setLocalSpecialHours] = useState<Record<string, { date: string; closed?: boolean; start?: string; end?: string }>>(specialHours || {});
  const [specialDateInput, setSpecialDateInput] = useState("");
  const [specialStartInput, setSpecialStartInput] = useState("09:00");
  const [specialEndInput, setSpecialEndInput] = useState("18:00");
  const [selectedPreset, setSelectedPreset] = useState("");
  const [togglingAvailability, setTogglingAvailability] = useState(false);
  const [availabilityMessage, setAvailabilityMessage] = useState<{ text: string; isError: boolean } | null>(null);

  useEffect(() => {
    setLocalUnavailableDates(unavailableDates || []);
  }, [unavailableDates]);

  useEffect(() => {
    setLocalSpecialHours(specialHours || {});
  }, [specialHours]);

  useEffect(() => {
    fetchProviderAvailability().catch((err) => {
      console.warn("Could not sync provider availability on load:", err);
    });
  }, [fetchProviderAvailability]);

  const handleToggleLiveAvailability = async () => {
    const targetState = !isOnline;

    setTogglingAvailability(true);
    setAvailabilityMessage(null);
    try {
      const ok = await setAvailability(targetState);
      if (ok) {
        setAvailabilityMessage({
          text: targetState
            ? "You are now ONLINE and available for new customer bookings in Belagavi."
            : "You are now OFFLINE. New customers cannot book your services right now.",
          isError: false
        });
      } else {
        setAvailabilityMessage({
          text: "Could not update availability on server. Please check your internet connection.",
          isError: true
        });
      }
    } catch (err: any) {
      setAvailabilityMessage({
        text: err?.message || "Error updating availability",
        isError: true
      });
    } finally {
      setTogglingAvailability(false);
      setTimeout(() => setAvailabilityMessage(null), 4500);
    }
  };

  const handleSave = async () => {
    setSavingSchedule(true);
    setSavedSuccess(false);
    setScheduleError(null);
    setScheduleWarnings([]);
    const res = await saveProviderSchedule({
      schedule,
      unavailableDates: localUnavailableDates,
      specialHours: localSpecialHours
    });
    setSavingSchedule(false);
    if (!res.success) {
      setScheduleError(res.error || "Could not save working schedule.");
      return;
    }
    if (res.warnings && res.warnings.length > 0) {
      setScheduleWarnings(res.warnings);
    }
    setSavedSuccess(true);
    setTimeout(() => setSavedSuccess(false), 3500);
  };

  const handleApplyPreset = (presetValue: string) => {
    setSelectedPreset(presetValue);
    if (!presetValue) return;

    let start = "09:00";
    let end = "19:00";
    let bStart = "13:00";
    let bEnd = "14:00";

    if (presetValue === "standard") {
      start = "09:00";
      end = "19:00";
      bStart = "13:00";
      bEnd = "14:00";
    } else if (presetValue === "morning") {
      start = "08:00";
      end = "16:00";
      bStart = "12:00";
      bEnd = "13:00";
    } else if (presetValue === "evening") {
      start = "12:00";
      end = "21:00";
      bStart = "16:00";
      bEnd = "17:00";
    } else if (presetValue === "fullday") {
      start = "08:00";
      end = "20:00";
      bStart = "13:00";
      bEnd = "14:00";
    }

    schedule.forEach(item => {
      if (item.isWorking) {
        updateAvailabilitySchedule(item.day, {
          startTime: start,
          endTime: end,
          breakStart: bStart,
          breakEnd: bEnd
        });
      }
    });
  };

  return (
    <div className="space-y-6 max-w-4xl mx-auto">
      
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-heading text-2xl sm:text-3xl font-extrabold tracking-tight text-foreground">
            Weekly Working Hours & Availability
          </h1>
          <p className="text-xs sm:text-sm text-muted-foreground mt-1">
            Configure available slot timings so customers can easily book when you are on duty.
          </p>
        </div>

        {savedSuccess && (
          <span className="text-xs font-bold text-emerald-600 bg-emerald-500/10 px-3 py-1.5 rounded-full border border-emerald-500/20 self-start sm:self-auto">
            ✓ Schedule Saved!
          </span>
        )}
      </div>

      {/* Live Availability Status Card (Server-backed) */}
      <div className={`rounded-2xl border p-5 transition-all shadow-sm ${
        isOnline
          ? "bg-emerald-500/10 border-emerald-500/30 dark:bg-emerald-950/20"
          : "bg-muted/40 border-border"
      }`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <span className={`w-4 h-4 rounded-full shrink-0 ${
              isOnline ? "bg-emerald-500 animate-pulse ring-4 ring-emerald-500/20" : "bg-zinc-400"
            }`} />
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold text-foreground">
                  Live Service Status: {isOnline ? "🟢 AVAILABLE (Online)" : "⚪ UNAVAILABLE (Offline)"}
                </h3>
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                {isOnline
                  ? "You are currently visible to customers in Belagavi searching for services. New booking requests can be sent to you."
                  : "You are currently hidden from search. Existing active bookings and ongoing jobs remain unaffected."}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={togglingAvailability}
            onClick={handleToggleLiveAvailability}
            className={`inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl font-extrabold text-xs shadow-md transition-all shrink-0 cursor-pointer ${
              isOnline
                ? "bg-emerald-600 hover:bg-emerald-700 text-white"
                : "bg-blue-600 hover:bg-blue-700 text-white"
            }`}
          >
            <span>{isOnline ? "Go Offline (⚪)" : "Go Online (🟢)"}</span>
            {togglingAvailability && <Loader2 className="h-3.5 w-3.5 animate-spin ml-1" />}
          </button>
        </div>

        {availabilityMessage && (
          <div className={`mt-3 p-3 rounded-xl text-xs font-semibold flex items-center gap-2 ${
            availabilityMessage.isError
              ? "bg-red-500/20 text-red-600 dark:text-red-300 border border-red-500/30"
              : "bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30"
          }`}>
            <span>{availabilityMessage.isError ? "⚠️" : "✅"}</span>
            <span>{availabilityMessage.text}</span>
          </div>
        )}
      </div>

      {/* Preset Dropdown Bar for Fast UX */}
      <div className="rounded-2xl border border-blue-500/20 bg-blue-500/5 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-blue-600 shrink-0" />
          <div>
            <h3 className="text-xs font-bold text-foreground">Quick Hours Preset</h3>
            <p className="text-[11px] text-muted-foreground">Select a schedule template to instantly apply across all active working days</p>
          </div>
        </div>

        <div className="relative shrink-0 sm:w-72">
          <select
            value={selectedPreset}
            onChange={(e) => handleApplyPreset(e.target.value)}
            className="w-full px-3 py-2 text-xs font-bold rounded-xl bg-card border border-border text-foreground appearance-none pr-8 focus:outline-none focus:ring-2 focus:ring-blue-600/30 cursor-pointer shadow-xs"
          >
            <option value="">-- Apply Quick Hours Preset --</option>
            <option value="standard">Standard Hours (09:00 AM to 07:00 PM)</option>
            <option value="morning">Morning Shift (08:00 AM to 04:00 PM)</option>
            <option value="evening">Evening Shift (12:00 PM to 09:00 PM)</option>
            <option value="fullday">Full Day Shift (08:00 AM to 08:00 PM)</option>
          </select>
          <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
        </div>
      </div>

      {/* Days Table Configurator with UX Dropdowns */}
      <div className="rounded-2xl border border-border bg-card p-6 shadow-sm space-y-4">
        <div className="space-y-3">
          {schedule.map((item) => (
            <div
              key={item.day}
              className="p-4 rounded-xl border border-border/80 bg-muted/20 flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition-colors hover:bg-muted/40"
            >
              {/* Day Checkbox */}
              <div className="flex items-center gap-3 w-36 shrink-0">
                <input
                  type="checkbox"
                  checked={item.isWorking}
                  onChange={(e) => updateAvailabilitySchedule(item.day, { isWorking: e.target.checked })}
                  className="w-4 h-4 rounded text-blue-600 border-border focus:ring-blue-600/30 cursor-pointer"
                />
                <span className={`text-xs font-bold ${item.isWorking ? "text-foreground" : "text-muted-foreground line-through"}`}>
                  {item.day}
                </span>
              </div>

              {item.isWorking ? (
                <div className="flex flex-wrap items-center gap-3 sm:gap-4 text-xs flex-1">
                  
                  {/* Working Hours Dropdowns */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-muted-foreground text-[10px] font-bold uppercase shrink-0">Working Hours:</span>
                    
                    {/* Start Time Dropdown */}
                    <div className="relative">
                      <select
                        value={item.startTime}
                        onChange={(e) => updateAvailabilitySchedule(item.day, { startTime: e.target.value })}
                        className="px-2.5 py-1.5 pr-7 rounded-xl bg-card border border-border text-xs font-bold text-foreground appearance-none focus:outline-none focus:ring-2 focus:ring-blue-600/30 cursor-pointer"
                      >
                        {TIME_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
                    </div>

                    <span className="text-muted-foreground text-xs font-medium">to</span>

                    {/* End Time Dropdown */}
                    <div className="relative">
                      <select
                        value={item.endTime}
                        onChange={(e) => updateAvailabilitySchedule(item.day, { endTime: e.target.value })}
                        className="px-2.5 py-1.5 pr-7 rounded-xl bg-card border border-border text-xs font-bold text-foreground appearance-none focus:outline-none focus:ring-2 focus:ring-blue-600/30 cursor-pointer"
                      >
                        {TIME_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
                    </div>
                  </div>

                  {/* Break Hours Dropdowns */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-muted-foreground text-[10px] font-bold uppercase shrink-0">Break:</span>
                    
                    {/* Break Start Dropdown */}
                    <div className="relative">
                      <select
                        value={item.breakStart}
                        onChange={(e) => updateAvailabilitySchedule(item.day, { breakStart: e.target.value })}
                        className="px-2.5 py-1.5 pr-7 rounded-xl bg-card border border-border text-xs text-muted-foreground appearance-none focus:outline-none focus:ring-2 focus:ring-blue-600/30 cursor-pointer"
                      >
                        {TIME_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
                    </div>

                    <span className="text-muted-foreground text-xs">-</span>

                    {/* Break End Dropdown */}
                    <div className="relative">
                      <select
                        value={item.breakEnd}
                        onChange={(e) => updateAvailabilitySchedule(item.day, { breakEnd: e.target.value })}
                        className="px-2.5 py-1.5 pr-7 rounded-xl bg-card border border-border text-xs text-muted-foreground appearance-none focus:outline-none focus:ring-2 focus:ring-blue-600/30 cursor-pointer"
                      >
                        {TIME_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground pointer-events-none" />
                    </div>
                  </div>

                </div>
              ) : (
                <span className="text-xs font-bold text-red-500 bg-red-500/10 px-3 py-1 rounded-full border border-red-500/20">
                  Day Off / Closed
                </span>
              )}
            </div>
          ))}
        </div>

        {/* Unavailable Dates & Special Hours */}
        <div className="pt-4 border-t border-border grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="p-4 rounded-xl bg-muted/20 border border-border space-y-3">
            <h4 className="text-xs font-bold text-foreground flex items-center gap-1.5">
              <Calendar className="h-3.5 w-3.5 text-amber-600" />
              <span>Temporary Unavailable Dates (Holidays)</span>
            </h4>
            <div className="flex gap-2">
              <input
                type="date"
                value={newUnavailableDate}
                onChange={(e) => setNewUnavailableDate(e.target.value)}
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-card border border-border text-xs text-foreground"
              />
              <button
                type="button"
                onClick={() => {
                  if (newUnavailableDate && !localUnavailableDates.includes(newUnavailableDate)) {
                    setLocalUnavailableDates([...localUnavailableDates, newUnavailableDate].sort());
                    setNewUnavailableDate("");
                  }
                }}
                className="px-3 py-1.5 rounded-lg bg-card border border-border hover:bg-muted text-xs font-bold text-foreground"
              >
                Add
              </button>
            </div>
            {localUnavailableDates.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {localUnavailableDates.map((d) => (
                  <span key={d} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-500/10 text-rose-600 dark:text-rose-400 text-[11px] font-semibold">
                    {d}
                    <button
                      type="button"
                      onClick={() => setLocalUnavailableDates(localUnavailableDates.filter((x) => x !== d))}
                      className="hover:text-rose-800 font-bold"
                      aria-label={`Remove ${d}`}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>

          <div className="p-4 rounded-xl bg-muted/20 border border-border space-y-3">
            <h4 className="text-xs font-bold text-foreground flex items-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-blue-600" />
              <span>Special Date Working Hours</span>
            </h4>
            <div className="flex flex-wrap gap-2 items-center">
              <input
                type="date"
                value={specialDateInput}
                onChange={(e) => setSpecialDateInput(e.target.value)}
                className="px-2 py-1.5 rounded-lg bg-card border border-border text-xs text-foreground"
              />
              <input
                type="time"
                value={specialStartInput}
                onChange={(e) => setSpecialStartInput(e.target.value)}
                className="px-2 py-1.5 rounded-lg bg-card border border-border text-xs text-foreground"
              />
              <span className="text-xs text-muted-foreground">-</span>
              <input
                type="time"
                value={specialEndInput}
                onChange={(e) => setSpecialEndInput(e.target.value)}
                className="px-2 py-1.5 rounded-lg bg-card border border-border text-xs text-foreground"
              />
              <button
                type="button"
                onClick={() => {
                  if (specialDateInput && specialStartInput && specialEndInput) {
                    setLocalSpecialHours({
                      ...localSpecialHours,
                      [specialDateInput]: {
                        date: specialDateInput,
                        closed: false,
                        start: specialStartInput,
                        end: specialEndInput
                      }
                    });
                    setSpecialDateInput("");
                  }
                }}
                className="px-3 py-1.5 rounded-lg bg-card border border-border hover:bg-muted text-xs font-bold text-foreground"
              >
                Set
              </button>
            </div>
            {Object.values(localSpecialHours).length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {Object.values(localSpecialHours).map((sh) => (
                  <span key={sh.date} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-blue-500/10 text-blue-600 dark:text-blue-400 text-[11px] font-semibold">
                    {sh.date}: {sh.start}-{sh.end}
                    <button
                      type="button"
                      onClick={() => {
                        const copy = { ...localSpecialHours };
                        delete copy[sh.date];
                        setLocalSpecialHours(copy);
                      }}
                      className="hover:text-blue-800 font-bold"
                      aria-label={`Remove ${sh.date}`}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        {scheduleError && (
          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs font-semibold text-rose-600 dark:text-rose-400">
            {scheduleError}
          </div>
        )}

        {scheduleWarnings.length > 0 && (
          <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-700 dark:text-amber-300 space-y-1">
            <p className="font-bold">Schedule saved. Note: existing active bookings are preserved and overlap with your updated hours:</p>
            <ul className="list-disc list-inside space-y-0.5">
              {scheduleWarnings.map((w, idx) => (
                <li key={idx}>{w}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="pt-4 border-t border-border flex justify-end">
          <button
            type="button"
            onClick={handleSave}
            disabled={savingSchedule}
            className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-md transition-all cursor-pointer disabled:opacity-60"
          >
            {savingSchedule && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>{savingSchedule ? "Saving..." : "Save Weekly Schedule"}</span>
          </button>
        </div>
      </div>

    </div>
  );
}
