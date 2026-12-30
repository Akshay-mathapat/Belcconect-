"use client";

import { authFetch, getClientToken } from "@/lib/authFetch";
import { ProviderLocation } from "@/lib/providerLocationPlugin";
import { ensureLocationBeforeAction } from "@/lib/locationGate";
import { bookingAlertManager } from "@/lib/bookingAlertManager";
import { getSocket } from "@/lib/socket";

import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { useAuthStore, getStoredAuthToken } from "./useAuthStore";
import { Capacitor, registerPlugin } from "@capacitor/core";

const ProviderLocationPlugin = ProviderLocation;
import { 
  Booking, 
  BookingStatus, 
  ServiceItem, 
  PortfolioProject, 
  CustomerReview, 
  PaymentTransaction, 
  ProviderNotification, 
  ChatConversation, 
  AvailabilitySchedule,
  ProviderProfile 
} from "@/types/provider";

interface ProviderStoreState {
  // Provider Info
  profile: ProviderProfile;
  isOnline: boolean;
  
  // Collections (Only real data created/uploaded by user)
  bookings: Booking[];
  services: ServiceItem[];
  portfolio: PortfolioProject[];
  reviews: CustomerReview[];
  transactions: PaymentTransaction[];
  notifications: ProviderNotification[];
  conversations: ChatConversation[];
  schedule: AvailabilitySchedule[];
  unavailableDates: string[];
  specialHours: Record<string, { date: string; closed?: boolean; start?: string; end?: string }>;
  
  // Actions
  toggleOnlineStatus: () => Promise<void> | void;
  setAvailability: (available: boolean) => Promise<boolean>;
  fetchProviderAvailability: () => Promise<void>;
  saveProviderSchedule: (payload?: {
    schedule?: AvailabilitySchedule[];
    unavailableDates?: string[];
    specialHours?: Record<string, { date: string; closed?: boolean; start?: string; end?: string }>;
  }) => Promise<{ success: boolean; warnings?: string[]; error?: string }>;
  fetchProviderKyc: () => Promise<void>;
  updateBookingStatus: (id: string, status: BookingStatus) => Promise<void>;
  deleteBooking: (id: string) => Promise<void>;
  fetchProviderBookings: () => Promise<void>;
  fetchProviderServices: () => Promise<void>;
  
  addService: (service: Omit<ServiceItem, "id" | "bookingsCount" | "rating">) => Promise<void>;
  updateService: (id: string, service: Partial<ServiceItem>) => Promise<void>;
  deleteService: (id: string) => Promise<void>;
  toggleServiceAvailability: (id: string) => Promise<void>;
  
  addPortfolioProject: (project: Omit<PortfolioProject, "id">) => void;
  deletePortfolioProject: (id: string) => void;
  
  replyToReview: (id: string, replyText: string) => void;
  updateAvailabilitySchedule: (day: string, schedule: Partial<AvailabilitySchedule>) => void;
  markNotificationRead: (id: string) => void;
  markAllNotificationsRead: () => void;
  
  sendMessage: (bookingId: string, text: string, imageUrl?: string) => void;
  updateProfile: (profile: Partial<ProviderProfile>) => void;
  syncWithAuthUser: (user: { name?: string; email?: string; phone?: string; avatar?: string }) => void;
  clearAllData: () => void;
}

const initialProfile: ProviderProfile = {
  name: "Service Provider",
  title: "Professional Service Specialist",
  bio: "Service professional in Belagavi.",
  photo: "https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=400&q=80",
  rating: 0.0,
  totalReviews: 0,
  experienceYears: 0,
  languages: ["English", "Kannada"],
  skills: ["General Service"],
  address: "Belagavi, Karnataka",
  city: "Belagavi",
  phone: "+91 98765 43210",
  email: "provider@belconnect.in",
  isVerified: false,
  isAvailable: false,
  verificationStatus: "unverified",
  bankName: "",
  accountNumber: "",
  ifscCode: "",
  upiId: "",
  panNumber: "",
  aadhaarNumber: ""
};

const initialSchedule: AvailabilitySchedule[] = [
  { day: "Monday", isWorking: true, startTime: "09:00", endTime: "19:00", breakStart: "13:00", breakEnd: "14:00" },
  { day: "Tuesday", isWorking: true, startTime: "09:00", endTime: "19:00", breakStart: "13:00", breakEnd: "14:00" },
  { day: "Wednesday", isWorking: true, startTime: "09:00", endTime: "19:00", breakStart: "13:00", breakEnd: "14:00" },
  { day: "Thursday", isWorking: true, startTime: "09:00", endTime: "19:00", breakStart: "13:00", breakEnd: "14:00" },
  { day: "Friday", isWorking: true, startTime: "09:00", endTime: "19:00", breakStart: "13:00", breakEnd: "14:00" },
  { day: "Saturday", isWorking: true, startTime: "09:00", endTime: "18:00", breakStart: "13:00", breakEnd: "14:00" },
  { day: "Sunday", isWorking: true, startTime: "09:00", endTime: "19:00", breakStart: "13:00", breakEnd: "14:00" }
];

