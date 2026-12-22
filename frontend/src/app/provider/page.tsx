"use client";

import { getSocket } from "@/lib/socket";

import { motion } from "framer-motion";
import Link from "next/link";
import { 
  CalendarDays, 
  Clock, 
  CheckCircle2, 
  Star, 
  AlertCircle, 
  PlusCircle, 
  ArrowUpRight, 
  MessageSquare, 
  ChevronRight,
  Wrench,
  Inbox,
  PlayCircle,
  CheckCircle,
  MapPin,
  ArrowRight,
  PackageCheck,
  Droplets,
  Zap,
  Sparkles,
  CalendarX,
  ShieldAlert,
  ShieldCheck,
  Search,
  Loader2,
  X
} from "lucide-react";
import { useEffect, useState } from "react";
import { useProviderStore } from "@/store/useProviderStore";
import { useAuthStore } from "@/store/useAuthStore";
import { useTranslation } from "@/lib/i18n";
import { authFetch } from "@/lib/authFetch";
import { ProviderChecklistCard } from "@/components/provider/ProviderChecklistCard";
import { useOnboardingTour } from "@/components/onboarding/OnboardingContext";
import { PROVIDER_AREA_PROMPT_DISMISSED_KEY_PREFIX } from "@/lib/areas";

function getBookingTimestamp(booking: { date: string; time?: string }) {
  try {
    let dateStr = booking.date;
    if (dateStr === "Today") {
      const d = new Date();
      dateStr = d.toISOString().split("T")[0];
    } else if (dateStr === "Tomorrow") {
      const d = new Date();
      d.setDate(d.getDate() + 1);
      dateStr = d.toISOString().split("T")[0];
    } else if (dateStr === "Yesterday") {
      const d = new Date();
      d.setDate(d.getDate() - 1);
      dateStr = d.toISOString().split("T")[0];
    }

    if (!dateStr.includes("-")) {
      const parsed = Date.parse(booking.date + " " + (booking.time || ""));
      if (!isNaN(parsed)) return parsed;
      return 0;
    }

    const timeStr = booking.time || "12:00 AM";
    const match = timeStr.match(/(\d+):(\d+)\s*(AM|PM)/i);
    let hours = 0;
    let minutes = 0;
    if (match) {
      hours = parseInt(match[1], 10);
      minutes = parseInt(match[2], 10);
      const ampm = match[3].toUpperCase();
      if (ampm === "PM" && hours < 12) hours += 12;
      if (ampm === "AM" && hours === 12) hours = 0;
    } else {
      const parts = timeStr.split(":");
      if (parts.length >= 2) {
        hours = parseInt(parts[0], 10);
        minutes = parseInt(parts[1], 10);
      }
    }

    const [year, month, day] = dateStr.split("-").map((x) => parseInt(x, 10));
    return new Date(year, month - 1, day, hours, minutes).getTime();
  } catch (e) {
    return 0;
  }
}

function getGreetingKey(date = new Date()): string {
  const hour = date.getHours();

  if (hour >= 5 && hour < 12) {
    return "serviceProvider.goodMorning";
  }

  if (hour >= 12 && hour < 17) {
    return "serviceProvider.goodAfternoon";
  }

  if (hour >= 17 && hour < 22) {
    return "serviceProvider.goodEvening";
  }

  return "serviceProvider.goodNight";
}

