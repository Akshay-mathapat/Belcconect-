"use client";

import Footer from "@/components/sections/Footer";
import { motion, AnimatePresence } from "framer-motion";
import { CheckCircle2, ArrowRight, MapPin, Plus, Navigation, AlertCircle, Sparkles, Phone } from "lucide-react";
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import { useState, useEffect, Suspense } from "react";
import { useAuthStore, getStoredAuthToken, getStoredUserId } from "@/store/useAuthStore";

import TimeSlotPicker from "@/components/booking/TimeSlotPicker";
import LocationPicker, { ConfirmedLocationData } from "@/components/location/LocationPicker";
import {
  ensureLocationBeforeAction,
  openLocationSettings,
  requestCurrentBrowserLocation,
  type LocationGateResult
} from "@/lib/locationGate";
import { useTranslation } from "@/lib/i18n";
import {
  fetchActiveAreas,
  findAreaBySlug,
  getLocalizedAreaName,
  matchAddressToAreaSlug,
  type ServiceArea
} from "@/lib/areas";

function BookingFlow() {
  const router = useRouter();
  const { currentUser, addAddress, updateProfile } = useAuthStore();
  const { t, locale } = useTranslation();
  const searchParams = useSearchParams();
  const service = searchParams.get("service") || "Service";
  const proId = searchParams.get("pro");
  const isSelfBooking = Boolean(proId && currentUser?.id && proId === currentUser.id);

  const [showPhonePromptModal, setShowPhonePromptModal] = useState(false);
  const [promptPhone, setPromptPhone] = useState("");
  const [phonePromptError, setPhonePromptError] = useState("");

  const savedAddresses = currentUser?.addresses || [];

  const [step, setStep] = useState(1);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [providerUnavailable, setProviderUnavailable] = useState(false);
  const [areas, setAreas] = useState<ServiceArea[]>([]);
  const [providerAreaInfo, setProviderAreaInfo] = useState<{ servesAllAreas: boolean; areaSlugs: string[] } | null>(null);
  const [areaWarningDismissed, setAreaWarningDismissed] = useState(false);

  useEffect(() => {
    fetchActiveAreas().then((loaded) => {
      if (loaded.length > 0) setAreas(loaded);
    });
  }, []);

  useEffect(() => {
    if (!proId) return;
    fetch(`/api/providers/${proId}`)
      .then((res) => res.json())
      .then((data) => {
        if (data?.provider) {
          if (data.provider.isAvailable === false) {
            setProviderUnavailable(true);
          }
          setProviderAreaInfo({
            servesAllAreas: Boolean(data.provider.servesAllAreas ?? true),
            areaSlugs: Array.isArray(data.provider.areaSlugs) ? data.provider.areaSlugs : []
          });
        }
      })
      .catch(() => {});
  }, [proId]);

  // Auto-redirect to Customer Dashboard (/account) upon booking confirmation
  useEffect(() => {
    if (step === 6) {
      const timer = setTimeout(() => {
        router.push("/account");
      }, 1500);
      return () => clearTimeout(timer);
    }
  }, [step, router]);
  const [selectedAddressId, setSelectedAddressId] = useState<string>(() => {
    return savedAddresses.length > 0 ? savedAddresses[0].id : "new";
  });
  
  const [showLocationPickerModal, setShowLocationPickerModal] = useState(false);
  const [newLocationData, setNewLocationData] = useState<ConfirmedLocationData | null>(null);
  const [legacyAddressText, setLegacyAddressText] = useState("");
  const [workDescription, setWorkDescription] = useState("");
  
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [payment, setPayment] = useState("cash");
  const [locationGateError, setLocationGateError] = useState<LocationGateResult | null>(null);
  const [checkingLocation, setCheckingLocation] = useState(false);
  const [gpsStatusMsg, setGpsStatusMsg] = useState<string | null>(null);
  const [isUsingCurrentGps, setIsUsingCurrentGps] = useState(false);

  const handleUseCurrentLocation = async () => {
    setIsUsingCurrentGps(true);
    setGpsStatusMsg(null);
    try {
      const res = await requestCurrentBrowserLocation();
      if (!res.ok || typeof res.latitude !== "number" || typeof res.longitude !== "number") {
        setGpsStatusMsg(res.message || "Unable to fetch current location. Please enter your address manually.");
        return;
      }

      let formattedText = `Current Location (${res.latitude.toFixed(5)}, ${res.longitude.toFixed(5)})`;
      let locality: string | undefined;
      let city = "Belagavi";
      let state = "Karnataka";
      let pincode: string | undefined;
      let placeId: string | undefined;

      try {
        const geoRes = await fetch(
          `/api/location/reverse-geocode?lat=${encodeURIComponent(res.latitude)}&lng=${encodeURIComponent(res.longitude)}`
        );
        if (geoRes.ok) {
          const geoData = await geoRes.json();
          if (geoData?.formattedAddress) formattedText = geoData.formattedAddress;
          if (geoData?.locality) locality = geoData.locality;
          if (geoData?.city) city = geoData.city;
          if (geoData?.state) state = geoData.state;
          if (geoData?.pincode) pincode = geoData.pincode;
          if (geoData?.placeId) placeId = geoData.placeId;
        }
      } catch {}

      await handleLocationConfirmedFromPicker({
        type: "Home",
        text: formattedText,
        latitude: res.latitude,
        longitude: res.longitude,
        locationAccuracy: res.accuracy ?? null,
        locality,
        city,
        state,
        pincode,
        placeId: placeId ?? null
      });
      setGpsStatusMsg(`Using current location: ${formattedText}`);
    } finally {
      setIsUsingCurrentGps(false);
    }
  };

  const verifyLocationPermission = async (): Promise<boolean> => {
    setCheckingLocation(true);
    try {
      const gate = await ensureLocationBeforeAction();
      if (!gate.allowed) {
        setLocationGateError(gate);
        return false;
      }
      setLocationGateError(null);
      return true;
    } finally {
      setCheckingLocation(false);
    }
  };

  const nextStep = async () => {
    if (step === 1) {
      const ok = await verifyLocationPermission();
      if (!ok) return;
    }
    setStep(s => s + 1);
  };
  const prevStep = () => setStep(s => s - 1);

  const getProviderName = (id: string | null) => {
    const proNameParam = searchParams.get("proName");
    if (proNameParam) return decodeURIComponent(proNameParam);
    return "Service Professional";
  };

  const handleLocationConfirmedFromPicker = async (location: ConfirmedLocationData) => {
    try {
      const created = await addAddress({
        type: location.type,
        text: location.text,
        latitude: location.latitude,
        longitude: location.longitude,
        placeId: location.placeId,
        locationAccuracy: location.locationAccuracy,
        houseNumber: location.houseNumber,
        buildingName: location.buildingName,
        floor: location.floor,
        landmark: location.landmark,
        locality: location.locality,
        city: location.city,
        state: location.state,
        pincode: location.pincode,
        deliveryInstructions: location.deliveryInstructions
      });

      if (created) {
        setSelectedAddressId(created.id);
        setNewLocationData(location);
      } else {
        setNewLocationData(location);
        setSelectedAddressId("custom_pinned");
      }
      setShowLocationPickerModal(false);
    } catch (e) {
      console.error("Error saving location:", e);
      setNewLocationData(location);
      setSelectedAddressId("custom_pinned");
      setShowLocationPickerModal(false);
    }
  };

  const handleConfirm = async (overridePhone?: string) => {
    setIsSubmitting(true);
    try {
      const locationAllowed = await verifyLocationPermission();
      if (!locationAllowed) {
        setIsSubmitting(false);
        return;
      }

      let activeCustomer = currentUser;
      if (!activeCustomer) {
        activeCustomer = await useAuthStore.getState().checkSession();
      }
      const customerId = activeCustomer?.id || getStoredUserId();
      const customerName = activeCustomer?.name;
      const customerPhone = overridePhone || activeCustomer?.phone;
      const customerPhoto = activeCustomer?.avatar || "";
      const resolvedProviderId = proId;
      const token = activeCustomer?.token || getStoredAuthToken();

      if (!customerId) {
        const currentPath = `/book?${searchParams.toString()}`;
        router.push(`/auth?mode=login&returnTo=${encodeURIComponent(currentPath)}`);
        setIsSubmitting(false);
        return;
      }

      // If user does not have a phone number (e.g. Google OAuth signups), prompt them first
      if (!customerPhone || customerPhone.trim().length === 0 || customerPhone.includes("98765 00000")) {
        setShowPhonePromptModal(true);
        setIsSubmitting(false);
        return;
      }

      if (!resolvedProviderId) {
        alert(t("booking.providerRequired"));
        setIsSubmitting(false);
        return;
      }

      let finalServiceAddressId: string | null = null;
      let finalDestLat: number | null = null;
      let finalDestLng: number | null = null;
      let finalDestPlaceId: string | null = null;
      let finalDestAddress: string = t("booking.noAddressProvided");
      let finalDestLandmark: string | null = null;
      let finalDestInstructions: string | null = null;

      if (selectedAddressId === "custom_pinned" && newLocationData) {
        finalDestLat = newLocationData.latitude;
        finalDestLng = newLocationData.longitude;
        finalDestPlaceId = newLocationData.placeId || null;
        finalDestAddress = newLocationData.text;
        finalDestLandmark = newLocationData.landmark || null;
        finalDestInstructions = newLocationData.deliveryInstructions || null;
      } else if (selectedAddressId === "new") {
        finalDestAddress = legacyAddressText || t("booking.newAddress");
      } else {
        const found = savedAddresses.find(a => a.id === selectedAddressId);
        if (found) {
          finalServiceAddressId = found.id;
          finalDestLat = found.latitude ?? null;
          finalDestLng = found.longitude ?? null;
          finalDestPlaceId = found.placeId ?? null;
          finalDestAddress = found.text;
          finalDestLandmark = found.landmark ?? null;
          finalDestInstructions = found.deliveryInstructions ?? null;
        } else {
          finalDestAddress = legacyAddressText || t("booking.newAddress");
        }
      }

      const idempotencyKey =
        typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
          ? `bk-${crypto.randomUUID()}`
          : `bk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "x-idempotency-key": idempotencyKey
      };
      if (token) {
        headers["Authorization"] = `Bearer ${token}`;
      }
      if (customerId) {
        headers["x-user-id"] = customerId;
      }

      const res = await fetch("/api/bookings", {
        method: "POST",
        credentials: "include",
        headers,
        body: JSON.stringify({
          customerId,
          providerId: resolvedProviderId,
          providerName: getProviderName(proId),
          serviceName: service,
          category: service.toLowerCase(),
          customerName,
          customerPhone,
          customerPhoto,
          date,
          time: time || t("booking.defaultTimeRange"),
          address: finalDestAddress,
          serviceAddressId: finalServiceAddressId,
          destinationLatitude: finalDestLat,
          destinationLongitude: finalDestLng,
          destinationPlaceId: finalDestPlaceId,
          destinationAddress: finalDestAddress,
          destinationLandmark: finalDestLandmark,
          destinationInstructions: finalDestInstructions,
          workDescription: workDescription.trim(),
          idempotencyKey
        })
      });

      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        if (res.status === 401) {
          const currentPath = `/book?${searchParams.toString()}`;
          router.push(`/auth?mode=login&returnTo=${encodeURIComponent(currentPath)}`);
          setIsSubmitting(false);
          return;
        }
        throw new Error(data.error || t("booking.createBookingError"));
      }

      try {
        const syncChannel = new BroadcastChannel("cityconnect-bookings-sync");
        syncChannel.postMessage({
          type: "REFRESH_BOOKINGS",
          booking: data.booking,
          providerId: data.booking?.providerId || proId,
          visitingCharge: 250
        });
        syncChannel.close();
      } catch (e) {}

      setIsSubmitting(false);
      setStep(6);

      // Play pleasant confirmation feedback sound
      try {
        const audio = new Audio("/sounds/ringtone.wav");
        audio.volume = 0.5;
        audio.play().catch(() => {
          if (typeof window !== "undefined" && (window.AudioContext || (window as any).webkitAudioContext)) {
            const ctx = new (window.AudioContext || (window as any).webkitAudioContext)();
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.connect(gain);
            gain.connect(ctx.destination);
            osc.type = "sine";
            osc.frequency.setValueAtTime(523.25, ctx.currentTime);
            osc.frequency.setValueAtTime(659.25, ctx.currentTime + 0.12);
            osc.frequency.setValueAtTime(783.99, ctx.currentTime + 0.24);
            gain.gain.setValueAtTime(0.2, ctx.currentTime);
            gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5);
            osc.start();
            osc.stop(ctx.currentTime + 0.5);
          }
        });
      } catch (e) {}
    } catch (e: unknown) {
      console.error("Booking submission error:", e);
      alert((e instanceof Error ? e.message : String(e)) || t("booking.bookingFailed"));
      setIsSubmitting(false);
    }
  };

  return (
    <div className="flex-1 flex items-center justify-center pt-8 pb-12 px-4 sm:px-6 lg:px-8">
      {/* Location Picker Modal */}
      <AnimatePresence>
        {showLocationPickerModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            data-location-modal-open="true"
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto"
          >
            <div className="w-full max-w-2xl my-auto">
              <LocationPicker
                onConfirm={handleLocationConfirmedFromPicker}
                onCancel={() => setShowLocationPickerModal(false)}
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <motion.div
        key={step}
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        data-booking-step={step}
        className="w-full max-w-[640px]"
      >
        <div className="rounded-[2rem] border border-border bg-card p-6 sm:p-8 shadow-2xl relative overflow-hidden">
          <div className="absolute top-0 inset-x-0 h-1 bg-gradient-to-r from-primary/50 to-primary" />
          
          {step < 6 && (
            <div className="flex justify-between items-center mb-6">
              {step > 1 ? (
                <button onClick={prevStep} className="text-sm font-medium text-muted-foreground hover:text-foreground cursor-pointer">{t("booking.back")}</button>
              ) : <div></div>}
              <span className="text-xs font-semibold uppercase tracking-[0.2em] text-primary">{t("booking.stepOf")} {step} {t("booking.ofFive")}</span>
              <div></div>
            </div>
          )}

          {step === 1 && (
            <>
              <h1 className="text-3xl font-heading font-bold tracking-tight text-foreground mb-6">{t("booking.serviceDetails")}</h1>

              {(providerUnavailable || isSelfBooking) && (
                <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-600 dark:text-amber-400 text-xs font-semibold flex items-center gap-2.5 mb-6">
                  <AlertCircle className="h-4 w-4 shrink-0 text-amber-500" />
                  <span>
                    {isSelfBooking
                      ? "You cannot book your own service. Please choose another verified service provider from the catalog."
                      : "This service provider is currently offline and unavailable for new bookings. Please select an available provider from the service catalog."}
                  </span>
                </div>
              )}

              <div className="space-y-4 mb-8">
                <div className="rounded-xl bg-muted/50 p-4 border border-border">
                  <div className="flex justify-between items-center mb-2">
                    <span className="text-sm font-medium text-muted-foreground">{t("booking.service")}</span>
                    <span className="text-sm font-semibold text-foreground capitalize" suppressHydrationWarning>{service}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-sm font-medium text-muted-foreground">{t("booking.professionalId")}</span>
                    <span className="text-sm font-semibold text-foreground" suppressHydrationWarning>{proId || t("booking.autoAssign")}</span>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="booking-work-description" className="text-sm font-semibold text-foreground">
                      {t("booking.workDescriptionLabel") !== "booking.workDescriptionLabel"
                        ? t("booking.workDescriptionLabel")
                        : "Describe the work needed *"}
                    </label>
                    <span className="text-xs text-muted-foreground">{workDescription.length}/500</span>
                  </div>
                  <textarea
                    id="booking-work-description"
                    data-testid="booking-work-description"
                    rows={3}
                    maxLength={500}
                    required
                    value={workDescription}
                    onChange={(e) => setWorkDescription(e.target.value)}
                    placeholder={
                      t("booking.workDescriptionPlaceholder") !== "booking.workDescriptionPlaceholder"
                        ? t("booking.workDescriptionPlaceholder")
                        : "e.g. Kitchen sink pipe leaking, AC not cooling, ceiling fan wiring..."
                    }
                    className="w-full p-3 rounded-xl bg-background border border-border focus:outline-none focus:ring-2 focus:ring-primary text-sm text-foreground placeholder-muted-foreground"
                  />
                </div>
              </div>
              {locationGateError && (
                <div className="mb-4 p-4 rounded-2xl bg-red-500/10 border border-red-500/30 text-xs space-y-2.5">
                  <div className="flex items-start gap-2.5 text-red-600 dark:text-red-400 font-semibold">
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>{locationGateError.message || "Location permission is required before booking a service."}</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => verifyLocationPermission()}
                      disabled={checkingLocation}
                      className="px-3 py-1.5 rounded-lg bg-red-600 text-white font-semibold hover:bg-red-700 transition-colors cursor-pointer"
                    >
                      {checkingLocation ? "Checking..." : "Allow Location"}
                    </button>
                    {(locationGateError.permanentlyDenied || locationGateError.reason === "gps_disabled") && (
                      <button
                        type="button"
                        onClick={() => openLocationSettings(locationGateError.reason)}
                        className="px-3 py-1.5 rounded-lg border border-red-500/40 text-red-600 dark:text-red-400 font-semibold hover:bg-red-500/10 transition-colors cursor-pointer"
                      >
                        Open Settings
                      </button>
                    )}
                  </div>
                </div>
              )}

              <button
                disabled={providerUnavailable || isSelfBooking || !workDescription.trim() || checkingLocation}
                onClick={nextStep}
                className={`w-full min-h-[44px] py-3.5 rounded-xl shadow-sm text-sm font-semibold transition-all ${
                  providerUnavailable || isSelfBooking || !workDescription.trim() || checkingLocation
                    ? "bg-muted text-muted-foreground cursor-not-allowed border border-border"
                    : "text-primary-foreground bg-primary hover:bg-primary/90 cursor-pointer"
                }`}
              >
                {isSelfBooking ? "Cannot Book Own Service" : providerUnavailable ? "Provider Unavailable" : checkingLocation ? "Checking Location..." : t("booking.continue")}
              </button>
            </>
          )}

          {step === 2 && (
            <>
              <div className="flex items-center justify-between gap-2 flex-wrap mb-4">
                <div>
                  <h1 className="text-2xl font-heading font-bold tracking-tight text-foreground">{t("booking.serviceAddress")}</h1>
                  <p className="text-xs text-muted-foreground">{t("booking.selectLocation")}</p>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <button
                    type="button"
                    onClick={handleUseCurrentLocation}
                    disabled={isUsingCurrentGps}
                    className="px-3.5 py-2 rounded-xl border border-blue-600/30 bg-blue-600/10 text-blue-600 dark:text-blue-400 text-xs font-bold hover:bg-blue-600/20 transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <MapPin className="w-4 h-4" />
                    <span>{isUsingCurrentGps ? "Locating..." : "Use Current Location"}</span>
                  </button>
                  <button
                    type="button"
                    data-tour="pin-map-location"
                    onClick={() => setShowLocationPickerModal(true)}
                    className="px-3.5 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 transition-all flex items-center gap-1.5 shadow-md cursor-pointer"
                  >
                    <Navigation className="w-4 h-4" />
                    <span>{t("booking.pinMapLocation")}</span>
                  </button>
                </div>
              </div>

              {gpsStatusMsg && (
                <div className="mb-4 p-3 rounded-xl bg-muted/60 border border-border text-xs text-foreground">
                  {gpsStatusMsg}
                </div>
              )}

              <div className="space-y-3 mb-8">
                {savedAddresses.map((addr) => {
                  const isPinned = typeof addr.latitude === "number" && typeof addr.longitude === "number";
                  const isSelected = selectedAddressId === addr.id;
                  return (
                    <label 
                      key={addr.id} 
                      className={`block border rounded-2xl p-4 cursor-pointer transition-all ${isSelected ? "border-blue-600 bg-blue-600/5 ring-1 ring-blue-600" : "border-border hover:border-blue-600/40"}`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-sm text-foreground capitalize">{addr.type}</span>
                            {isPinned ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold">
                                <Navigation className="w-3 h-3" /> Pinned Location
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-600 dark:text-amber-400 text-[10px] font-bold">
                                <AlertCircle className="w-3 h-3" /> Text Address
                              </span>
                            )}
                          </div>
                          <span className="text-xs text-muted-foreground block leading-relaxed">{addr.text}</span>
                          {addr.landmark && (
                            <span className="text-[11px] text-blue-600 dark:text-blue-400 font-medium block">{t("booking.landmark")}: {addr.landmark}</span>
                          )}
                        </div>
                        <input 
                          type="radio" 
                          name="address" 
                          checked={isSelected} 
                          onChange={() => setSelectedAddressId(addr.id)} 
                          className="mt-1 text-blue-600 focus:ring-blue-600" 
                        />
                      </div>
                    </label>
                  );
                })}

                {/* Custom Pinned Location option if selected via picker */}
                {newLocationData && selectedAddressId === "custom_pinned" && (
                  <label className="block border border-blue-600 bg-blue-600/10 rounded-2xl p-4 cursor-pointer ring-1 ring-blue-600">
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-bold text-sm text-foreground capitalize">{newLocationData.type} (Newly Pinned)</span>
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 text-[10px] font-bold">
                            <Navigation className="w-3 h-3" /> Pinned Coordinates
                          </span>
                        </div>
                        <span className="text-xs text-muted-foreground block">{newLocationData.text}</span>
                      </div>
                      <input type="radio" name="address" checked={true} readOnly className="mt-1 text-blue-600" />
                    </div>
                  </label>
                )}

                {/* Manual Text Address Option */}
                <label data-tour="manual-address" className={`block border rounded-2xl p-4 cursor-pointer transition-all ${selectedAddressId === "new" ? "border-blue-600 bg-blue-600/5" : "border-border hover:border-blue-600/40"}`}>
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="block font-semibold text-xs text-foreground mb-0.5">{t("booking.manualAddressPlaceholder")}</span>
                      <span className="text-[11px] text-muted-foreground">{t("booking.manualAddressHint")}</span>
                    </div>
                    <input type="radio" name="address" checked={selectedAddressId === "new"} onChange={() => setSelectedAddressId("new")} className="text-blue-600 focus:ring-blue-600" />
                  </div>
                </label>

                {selectedAddressId === "new" && (
                  <textarea
                    rows={2}
                    value={legacyAddressText}
                    onChange={(e) => {
                      setLegacyAddressText(e.target.value);
                      setAreaWarningDismissed(false);
                    }}
                    placeholder={t("booking.manualAddressPlaceholder")}
                    className="w-full mt-2 p-3 border border-border rounded-xl bg-background focus:ring-2 focus:ring-blue-600 text-xs text-foreground outline-none cursor-text"
                  />
                )}
              </div>

              {(() => {
                if (areaWarningDismissed || !providerAreaInfo || providerAreaInfo.servesAllAreas || areas.length === 0) {
                  return null;
                }
                const currentInput =
                  selectedAddressId === "gps" && newLocationData
                    ? { address: newLocationData.text, locality: newLocationData.locality ?? undefined, pincode: newLocationData.pincode ?? undefined }
                    : selectedAddressId === "new"
                      ? { address: legacyAddressText }
                      : (() => {
                          const found = savedAddresses.find((a) => a.id === selectedAddressId);
                          return found ? { address: found.text, locality: found.landmark ?? undefined } : {};
                        })();

                const matchedSlug = matchAddressToAreaSlug(currentInput, areas);
                if (!matchedSlug || providerAreaInfo.areaSlugs.includes(matchedSlug)) {
                  return null;
                }

                const matchedAreaObj = findAreaBySlug(areas, matchedSlug);
                const addressAreaName = matchedAreaObj ? getLocalizedAreaName(matchedAreaObj, locale) : matchedSlug;
                const providerAreaNames = providerAreaInfo.areaSlugs
                  .map((s) => {
                    const a = findAreaBySlug(areas, s);
                    return a ? getLocalizedAreaName(a, locale) : s;
                  })
                  .join(", ");

                return (
                  <div
                    role="status"
                    data-testid="booking-area-warning"
                    className="mb-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs space-y-2"
                  >
                    <div className="flex items-start gap-2.5">
                      <AlertCircle className="h-4 w-4 text-amber-600 flex-shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <p className="font-bold text-amber-800 dark:text-amber-300">
                          {t("areaDiscovery.bookingAreaMismatchTitle") !== "areaDiscovery.bookingAreaMismatchTitle"
                            ? t("areaDiscovery.bookingAreaMismatchTitle")
                            : "Provider may not cover this area."}
                        </p>
                        <p className="text-amber-700 dark:text-amber-200/90">
                          {t("areaDiscovery.bookingAreaMismatchDesc", {
                            addressArea: addressAreaName,
                            providerAreas: providerAreaNames
                          }) !== "areaDiscovery.bookingAreaMismatchDesc"
                            ? t("areaDiscovery.bookingAreaMismatchDesc", {
                                addressArea: addressAreaName,
                                providerAreas: providerAreaNames
                              })
                            : `Address looks like ${addressAreaName}. Provider serves ${providerAreaNames}.`}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setAreaWarningDismissed(true);
                        nextStep();
                      }}
                      className="min-h-[44px] px-4 py-2 rounded-xl border border-amber-600/40 bg-card hover:bg-muted text-xs font-bold text-foreground transition-colors"
                    >
                      {t("areaDiscovery.continueAnyway") !== "areaDiscovery.continueAnyway"
                        ? t("areaDiscovery.continueAnyway")
                        : "Continue anyway"}
                    </button>
                  </div>
                );
              })()}
              
              <button 
                onClick={nextStep} 
                disabled={selectedAddressId === "new" && !legacyAddressText.trim()}
                className="w-full py-3.5 rounded-xl shadow-sm text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 transition-all disabled:opacity-50 cursor-pointer"
              >
                {t("booking.continue")}
              </button>
            </>
          )}

          {step === 3 && (
            <>
              <h1 className="text-2xl font-heading font-bold tracking-tight text-foreground mb-4">{t("booking.dateTimeSlot")}</h1>
              <div className="mb-6">
                <TimeSlotPicker
                  selectedDate={date}
                  onDateChange={(d) => setDate(d)}
                  selectedTime={time}
                  onTimeChange={(t) => setTime(t)}
                  providerId={proId}
                />
              </div>
              <button onClick={nextStep} disabled={!date || !time} className="w-full py-3.5 rounded-xl shadow-sm text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 transition-all disabled:opacity-50 cursor-pointer">{t("booking.continue")}</button>
            </>
          )}

          {step === 4 && (
            <>
              <h1 className="text-3xl font-heading font-bold tracking-tight text-foreground mb-6">{t("booking.orderSummary")}</h1>
              <div className="space-y-4 mb-8">
                <div className="rounded-xl bg-muted/50 p-5 border border-border space-y-3">
                  <div className="flex justify-between items-center">
                    <span className="text-sm text-muted-foreground">{t("booking.service")}</span>
                    <span className="text-sm font-semibold text-foreground capitalize">{service}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-sm text-muted-foreground">{t("booking.dateLabel")}</span>
                    <span className="text-sm font-semibold text-foreground">{date}</span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-sm text-muted-foreground">{t("booking.timeSlot")}</span>
                    <span className="text-sm font-semibold text-foreground">{time || t("booking.defaultTimeRange")}</span>
                  </div>
                  {workDescription.trim() && (
                    <div className="border-t border-border/60 pt-3 mt-1 space-y-1">
                      <span className="text-xs font-semibold text-muted-foreground block">
                        {t("booking.workDetailsTitle") !== "booking.workDetailsTitle"
                          ? t("booking.workDetailsTitle")
                          : "Work Description"}
                      </span>
                      <p className="text-sm text-foreground whitespace-pre-line">{workDescription.trim()}</p>
                    </div>
                  )}
                </div>

                <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-xs text-emerald-800 dark:text-emerald-300">
                  <p className="font-semibold mb-0.5">Direct Settlement</p>
                  <p className="text-[11px] leading-relaxed">
                    Labor or spare parts costs are quoted and settled directly with the service provider (Cash or UPI) before starting work.
                  </p>
                </div>
              </div>
              <button onClick={nextStep} className="w-full py-3.5 rounded-xl shadow-sm text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 transition-all cursor-pointer">{t("booking.proceedToBooking")}</button>
            </>
          )}

          {step === 5 && (
            <>
              <h1 className="text-2xl sm:text-3xl font-heading font-bold tracking-tight text-foreground mb-2">Review & Confirm</h1>
              <p className="text-xs sm:text-sm text-muted-foreground mb-6">Review your booking details before sending request to the service provider.</p>

              {/* Direct Settlement Notice */}
              <div className="mb-6 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="text-xs sm:text-sm text-foreground space-y-1">
                  <p className="font-semibold text-amber-900 dark:text-amber-200">
                    Charges are settled directly between you and the provider (Cash or UPI). BelConnect does not take commission.
                  </p>
                </div>
              </div>

              {/* Booking Summary Card */}
              <div className="space-y-3 mb-8 bg-muted/40 rounded-2xl p-4 sm:p-5 border border-border">
                <div className="flex justify-between items-center text-sm py-1 border-b border-border/50">
                  <span className="text-muted-foreground">Service</span>
                  <span className="font-semibold text-foreground capitalize">{service}</span>
                </div>
                <div className="flex justify-between items-center text-sm py-1 border-b border-border/50">
                  <span className="text-muted-foreground">Provider</span>
                  <span className="font-semibold text-foreground">{getProviderName(proId)}</span>
                </div>
                <div className="flex justify-between items-center text-sm py-1 border-b border-border/50">
                  <span className="text-muted-foreground">Schedule</span>
                  <span className="font-semibold text-foreground">{date} ({time || t("booking.defaultTimeRange")})</span>
                </div>
                <div className="flex flex-col text-sm py-1">
                  <span className="text-muted-foreground mb-1">Service Location</span>
                  <span className="font-medium text-foreground text-xs leading-relaxed">
                    {selectedAddressId === "custom_pinned" && newLocationData
                      ? newLocationData.text
                      : selectedAddressId === "new"
                        ? legacyAddressText || t("booking.newAddress")
                        : savedAddresses.find(a => a.id === selectedAddressId)?.text || t("booking.noAddressProvided")}
                  </span>
                </div>
              </div>

              {locationGateError && (
                <div className="mb-4 p-4 rounded-2xl bg-red-500/10 border border-red-500/30 text-xs space-y-2.5">
                  <div className="flex items-start gap-2.5 text-red-600 dark:text-red-400 font-semibold">
                    <AlertCircle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>{locationGateError.message || "Location permission is required before booking a service."}</span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => verifyLocationPermission()}
                      disabled={checkingLocation}
                      className="px-3 py-1.5 rounded-lg bg-red-600 text-white font-semibold hover:bg-red-700 transition-colors cursor-pointer"
                    >
                      {checkingLocation ? "Checking..." : "Allow Location"}
                    </button>
                    {(locationGateError.permanentlyDenied || locationGateError.reason === "gps_disabled") && (
                      <button
                        type="button"
                        onClick={() => openLocationSettings(locationGateError.reason)}
                        className="px-3 py-1.5 rounded-lg border border-red-500/40 text-red-600 dark:text-red-400 font-semibold hover:bg-red-500/10 transition-colors cursor-pointer"
                      >
                        Open Settings
                      </button>
                    )}
                  </div>
                </div>
              )}

              <button
                onClick={() => handleConfirm()}
                disabled={isSubmitting || checkingLocation}
                className="w-full min-h-[44px] flex justify-center items-center py-3.5 rounded-xl shadow-sm text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 transition-all cursor-pointer disabled:opacity-50"
              >
                {isSubmitting ? (
                  <svg className="animate-spin h-5 w-5 text-white" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                  </svg>
                ) : (
                  t("booking.confirmBooking")
                )}
              </button>
            </>
          )}

          {step === 6 && (
            <motion.div 
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              className="text-center py-6"
            >
              <div className="w-16 h-16 rounded-full bg-emerald-500/10 flex items-center justify-center mx-auto mb-6">
                <CheckCircle2 className="h-8 w-8 text-emerald-500" />
              </div>
              <h2 className="text-2xl font-bold text-foreground mb-2">{t("booking.bookingConfirmed")}</h2>
              <p className="text-muted-foreground mb-4">{t("booking.professionalAssigned")}</p>
              <p className="text-xs text-blue-600 dark:text-blue-400 font-semibold mb-6 flex items-center justify-center gap-1.5 animate-pulse">
                <span>{t("booking.redirecting")}</span>
              </p>
              
              <button 
                type="button"
                onClick={() => router.push("/account")}
                className="inline-flex justify-center items-center py-3 px-6 rounded-xl border border-border bg-card text-foreground hover:bg-muted font-semibold transition-colors w-full cursor-pointer"
              >
                {t("booking.goToDashboard")}
                <ArrowRight className="ml-2 h-4 w-4" />
              </button>
            </motion.div>
          )}
        </div>
      </motion.div>

      {/* Phone Number Prompt Modal for Google OAuth or Missing Phone Users */}
      {showPhonePromptModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-card text-card-foreground rounded-2xl shadow-xl border border-border max-w-sm w-full p-6">
            <div className="flex items-center space-x-3 mb-3">
              <div className="w-10 h-10 rounded-full bg-blue-100 dark:bg-blue-900/40 text-blue-600 flex items-center justify-center shrink-0">
                <Phone className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-foreground">
                  {t("booking.addPhoneTitle") || "Add Mobile Number"}
                </h3>
                <p className="text-xs text-muted-foreground">
                  {t("booking.addPhoneSub") || "Required before booking"}
                </p>
              </div>
            </div>

            <p className="text-xs text-muted-foreground mb-4">
              {t("booking.addPhoneDesc") || "Please enter your 10-digit Indian mobile number so the service professional can coordinate with you."}
            </p>

            {phonePromptError && (
              <div className="mb-3 p-2 bg-destructive/10 border border-destructive/20 text-destructive text-xs rounded-lg">
                {phonePromptError}
              </div>
            )}

            <div className="relative mb-4">
              <input
                type="tel"
                value={promptPhone}
                onChange={(e) => {
                  const val = e.target.value.replace(/\D/g, "");
                  if (val.length <= 10) setPromptPhone(val);
                }}
                maxLength={10}
                placeholder="9876543210"
                className="w-full px-3 py-2.5 text-sm bg-muted/40 border border-border rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-600 text-foreground"
              />
            </div>

            <div className="flex items-center justify-end space-x-2">
              <button
                type="button"
                onClick={() => setShowPhonePromptModal(false)}
                className="px-3 py-2 text-xs text-muted-foreground hover:bg-muted rounded-xl transition-colors"
              >
                {t("common.cancel") !== "common.cancel" ? t("common.cancel") : "Cancel"}
              </button>
              <button
                type="button"
                onClick={async () => {
                  const digits = promptPhone.replace(/\D/g, "");
                  if (!/^[6-9]\d{9}$/.test(digits)) {
                    setPhonePromptError(t("auth.invalidIndianPhone") || "Please enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.");
                    return;
                  }
                  const formatted = `+91${digits}`;
                  setPhonePromptError("");
                  try {
                    await updateProfile({ phone: formatted });
                    setShowPhonePromptModal(false);
                    await handleConfirm(formatted);
                  } catch (e: unknown) {
                    setPhonePromptError(e instanceof Error ? e.message : "Failed to update phone number.");
                  }
                }}
                className="px-4 py-2 text-xs bg-blue-600 hover:bg-blue-700 text-white font-semibold rounded-xl shadow transition-colors"
              >
                {t("booking.saveAndContinue") || "Save & Continue"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function BookPage() {
  return (
    <main className="min-h-screen bg-muted/10 text-foreground flex flex-col">
      <Suspense fallback={<div className="flex-1 flex items-center justify-center pt-8"><div className="animate-spin h-8 w-8 border-4 border-blue-600 border-t-transparent rounded-full" /></div>}>
        <BookingFlow />
      </Suspense>
      <Footer />
    </main>
  );
}