const initialConversations: ChatConversation[] = [];

export const useProviderStore = create<ProviderStoreState>()(
  persist(
    (set, get) => ({
      profile: initialProfile,
      isOnline: false,
      bookings: [],
      services: [],
      portfolio: [],
      reviews: [],
      transactions: [],
      notifications: [],
      conversations: initialConversations,
      schedule: initialSchedule,
      unavailableDates: [],
      specialHours: {},

      toggleOnlineStatus: async () => {
        const profile = get().profile;
        const isVerified = profile.isVerified || profile.verificationStatus === "verified";
        if (!isVerified) {
          const msg = profile.verificationStatus === "rejected"
            ? `Account Rejected: ${profile.rejectionReason || "Please update your profile and contact admin."}`
            : "Pending Admin Approval: Your provider profile is awaiting admin verification before you can go online.";
          console.warn("[Provider Availability]", msg);
          return;
        }
        const nextState = !get().isOnline;
        await get().setAvailability(nextState);
      },

      setAvailability: async (available: boolean) => {
        try {
          const authUser = useAuthStore.getState().currentUser;
          if (!authUser) {
            console.warn("setAvailability aborted: User is not authenticated.");
            return false;
          }
          if (authUser.role !== "provider" && (authUser as any).role !== "admin") {
            console.warn("setAvailability aborted: Current user role is not provider:", authUser.role);
            return false;
          }

          const profile = get().profile;
          const isVerified = profile.isVerified || profile.verificationStatus === "verified";
          // Verification restriction removed - providers can go online freely

          const token = authUser?.token || getStoredAuthToken();
          const headers: Record<string, string> = { "Content-Type": "application/json" };
          if (authUser?.id) headers["x-user-id"] = authUser.id;
          if (token) headers["Authorization"] = `Bearer ${token}`;

          const res = await authFetch("/api/provider/availability", {
            method: "PATCH",
            headers,
            credentials: "include",
            body: JSON.stringify({ isAvailable: available })
          });

          if (res.ok) {
            const data = await res.json();
            if (data.success) {
              set((state) => {
                const vStatus = data.verificationStatus || state.profile.verificationStatus || "unverified";
                return {
                  isOnline: Boolean(data.isAvailable),
                  profile: {
                    ...state.profile,
                    isAvailable: Boolean(data.isAvailable),
                    isVerified: vStatus === "verified",
                    verificationStatus: vStatus
                  }
                };
              });
              return true;
            }
          }
          const errData = await res.json().catch(() => ({}));
          console.error("Failed to update availability on server:", res.status, errData?.error || res.statusText);
          return false;
        } catch (e) {
          console.error("Network error updating availability:", e);
          return false;
        }
      },

      fetchProviderAvailability: async () => {
        const currentUser = useAuthStore.getState().currentUser;
        if (!currentUser || (currentUser.role !== "provider" && (currentUser as any).role !== "admin")) return;
        try {
          const token = currentUser.token || getStoredAuthToken();
          const headers: Record<string, string> = {};
          if (currentUser.id) headers["x-user-id"] = currentUser.id;
          if (token) headers["Authorization"] = `Bearer ${token}`;

          const res = await authFetch("/api/provider/availability", {
            headers,
            credentials: "include",
            cache: "no-store"
          });

          if (res.ok) {
            const data = await res.json();
            if (data.success) {
              set((state) => {
                const vStatus = data.verificationStatus || state.profile.verificationStatus || "unverified";
                const mappedSchedule: AvailabilitySchedule[] = Array.isArray(data.weeklySchedule) && data.weeklySchedule.length > 0
                  ? data.weeklySchedule.map((d: any) => ({
                      day: d.day,
                      isWorking: Boolean(d.active),
                      startTime: d.start || "09:00",
                      endTime: d.end || "18:00",
                      breakStart: d.breakStart || undefined,
                      breakEnd: d.breakEnd || undefined
                    }))
                  : state.schedule;
                return {
                  isOnline: Boolean(data.isAvailable),
                  schedule: mappedSchedule,
                  unavailableDates: Array.isArray(data.unavailableDates) ? data.unavailableDates : [],
                  specialHours: data.specialHours && typeof data.specialHours === "object" ? data.specialHours : {},
                  profile: {
                    ...state.profile,
                    isAvailable: Boolean(data.isAvailable),
                    isVerified: vStatus === "verified",
                    verificationStatus: vStatus
                  }
                };
              });
            }
          }
        } catch (e: any) {
          console.warn("Provider availability fetch retry:", e?.message || e);
        }
      },

      saveProviderSchedule: async (payload) => {
        const currentState = get();
        const activeSchedule = payload?.schedule ?? currentState.schedule;
        const activeUnavailable = payload?.unavailableDates ?? currentState.unavailableDates;
        const activeSpecial = payload?.specialHours ?? currentState.specialHours;

        const weeklySchedule = activeSchedule.map((s) => ({
          day: s.day,
          active: s.isWorking,
          start: s.startTime,
          end: s.endTime,
          breakStart: s.breakStart || null,
          breakEnd: s.breakEnd || null
        }));

        try {
          const currentUser = useAuthStore.getState().currentUser;
          const token = currentUser?.token || getStoredAuthToken();
          const headers: Record<string, string> = { "Content-Type": "application/json" };
          if (currentUser?.id) headers["x-user-id"] = currentUser.id;
          if (token) headers["Authorization"] = `Bearer ${token}`;

          const res = await authFetch("/api/provider/availability", {
            method: "PUT",
            headers,
            credentials: "include",
            body: JSON.stringify({
              weeklySchedule,
              unavailableDates: activeUnavailable,
              specialHours: activeSpecial
            })
          });

          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            return { success: false, error: data.error || "Failed to save working schedule." };
          }

          set({
            schedule: activeSchedule,
            unavailableDates: Array.isArray(data.unavailableDates) ? data.unavailableDates : activeUnavailable,
            specialHours: data.specialHours || activeSpecial
          });
          return {
            success: true,
            warnings: Array.isArray(data.warnings) ? data.warnings : []
          };
        } catch {
          return { success: false, error: "Network error while saving working schedule." };
        }
      },

      fetchProviderKyc: async () => {
        const currentUser = useAuthStore.getState().currentUser;
        if (!currentUser || (currentUser.role !== "provider" && (currentUser as any).role !== "admin")) return;
        try {
          const token = currentUser.token || getStoredAuthToken();
          const headers: Record<string, string> = {};
          if (currentUser.id) headers["x-user-id"] = currentUser.id;
          if (token) headers["Authorization"] = `Bearer ${token}`;

          const res = await authFetch("/api/provider/availability", {
            headers,
            credentials: "include",
            cache: "no-store"
          });

          if (res.ok) {
            const data = await res.json();
            if (data.success) {
              const vStatus = data.verificationStatus || (data.isVerified ? "verified" : "pending");
              const isVerified = vStatus === "verified" || data.isVerified === true;
              set((state) => ({
                isOnline: Boolean(data.isAvailable),
                profile: {
                  ...state.profile,
                  isVerified,
                  verificationStatus: vStatus,
                  rejectionReason: data.rejectionReason || undefined,
                }
              }));
            }
          }
        } catch (e: any) {
          console.warn("Provider verification status fetch error:", e?.message || e);
        }
      },

      updateBookingStatus: async (id, status) => {
        try {
          if (status === "Accepted") {
            const gate = await ensureLocationBeforeAction();
            if (!gate.allowed) {
              throw new Error(
                gate.message || "Please allow Location permission before accepting a booking."
              );
            }
          }

          const authUser = useAuthStore.getState().currentUser;
          if (!authUser) {
            throw new Error("Unauthorized: Please sign in to update booking status.");
          }
          const token = authUser?.token || getStoredAuthToken();
          const cleanId = encodeURIComponent(String(id).trim().replace(/^#+/, ""));
          const headers: Record<string, string> = { "Content-Type": "application/json" };
          if (authUser?.id) headers["x-user-id"] = authUser.id;
          if (token) headers["Authorization"] = `Bearer ${token}`;

          const res = await authFetch(`/api/bookings/${cleanId}`, {
            method: "PATCH",
            headers,
            credentials: "include",
            body: JSON.stringify({ status })
          });
          
          if (res.ok) {
            const data = await res.json();
            if (data.success && data.booking) {
              set((state) => ({
                bookings: state.bookings.map((b) => b.id === id ? data.booking : b)
              }));

              // If booking finished or cancelled, stop native tracking for this booking
              if (Capacitor.isNativePlatform() && ProviderLocationPlugin && ["Completed", "Cancelled", "Rejected"].includes(status)) {
                ProviderLocationPlugin.stopTracking({ bookingId: id }).catch(() => {});
              }

              try {
                getSocket()?.emit("booking:status_update", {
                  bookingId: data.booking.id || id,
                  status
                });
              } catch {}

              try {
                const bc = new BroadcastChannel("cityconnect-bookings-sync");
                bc.postMessage({ type: "REFRESH_BOOKINGS" });
                bc.close();
              } catch (e) {}
              return;
            }
          }
          const errBody = await res.json().catch(() => ({ error: "Failed to update status on server" }));
          throw new Error(errBody.error || `Server returned ${res.status}`);
        } catch (e: any) {
          console.error(`Failed to update booking status for ${id}:`, e?.message || e);
          throw e;
        }
      },

      deleteBooking: async (id) => {
        try {
          const authUser = useAuthStore.getState().currentUser;
          const token = authUser?.token || getStoredAuthToken();
          const headers: Record<string, string> = {};
          if (authUser?.id) headers["x-user-id"] = authUser.id;
          if (token) headers["Authorization"] = `Bearer ${token}`;

          const cleanId = encodeURIComponent(String(id).trim().replace(/^#+/, ""));
          const res = await authFetch(`/api/bookings/${cleanId}`, {
            method: "DELETE",
            headers,
            credentials: "include"
          });

          if (!res.ok) {
            const errBody = await res.json().catch(() => ({ error: "Failed to delete booking on server" }));
            throw new Error(errBody.error || `Server returned ${res.status}`);
          }

          set((state) => ({
            bookings: state.bookings.filter((b) => b.id !== id)
          }));

          try {
            const bc = new BroadcastChannel("cityconnect-bookings-sync");
            bc.postMessage({ type: "REFRESH_BOOKINGS" });
            bc.close();
          } catch (e) {}
        } catch (e: any) {
          console.error(`Failed to delete booking ${id}:`, e);
          throw e;
        }
      },

      fetchProviderBookings: async () => {
        const currentUser = useAuthStore.getState().currentUser;
        if (!currentUser || currentUser.role !== "provider") {
          if (get().bookings.length > 0) {
            set({ bookings: [] });
          }
          return;
        }
        const providerId = currentUser.id;
        try {
          const token = currentUser.token || getStoredAuthToken();
          const headers: Record<string, string> = { "x-user-id": providerId };
          if (token) headers["Authorization"] = `Bearer ${token}`;

          const res = await authFetch("/api/bookings", {
            headers,
            credentials: "include",
            cache: "no-store"
          });
          if (res.ok) {
            const rawBookings = await res.json();
            if (Array.isArray(rawBookings)) {
              // Exclude personal bookings where this provider acted as the customer
              const dbBookings = rawBookings.filter((b: any) => !b.providerId || b.providerId === providerId);
              const current = get().bookings;
              if (JSON.stringify(current) !== JSON.stringify(dbBookings)) {
                // If there are newly arrived "Requested" bookings, trigger the 10-second ringtone alert
                if (current.length > 0) {
                  const currentIds = new Set(current.map((b) => b.id));
                  const newRequestedBooking = dbBookings.find(
                    (b: any) => (b.status === "Requested" || b.status === "Upcoming") && !currentIds.has(b.id)
                  );
                  if (newRequestedBooking) {
                    bookingAlertManager.triggerAlert({
                      bookingId: newRequestedBooking.id,
                      customerName: newRequestedBooking.customerName || "Customer",
                      serviceName: newRequestedBooking.serviceName || "Service",
                      date: newRequestedBooking.date,
                      time: newRequestedBooking.time,
                      address: newRequestedBooking.address,
                      visitingCharge: newRequestedBooking.visitingCharge || 250
                    });
                  }
                }
                set({ bookings: dbBookings });
              }
            }
          }
        } catch (e: any) {
          console.warn("Provider bookings sync retry:", e?.message || e);
        }
      },

      fetchProviderServices: async () => {
        const currentUser = useAuthStore.getState().currentUser;
        if (!currentUser || currentUser.role !== "provider") {
          if (get().services.length > 0) {
            set({ services: [] });
          }
          return;
        }
        const providerId = currentUser.id;
        try {
          const res = await fetch(`/api/services?providerId=${providerId}`, {
            cache: "no-store"
          });
          if (res.ok) {
            const dbServices = await res.json();
            if (Array.isArray(dbServices)) {
              const current = get().services;
              if (JSON.stringify(current) !== JSON.stringify(dbServices)) {
                set({ services: dbServices });
              }
            }
          }
        } catch (e: any) {
          console.warn("Provider services sync retry:", e?.message || e);
        }
      },

      addService: async (newSrv) => {
        const providerId = useAuthStore.getState().currentUser?.id;
        if (!providerId) {
          console.error("Cannot add service: provider is not logged in.");
          return;
        }
        try {
          const res = await fetch("/api/services", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              providerId,
              name: newSrv.name,
              category: newSrv.category,
              subcategory: newSrv.subcategory,
              description: newSrv.description
            })
          });
          if (res.ok) {
            const data = await res.json();
            if (data.success) {
              set((state) => ({
                services: [data.service, ...state.services]
              }));
            }
          }
        } catch (e) {
          console.error("Failed to add service to PostgreSQL:", e);
        }
      },

      updateService: async (id, updatedFields) => {
        try {
          const res = await fetch(`/api/services/${id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(updatedFields)
          });
          if (res.ok) {
            const data = await res.json();
            if (data.success) {
              set((state) => ({
                services: state.services.map((s) => s.id === id ? data.service : s)
              }));
            }
          }
        } catch (e) {
          console.error("Failed to update service in PostgreSQL:", e);
        }
      },

      deleteService: async (id) => {
        try {
          const res = await fetch(`/api/services/${id}`, {
            method: "DELETE"
          });
          if (res.ok) {
            set((state) => ({
              services: state.services.filter((s) => s.id !== id)
            }));
          }
        } catch (e) {
          console.error("Failed to delete service in PostgreSQL:", e);
        }
      },

      toggleServiceAvailability: async (id) => {
        const srv = get().services.find((s) => s.id === id);
        if (!srv) return;
        try {
          const res = await fetch(`/api/services/${id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ isAvailable: !srv.isAvailable })
          });
          if (res.ok) {
            const data = await res.json();
            if (data.success) {
              set((state) => ({
                services: state.services.map((s) => s.id === id ? data.service : s)
              }));
            }
          }
        } catch (e) {
          console.error("Failed to toggle service availability in PostgreSQL:", e);
        }
      },

      addPortfolioProject: (proj) => set((state) => ({
        portfolio: [{ ...proj, id: `PORT-${Date.now()}` }, ...state.portfolio]
      })),

      deletePortfolioProject: (id) => set((state) => ({
        portfolio: state.portfolio.filter((p) => p.id !== id)
      })),

      replyToReview: (id, replyText) => set((state) => ({
        reviews: state.reviews.map((r) => r.id === id ? { ...r, reply: replyText } : r)
      })),

      updateAvailabilitySchedule: (day, updatedSchedule) => set((state) => ({
        schedule: state.schedule.map((s) => s.day === day ? { ...s, ...updatedSchedule } : s)
      })),

      markNotificationRead: (id) => set((state) => ({
        notifications: state.notifications.map((n) => n.id === id ? { ...n, isRead: true } : n)
      })),

      markAllNotificationsRead: () => set((state) => ({
        notifications: state.notifications.map((n) => ({ ...n, isRead: true }))
      })),

      sendMessage: (bookingId, text, imageUrl) => set((state) => {
        const newMsg = {
          id: `m-${Date.now()}`,
          bookingId,
          sender: "provider" as const,
          text,
          timestamp: "Just now",
          imageUrl,
          isRead: true
        };
        return {
          conversations: state.conversations.map((c) => {
            if (c.bookingId === bookingId) {
              return {
                ...c,
                lastMessage: text,
                lastMessageTime: "Just now",
                messages: [...c.messages, newMsg]
              };
            }
            return c;
          })
        };
      }),

      updateProfile: (updated) => set((state) => ({
        profile: { ...state.profile, ...updated }
      })),

      syncWithAuthUser: (user) => set((state) => {
        const isDifferentUser = !!(user.email && state.profile.email && user.email.toLowerCase() !== state.profile.email.toLowerCase());
        if (isDifferentUser) {
          return {
            profile: {
              ...initialProfile,
              name: user.name || initialProfile.name,
              email: user.email || initialProfile.email,
              phone: user.phone || initialProfile.phone,
              photo: user.avatar || initialProfile.photo
            },
            bookings: [],
            services: [],
            conversations: [],
            notifications: []
          };
        }
        return {
          profile: {
            ...state.profile,
            name: user.name || state.profile.name,
            email: user.email || state.profile.email,
            phone: user.phone || state.profile.phone,
            photo: user.avatar || state.profile.photo
          }
        };
      }),

      clearAllData: () => set(() => ({
        bookings: [],
        services: [],
        portfolio: [],
        reviews: [],
        transactions: [],
        notifications: [],
        conversations: []
      }))
    }),
    {
      name: "belconnect-provider-storage-v2",
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => ({
        profile: state.profile,
        isOnline: state.isOnline
      })
    }
  )
);