export default function ProviderDashboardPage() {
  const { currentUser } = useAuthStore();
  const { replayTour } = useOnboardingTour();
  const {
    profile,
    bookings,
    services,
    isOnline,
    setAvailability,
    fetchProviderAvailability,
    updateBookingStatus,
    syncWithAuthUser,
    fetchProviderBookings,
    fetchProviderServices
  } = useProviderStore();
  const { t } = useTranslation();
  const [showAllServices, setShowAllServices] = useState(false);
  const [updatingBookingId, setUpdatingBookingId] = useState<string | null>(null);
  const [showAreaPrompt, setShowAreaPrompt] = useState(false);
  const [areaCoverageSummary, setAreaCoverageSummary] = useState<string | null>(null);

  useEffect(() => {
    const pid = currentUser?.id;
    if (!pid) return;
    authFetch("/api/provider/areas")
      .then(async (res) => {
        if (!res.ok) return;
        const data = await res.json();
        if (data.servesAllAreas) {
          setAreaCoverageSummary("All Belagavi");
        } else if (Array.isArray(data.areaSlugs) && data.areaSlugs.length > 0) {
          setAreaCoverageSummary(`${data.areaSlugs.length} area${data.areaSlugs.length === 1 ? "" : "s"}`);
        } else {
          setAreaCoverageSummary("No areas set");
        }
      })
      .catch(() => {});
  }, [currentUser?.id]);

  useEffect(() => {
    const pid = currentUser?.id;
    if (!pid || typeof window === "undefined") return;
    try {
      const dismissed = window.localStorage.getItem(`${PROVIDER_AREA_PROMPT_DISMISSED_KEY_PREFIX}${pid}`);
      if (!dismissed) setShowAreaPrompt(true);
    } catch {}
  }, [currentUser?.id]);

  const dismissAreaPrompt = () => {
    setShowAreaPrompt(false);
    const pid = currentUser?.id;
    if (!pid || typeof window === "undefined") return;
    try {
      window.localStorage.setItem(`${PROVIDER_AREA_PROMPT_DISMISSED_KEY_PREFIX}${pid}`, "1");
    } catch {}
  };
  const [actionError, setActionError] = useState<string | null>(null);
  const [togglingAvailability, setTogglingAvailability] = useState(false);
  const [availabilityMessage, setAvailabilityMessage] = useState<{ text: string; isError: boolean } | null>(null);
  const [greetingKey, setGreetingKey] = useState<string>("serviceProvider.goodMorning");

  useEffect(() => {
    const updateGreeting = () => {
      setGreetingKey(getGreetingKey());
    };

    updateGreeting();

    const interval = window.setInterval(updateGreeting, 60_000);

    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    if (currentUser) {
      syncWithAuthUser({
        name: currentUser.name,
        email: currentUser.email,
        phone: currentUser.phone,
        avatar: currentUser.avatar
      });
    }
    fetchProviderAvailability();
    fetchProviderBookings();
    fetchProviderServices();

    // Realtime sync via BroadcastChannel & Socket.IO (aggressive 4s polling removed)
    let intervalId: any = null;
    const socket = getSocket();
    if (!socket?.connected) {
      intervalId = setInterval(() => {
        if (!getSocket()?.connected) fetchProviderBookings();
      }, 60000);
    }

    let syncChannel: BroadcastChannel | null = null;
    try {
      syncChannel = new BroadcastChannel("cityconnect-bookings-sync");
      syncChannel.onmessage = (event) => {
        if (event.data?.type === "REFRESH_BOOKINGS") {
          fetchProviderBookings();
        }
      };
    } catch (e) {}

    return () => {
      clearInterval(intervalId);
      if (syncChannel) {
        try { syncChannel.close(); } catch (e) {}
      }
    };
  }, [currentUser, syncWithAuthUser, fetchProviderAvailability, fetchProviderBookings, fetchProviderServices]);

  const handleToggleAvailability = async () => {
    if (!currentUser) {
      setAvailabilityMessage({
        text: "Please sign in as a service provider to update your online availability.",
        isError: true
      });
      setTimeout(() => setAvailabilityMessage(null), 4500);
      return;
    }
    if (currentUser.role !== "provider" && (currentUser as any).role !== "admin") {
      setAvailabilityMessage({
        text: "Access restricted: Only service providers can manage availability status.",
        isError: true
      });
      setTimeout(() => setAvailabilityMessage(null), 4500);
      return;
    }

    const targetState = !isOnline;

    setTogglingAvailability(true);
    setAvailabilityMessage(null);
    try {
      const ok = await setAvailability(targetState);
      if (ok) {
        setAvailabilityMessage({
          text: targetState ? "You are now ONLINE and available for new bookings!" : "You are now OFFLINE. New customers cannot book your services.",
          isError: false
        });
      } else {
        setAvailabilityMessage({
          text: "Unable to update availability on server. Please verify your provider account or try logging in again.",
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

  const handleStatusChange = async (bookingId: string, newStatus: any) => {
    setUpdatingBookingId(bookingId);
    setActionError(null);
    try {
      await updateBookingStatus(bookingId, newStatus);
    } catch (err: any) {
      console.error("Failed to update booking status:", err);
      setActionError(err.message || "Failed to update booking status");
    } finally {
      setUpdatingBookingId(null);
    }
  };

  const totalBookings = bookings.length;
  const pendingRequests = bookings.filter((b) => b.status === "Requested").length;
  const acceptedJobs = bookings.filter((b) => b.status === "Accepted" || b.status === "Started").length;
  const completedServices = bookings.filter((b) => b.status === "Completed" || b.status === "ReviewSubmitted").length;
  const todayJobs = bookings.filter((b) => b.date === "Today");

  const displayedServices = showAllServices ? services : services.slice(0, 2);

  return (
    <div className="space-y-6">
      {showAreaPrompt && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-blue-500/30 bg-blue-500/10 px-4 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <MapPin className="h-4 w-4 text-blue-600 flex-shrink-0" />
            <span className="font-semibold text-foreground">
              {t("areaDiscovery.chooseYourAreas") !== "areaDiscovery.chooseYourAreas"
                ? t("areaDiscovery.chooseYourAreas")
                : "Choose your areas"}
            </span>
            <Link
              href="/provider/profile#service-areas"
              onClick={dismissAreaPrompt}
              className="font-bold text-blue-600 dark:text-blue-400 hover:underline min-h-[44px] inline-flex items-center"
            >
              {t("areaDiscovery.whereDoYouWork") !== "areaDiscovery.whereDoYouWork"
                ? t("areaDiscovery.whereDoYouWork")
                : "Where do you work?"}
            </Link>
          </div>
          <button
            type="button"
            onClick={dismissAreaPrompt}
            aria-label="Dismiss"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center text-muted-foreground hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      
      {/* ── 1. Good Morning Welcome Banner ────────────────── */}
      <motion.div
        initial={{ opacity: 0, y: 15 }}
        animate={{ opacity: 1, y: 0 }}
        className="rounded-3xl bg-gradient-to-r from-blue-700 via-blue-800 to-indigo-900 text-white p-6 sm:p-8 shadow-xl relative overflow-hidden"
      >
        <div className="absolute right-0 top-0 bottom-0 w-1/3 opacity-10 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-white via-transparent to-transparent pointer-events-none" />

        <div className="relative z-10 space-y-4">
          <div data-tour="provider-kyc" className="flex items-center gap-2">
            {profile.verificationStatus === "verified" ? (
              <span className="text-[11px] font-bold uppercase tracking-widest text-emerald-200 bg-emerald-500/20 px-3 py-1 rounded-full border border-emerald-400/30 flex items-center gap-1.5">
                <CheckCircle className="w-3 h-3 text-emerald-400" />
                {t("serviceProvider.verifiedExpert")}
              </span>
            ) : (!profile.kycDocumentPhoto && (profile.kycDocumentType || profile.kycDocumentNumber || profile.verificationStatus === "pending" || profile.kycStatus === "please re-upload your KYC document")) ? (
              <Link
                href="/provider/profile"
                className="text-[11px] font-bold uppercase tracking-widest text-amber-200 bg-amber-500/30 px-3 py-1 rounded-full border border-amber-400/40 flex items-center gap-1.5 animate-pulse"
                title="please re-upload your KYC document"
              >
                <AlertCircle className="w-3 h-3 text-amber-300" />
                please re-upload your KYC document
              </Link>
            ) : profile.verificationStatus === "pending" || profile.kycStatus === "Pending" ? (
              <span className="text-[11px] font-bold uppercase tracking-widest text-amber-200 bg-amber-500/20 px-3 py-1 rounded-full border border-amber-400/30 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse" />
                Verification Pending
              </span>
            ) : (
              <Link
                href="/provider/profile"
                className="text-[11px] font-bold uppercase tracking-widest text-zinc-200 bg-white/10 hover:bg-white/20 px-3 py-1 rounded-full border border-white/20 flex items-center gap-1.5 transition-colors"
                title="Complete KYC profile to get verified"
              >
                <span className="w-2 h-2 rounded-full bg-zinc-400" />
                Unverified
              </Link>
            )}
            <span className="text-xs text-blue-100 font-medium">| {t("serviceProvider.belagaviZone")}</span>
            {areaCoverageSummary && (
              <Link
                href="/provider/profile#service-areas"
                className="text-[11px] font-semibold text-blue-100 bg-white/10 hover:bg-white/20 px-2.5 py-0.5 rounded-full border border-white/15 inline-flex items-center gap-1 transition-colors"
              >
                <MapPin className="w-3 h-3 text-blue-200" />
                <span>{areaCoverageSummary}</span>
              </Link>
            )}
          </div>

          <div>
            <h1 className="font-heading text-2xl sm:text-4xl font-extrabold tracking-tight">
              {t(greetingKey)}, {profile.name.split(" ")[0]} 👋
            </h1>
            <p className="mt-1.5 text-xs sm:text-sm text-blue-100 max-w-xl leading-relaxed">
              {t("serviceProvider.activeServicesCount").replace("{count}", services.length.toString())} {t("serviceProvider.pendingRequestsCount").replace("{count}", pendingRequests.toString())}.
            </p>
          </div>

          {/* Banner Action Buttons Below Text */}
          <div className="flex flex-wrap items-center gap-3 pt-1">
            {/* Availability Toggle Button */}
            <button
              type="button"
              disabled={togglingAvailability}
              data-tour="provider-availability" onClick={handleToggleAvailability}
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl font-extrabold text-xs shadow-md transition-all cursor-pointer ${
                isOnline
                  ? "bg-emerald-500 text-white hover:bg-emerald-600 border border-emerald-400/30"
                  : "bg-white/20 text-white hover:bg-white/30 border border-white/30 backdrop-blur-sm"
              }`}
            >
              <span className={`w-2.5 h-2.5 rounded-full ${isOnline ? "bg-white animate-pulse" : "bg-zinc-400"}`} />
              <span>{isOnline ? "🟢 Available for Jobs (ON)" : "⚪ Unavailable (OFF)"}</span>
              {togglingAvailability && <Loader2 className="h-3.5 w-3.5 animate-spin ml-1" />}
            </button>

            <Link
              href="/provider/services/new"
              data-tour="add-service"
              className="inline-flex items-center gap-2 bg-white text-blue-900 hover:bg-blue-50 px-4 py-2.5 rounded-xl font-bold text-xs shadow-md transition-all hover:scale-105"
            >
              <PlusCircle className="h-4 w-4 text-blue-700" />
              <span>{t("serviceProvider.addNewService")}</span>
            </Link>

            <Link
              href="/provider/bookings"
              data-tour="provider-bookings"
              className="inline-flex items-center gap-2 bg-blue-600/30 hover:bg-blue-600/50 text-white px-4 py-2.5 rounded-xl font-semibold text-xs border border-white/20 backdrop-blur-sm transition-all"
            >
              <span>{t("serviceProvider.viewBookings")}</span>
              <ArrowUpRight className="h-4 w-4" />
            </Link>

            <Link
              href="/services"
              data-tour="provider-book-service"
              className="inline-flex items-center gap-2 bg-emerald-500/20 hover:bg-emerald-500/30 text-white px-4 py-2.5 rounded-xl font-semibold text-xs border border-emerald-400/30 backdrop-blur-sm transition-all"
            >
              <Search className="h-4 w-4 text-emerald-200" />
              <span>Book a Service</span>
            </Link>

            <button
              onClick={() => replayTour("provider")}
              className="inline-flex items-center gap-2 bg-white/10 hover:bg-white/20 text-white px-4 py-2.5 rounded-xl font-semibold text-xs border border-white/20 backdrop-blur-sm transition-all cursor-pointer"
            >
              <Sparkles className="h-4 w-4 text-amber-300" />
              <span>Guide Tour</span>
            </button>
          </div>

          {availabilityMessage && (
            <div
              className={`p-3 rounded-xl text-xs font-semibold flex items-center gap-2 ${
                availabilityMessage.isError
                  ? "bg-red-500/20 text-red-200 border border-red-500/30"
                  : "bg-emerald-500/20 text-emerald-100 border border-emerald-500/30"
              }`}
            >
              <span>{availabilityMessage.isError ? "⚠️" : "✅"}</span>
              <span>{availabilityMessage.text}</span>
            </div>
          )}
        </div>
      </motion.div>

      {/* ── 1.5. Verification Visibility Notice (when not yet verified) ── */}
      {profile.verificationStatus !== "verified" && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <ShieldAlert className="h-5 w-5 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-bold text-foreground">
                {profile.verificationStatus === "pending" || profile.kycStatus === "Pending"
                  ? "Verification Pending Admin Approval"
                  : "Complete Verification to Appear in Customer Search"}
              </h3>
              <p className="text-xs text-muted-foreground mt-0.5 leading-relaxed">
                {profile.verificationStatus === "pending" || profile.kycStatus === "Pending"
                  ? "Your documents are under review. Once approved by an admin, customers in your selected areas can discover and book your services."
                  : "Customers can only book verified providers. Submit your eKYC verification so your services go live across your selected Belagavi areas."}
              </p>
            </div>
          </div>
          <Link
            href="/provider/ekyc"
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white px-4 py-2.5 text-xs font-bold shadow-sm transition-colors whitespace-nowrap flex-shrink-0 min-h-[44px]"
          >
            <ShieldCheck className="h-4 w-4" />
            <span>{profile.verificationStatus === "pending" || profile.kycStatus === "Pending" ? "Check eKYC Status" : "Verify Now"}</span>
          </Link>
        </div>
      )}

      {/* ── 1.5. Getting Started Checklist ────────────────── */}
      <ProviderChecklistCard />

      {/* ── 2. Recent Bookings ────── */}
      <motion.div 
        initial={{ opacity: 0, y: 15 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.1 }}
        className="rounded-2xl border border-border bg-card p-6 shadow-sm space-y-4"
      >
        <div className="flex items-center justify-between">
          <div>
            <h3 className="font-heading text-base font-bold text-foreground flex items-center gap-2">
              <CalendarDays className="h-4 w-4 text-blue-600" />
              <span>{t("serviceProvider.recentBookings")}</span>
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">{t("serviceProvider.recentBookingsDesc")}</p>
          </div>
          <Link 
            href="/provider/bookings" 
            className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-600 hover:text-blue-700 bg-blue-500/10 hover:bg-blue-500/20 px-3.5 py-1.5 rounded-xl border border-blue-500/20 transition-all cursor-pointer"
          >
            <span>{t("serviceProvider.viewAllBookings").replace("{count}", bookings.length.toString())}</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        {actionError && (
          <div className="p-3 mb-4 rounded-xl bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 text-xs font-semibold flex items-center justify-between">
            <span>{actionError}</span>
            <button onClick={() => setActionError(null)} className="font-bold underline hover:no-underline">Dismiss</button>
          </div>
        )}

        {bookings.filter((b) => b.status !== "Completed" && b.status !== "ReviewSubmitted" && (b.status as any) !== "Rejected").length > 0 ? (
          <div className="space-y-3">
            {[...bookings]
              .filter((b) => b.status !== "Completed" && b.status !== "ReviewSubmitted" && (b.status as any) !== "Rejected")
              .sort((a, b) => {
                const timeA = a.createdAt ? new Date(a.createdAt).getTime() : 0;
                const timeB = b.createdAt ? new Date(b.createdAt).getTime() : 0;
                if (timeA !== timeB) return timeB - timeA;
                return b.id.localeCompare(a.id);
              })
              .slice(0, 4)
              .map((booking) => (
              <div
                key={booking.id}
                className="rounded-xl border border-border/80 p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 bg-card hover:bg-muted/30 transition-all shadow-xs"
              >
                <Link href={`/provider/bookings/${booking.id}`} className="flex items-start gap-3.5 flex-1 min-w-0 group cursor-pointer">
                  <div className="w-11 h-11 rounded-full bg-gradient-to-br from-blue-600 to-indigo-600 text-white font-bold text-base flex items-center justify-center border border-border shrink-0 shadow-xs">
                    {booking.customerName ? booking.customerName.trim().charAt(0).toUpperCase() : "C"}
                  </div>
                  <div className="space-y-1 min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-foreground text-xs group-hover:text-blue-600 transition-colors">{booking.customerName}</span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold tracking-wide ${
                        booking.status === "Requested" ? "bg-amber-500/10 text-amber-600 border border-amber-500/20" :
                        booking.status === "Accepted" ? "bg-sky-500/10 text-sky-600 border border-sky-500/20" :
                        booking.status === "OnTheWay" ? "bg-indigo-500/10 text-indigo-600 border border-indigo-500/20" :
                        booking.status === "Started" ? "bg-blue-500/10 text-blue-600 border border-blue-500/20" :
                        booking.status === "Completed" || booking.status === "ReviewSubmitted" ? "bg-emerald-500/10 text-emerald-600 border border-emerald-500/20" :
                        (booking.status as any) === "Rejected" || (booking.status as any) === "Cancelled" ? "bg-rose-500/10 text-rose-600 border border-rose-500/20" :
                        "bg-muted text-muted-foreground border border-border"
                      }`}>
                        {t(`account.statuses.${booking.status}`) || booking.status}
                      </span>
                      <span className="text-[10px] font-mono text-muted-foreground">#{booking.id}</span>
                    </div>

                    <h4 className="text-xs font-bold text-blue-600 dark:text-blue-400 group-hover:underline">{booking.serviceName}</h4>
                    <p className="text-[11px] text-muted-foreground flex items-center gap-1 truncate">
                      <MapPin className="h-3 w-3 shrink-0 text-muted-foreground/70" />
                      <span className="truncate">{booking.address}</span>
                    </p>
                    <div className="flex items-center gap-3 text-[11px] text-muted-foreground pt-0.5">
                      <span className="flex items-center gap-1">
                        <Clock className="h-3 w-3 text-blue-600" />
                        {booking.date} {t("common.at") || "at"} {booking.time}
                      </span>
                    </div>
                  </div>
                </Link>

                {/* Action Buttons */}
                <div className="flex items-center gap-3 self-end md:self-center shrink-0">
                  {booking.status === "Requested" && (
                    <div className="flex gap-2">
                      <button
                        disabled={updatingBookingId === booking.id}
                        onClick={() => handleStatusChange(booking.id, "Accepted")}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-sm transition-all cursor-pointer disabled:opacity-50"
                      >
                        {updatingBookingId === booking.id ? (
                          <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                        ) : (
                          <CheckCircle className="h-3.5 w-3.5" />
                        )}
                        <span>{t("serviceProvider.accept")}</span>
                      </button>
                      <button
                        disabled={updatingBookingId === booking.id}
                        onClick={() => handleStatusChange(booking.id, "Rejected")}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold shadow-sm transition-all cursor-pointer disabled:opacity-50"
                      >
                        <CalendarX className="h-3.5 w-3.5" />
                        <span>{t("serviceProvider.reject")}</span>
                      </button>
                    </div>
                  )}

                  {booking.status === "Accepted" && (
                    <button
                      disabled={updatingBookingId === booking.id}
                      onClick={() => handleStatusChange(booking.id, "Started")}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-bold shadow-sm transition-all cursor-pointer disabled:opacity-50"
                    >
                      {updatingBookingId === booking.id ? (
                        <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      ) : (
                        <PlayCircle className="h-3.5 w-3.5" />
                      )}
                      <span>{t("serviceProvider.startJob")}</span>
                    </button>
                  )}

                  {booking.status === "Started" && (
                    <button
                      disabled={updatingBookingId === booking.id}
                      onClick={() => handleStatusChange(booking.id, "Completed")}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm transition-all cursor-pointer disabled:opacity-50"
                    >
                      {updatingBookingId === booking.id ? (
                        <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                      ) : (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      )}
                      <span>{t("serviceProvider.completeService")}</span>
                    </button>
                  )}

                  {(booking.status === "Completed" || booking.status === "ReviewSubmitted") && (
                    <span className="inline-flex items-center gap-1 px-3 py-1 rounded-xl bg-emerald-500/10 text-emerald-600 font-bold text-xs border border-emerald-500/20">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {t("serviceProvider.completed")}
                    </span>
                  )}

                  <Link
                    href={`/provider/bookings/${booking.id}`}
                    className="inline-flex items-center gap-1 px-3.5 py-1.5 rounded-xl border border-border bg-card hover:bg-muted text-foreground text-xs font-bold transition-all cursor-pointer"
                  >
                    <span>{t("serviceProvider.details") || "Details"}</span>
                    <ChevronRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </div>
            ))}
          </div>
        ) : (
          /* Dashed Border Container */
          <div className="py-10 px-6 text-center rounded-2xl border-2 border-dashed border-border/80 bg-muted/10">
            <div className="w-14 h-14 rounded-2xl bg-blue-500/10 text-blue-600 flex items-center justify-center mx-auto mb-3 shadow-xs">
              <Inbox className="h-7 w-7 text-blue-600" />
            </div>
            <h4 className="text-sm font-bold text-foreground mb-1">{t("serviceProvider.noRecentBookings")}</h4>
            <p className="text-xs text-muted-foreground max-w-md mx-auto mb-4 leading-relaxed">
              {t("serviceProvider.noRecentBookingsDesc")}
            </p>
            <Link
              href="/provider/services/new"
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold shadow-md transition-all hover:scale-105"
            >
              <PlusCircle className="h-4 w-4" />
              <span>{t("serviceProvider.createNewService")}</span>
            </Link>
          </div>
        )}
      </motion.div>

      {/* ── 3. Services & Today's Schedule Overview Grid ─────────────────────── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        
        {/* Active Published Services */}
        <div data-tour="provider-services" className="lg:col-span-2 rounded-2xl border border-border bg-card p-6 shadow-sm flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-5">
              <div>
                <h3 className="font-heading text-base font-bold text-foreground">{t("serviceProvider.yourPublishedServices")}</h3>
                <p className="text-xs text-muted-foreground">{t("serviceProvider.publishedServicesDesc")}</p>
              </div>
              <Link
                href="/provider/services/new"
                className="text-xs font-bold text-blue-600 bg-blue-500/10 hover:bg-blue-500/20 px-3.5 py-1.5 rounded-xl border border-blue-500/20 transition-colors"
              >
                {t("serviceProvider.createService")}
              </Link>
            </div>

            {services.length > 0 ? (
              <div className="space-y-3">
                {displayedServices.map((srv) => (
                  <div key={srv.id} className="flex items-center justify-between p-4 rounded-2xl border border-border/80 bg-muted/20 hover:bg-muted/40 transition-colors">
                    <div className="flex items-center gap-3.5">
                      <div className="w-10 h-10 rounded-xl bg-blue-500/10 text-blue-600 flex items-center justify-center shrink-0">
                        {srv.category.toLowerCase().includes("cleaning") ? (
                          <Wrench className="h-5 w-5" />
                        ) : srv.category.toLowerCase().includes("plumbing") ? (
                          <Droplets className="h-5 w-5" />
                        ) : (
                          <Zap className="h-5 w-5" />
                        )}
                      </div>
                      <div>
                        <h4 className="text-xs sm:text-sm font-bold text-foreground">{srv.name}</h4>
                        <p className="text-[11px] text-muted-foreground">
                          {srv.category} • Mutual Pricing • {srv.rating > 0 ? `${srv.rating} ★` : "No ratings"} ({srv.bookingsCount} bookings)
                        </p>
                      </div>
                    </div>
                    <span className="text-[10px] font-bold text-emerald-600 bg-emerald-500/10 px-2.5 py-1 rounded-full border border-emerald-500/20 uppercase tracking-wide">
                      {t("serviceProvider.active")}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="py-8 text-center rounded-xl border border-dashed border-border bg-muted/10">
                <Wrench className="h-8 w-8 text-muted-foreground/40 mx-auto mb-2" />
                <h4 className="text-xs font-bold text-foreground mb-1">{t("serviceProvider.noServicesAdded")}</h4>
                <p className="text-[11px] text-muted-foreground mb-3 max-w-sm mx-auto">{t("serviceProvider.noServicesAddedDesc")}</p>
                <Link
                  href="/provider/services/new"
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs shadow-sm transition-all"
                >
                  <PlusCircle className="h-3.5 w-3.5" />
                  {t("serviceProvider.addFirstService")}
                </Link>
              </div>
            )}
          </div>

          {services.length > 2 && (
            <button
              onClick={() => setShowAllServices(!showAllServices)}
              className="mt-4 text-xs font-bold text-muted-foreground hover:text-foreground text-center w-full py-1.5 transition-colors"
            >
              {showAllServices 
                ? t("serviceProvider.showLessServices") 
                : t("serviceProvider.showMoreServices").replace("{count}", (services.length - 2).toString())}
            </button>
          )}
        </div>

        {/* Today's Schedule Widget */}
        <div className="rounded-2xl border border-border bg-card p-6 shadow-sm flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-4 pb-3 border-b border-border">
              <h3 className="font-heading text-base font-bold text-foreground">{t("serviceProvider.todaysSchedule")}</h3>
              <span className="text-xs font-bold text-blue-600 bg-blue-500/10 px-2.5 py-0.5 rounded-full border border-blue-500/20">
                {todayJobs.length} {t("serviceProvider.jobs")}
              </span>
            </div>

            {todayJobs.length > 0 ? (
              <div className="space-y-3">
                {todayJobs.map((b) => (
                  <div key={b.id} className="p-3 rounded-xl border border-border/80 bg-muted/30 space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-blue-600 flex items-center gap-1">
                        <Clock className="h-3 w-3" />
                        {b.time}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-blue-500/10 text-blue-600">
                        {b.status}
                      </span>
                    </div>
                    <h4 className="text-xs font-bold text-foreground truncate">{b.serviceName}</h4>
                    <p className="text-[11px] text-muted-foreground truncate">{b.customerName} • {b.address}</p>
                  </div>
                ))}
              </div>
            ) : (
              /* Empty Schedule */
              <div className="py-6 text-center space-y-2">
                <div className="w-14 h-14 rounded-full bg-blue-500/10 text-blue-600 flex items-center justify-center mx-auto mb-2 relative">
                  <CalendarX className="h-7 w-7 text-blue-600" />
                  <CheckCircle2 className="h-4 w-4 text-blue-600 absolute bottom-0 right-0 bg-card rounded-full" />
                </div>
                <h4 className="text-xs font-bold text-foreground">{t("serviceProvider.clearRunway")}</h4>
                <p className="text-[11px] text-muted-foreground leading-relaxed max-w-xs mx-auto">
                  {t("serviceProvider.clearRunwayDesc")}
                </p>
              </div>
            )}
          </div>

          {/* Bottom 2 Stat Boxes */}
          <div className="grid grid-cols-2 gap-3 pt-4">
            <div className="p-3.5 rounded-2xl bg-blue-500/10 border border-blue-500/20 text-center">
              <div className="font-heading text-lg font-extrabold text-blue-600">14</div>
              <span className="text-[9px] font-extrabold text-blue-600/80 tracking-wider uppercase">{t("serviceProvider.profileViews")}</span>
              <div className="font-heading text-lg font-extrabold text-blue-600">{completedServices}</div>
              <span className="text-[9px] font-extrabold text-blue-600/80 tracking-wider uppercase">{t("serviceProvider.completedServices") || "Completed Services"}</span>
            </div>

            <div className="p-3.5 rounded-2xl bg-blue-500/10 border border-blue-500/20 text-center">
              <div className="font-heading text-lg font-extrabold text-blue-600">98%</div>
              <span className="text-[9px] font-extrabold text-blue-600/80 tracking-wider uppercase">{t("serviceProvider.responseRate")}</span>
              <div className="font-heading text-lg font-extrabold text-blue-600">{acceptedJobs}</div>
              <span className="text-[9px] font-extrabold text-blue-600/80 tracking-wider uppercase">{t("serviceProvider.acceptedJobs") || "Active Jobs"}</span>
            </div>
          </div>
        </div>

      </div>



    </div>
  );
}
