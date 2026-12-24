"use client";

import { authFetch } from "@/lib/authFetch";

import { create } from "zustand";
import { persist, createJSONStorage } from "zustand/middleware";
import { nativeCallBridge } from "@/lib/nativeCallBridge";
import { recreateChatSocket, disconnectChatSocket } from "@/lib/socketChat";
import { detachPushSubscriptionOnLogout } from "@/lib/registerSW";

export type UserRole = "user" | "provider" | "job_provider" | "admin";

export interface SavedAddress {
  id: string;
  type: string; // e.g. "Home", "Office", "Other"
  text: string;
  latitude?: number | null;
  longitude?: number | null;
  placeId?: string | null;
  locationAccuracy?: number | null;
  houseNumber?: string | null;
  buildingName?: string | null;
  floor?: string | null;
  landmark?: string | null;
  locality?: string | null;
  city?: string | null;
  state?: string | null;
  pincode?: string | null;
  deliveryInstructions?: string | null;
}

export interface BookingItem {
  id: string;
  service: string;
  provider: string;
  providerId?: string;
  date: string;
  status: "Requested" | "Accepted" | "Rejected" | "OnTheWay" | "Arrived" | "Started" | "Completed" | "Cancelled" | "Upcoming" | "ReviewSubmitted" | "Expired" | "ProviderNoShow" | "CustomerNoShow";
  rating?: number;
  reviewComment?: string;
  createdAt?: string;
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  phone?: string;
  role: UserRole;
  avatar?: string;
  token?: string;
  addresses?: SavedAddress[];
  bookings?: BookingItem[];
  isFirstLogin?: boolean;
  preferred_language?: string;
  isVerified?: boolean;
  verificationStatus?: "unverified" | "pending" | "verified" | "rejected" | string;
  kycStatus?: string;
  google_id?: string;
  googleId?: string;
}

interface AuthState {
  currentUser: AuthUser | null;
  usersList: AuthUser[];
  isCheckingSession: boolean;
  sessionChecked: boolean;

  setAuthUser: (user: AuthUser) => void;
  registerUser: (data: {
    email: string;
    password?: string;
    name: string;
    phone?: string;
    role: UserRole;
  }) => Promise<{ success: boolean; error?: string; user?: AuthUser }>;

  loginUser: (data: {
    email: string;
    password?: string;
    role?: UserRole;
  }) => Promise<{
    success: boolean;
    error?: string;
    user?: AuthUser;
    status?: number;
    retryAfterSeconds?: number;
  }>;

  checkSession: () => Promise<AuthUser | null>;

  updateProfile: (data: {
    name?: string;
    phone?: string;
    avatar?: string;
  }) => Promise<{ ok: boolean; error?: string }>;

  addAddress: (data: {
    type: string;
    text?: string;
    latitude?: number | null;
    longitude?: number | null;
    placeId?: string | null;
    locationAccuracy?: number | null;
    houseNumber?: string | null;
    buildingName?: string | null;
    floor?: string | null;
    landmark?: string | null;
    locality?: string | null;
    city?: string | null;
    state?: string | null;
    pincode?: string | null;
    deliveryInstructions?: string | null;
  }) => Promise<SavedAddress | undefined>;
  deleteAddress: (id: string) => Promise<void>;

  addBooking: (booking: Omit<BookingItem, "id">) => void;
  fetchUserBookings: () => Promise<void>;
  fetchUserAddresses: () => Promise<void>;

  dismissTour: () => void;
  restartTour: () => void;

  logout: () => Promise<void>;
}

const INITIAL_USERS: AuthUser[] = [];
let sessionEpoch = 0;
let activeCheckSessionController: AbortController | null = null;

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      currentUser: null,
      usersList: INITIAL_USERS,
      isCheckingSession: false,
      sessionChecked: false,

      setAuthUser: (user: AuthUser) => {
        sessionEpoch += 1;
        try { activeCheckSessionController?.abort(); } catch {}
        if (typeof window !== "undefined") {
          if (user.token) {
            localStorage.setItem("auth_token", user.token);
            localStorage.setItem("cityconnect_token", user.token);
            localStorage.setItem("cityconnect_auth_token", user.token);
          }
          if (user.id) {
            localStorage.setItem("cityconnect_user_id", user.id);
            localStorage.setItem("user_id", user.id);
          }
        }
        set((state) => {
          const exists = state.usersList.some((u) => u.id === user.id);
          const list = exists
            ? state.usersList.map((u) => (u.id === user.id ? user : u))
            : [...state.usersList, user];
          return { currentUser: user, usersList: list };
        });
      },

      registerUser: async ({ email, password, name, phone, role }) => {
        try {
          const res = await fetch("/api/auth/register", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              email,
              password: password || "password123",
              name,
              phone,
              role
            })
          });
          const data = await res.json();
          if (res.ok && data.success) {
            sessionEpoch += 1;
            try { activeCheckSessionController?.abort(); } catch {}
            const user: AuthUser = { bookings: [], isFirstLogin: true, ...data.user, token: data.token || data.sessionToken };
            if (typeof window !== "undefined") {
              if (data.token) {
                localStorage.setItem("auth_token", data.token);
                localStorage.setItem("cityconnect_token", data.token);
                localStorage.setItem("cityconnect_auth_token", data.token);
              }
              if (user.id) {
                localStorage.setItem("cityconnect_user_id", user.id);
                localStorage.setItem("user_id", user.id);
              }
            }
            set({
              usersList: [user],
              currentUser: user
            });
            return { success: true, user };
          } else {
            return { success: false, error: data.error || "Registration failed" };
          }
        } catch (e) {
          console.error("Register API error:", e);
          return { success: false, error: "Network or Server error. Please check database connection." };
        }
      },

      loginUser: async ({ email, password }) => {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 20000);

        try {
          const res = await fetch("/api/auth/login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              email,
              password: password || "password123"
            }),
            signal: controller.signal
          });
          clearTimeout(timeoutId);

          let data: any = {};
          try {
            data = await res.json();
          } catch {
            data = {};
          }

          if (res.ok && data.success) {
            sessionEpoch += 1;
            try { activeCheckSessionController?.abort(); } catch {}
            const user: AuthUser = {
              bookings: [],
              addresses: [],
              ...data.user,
              token: data.token || data.sessionToken
            };

            if (typeof window !== "undefined") {
              if (data.token) {
                localStorage.setItem("auth_token", data.token);
                localStorage.setItem("cityconnect_token", data.token);
                localStorage.setItem("cityconnect_auth_token", data.token);
              }
              if (user.id) {
                localStorage.setItem("cityconnect_user_id", user.id);
                localStorage.setItem("user_id", user.id);
              }
              // Immediately reconnect chat socket with fresh credentials
              try {
                recreateChatSocket(user.id);
              } catch {}
            }

            set({ currentUser: user, usersList: [user] });

            // If user has customer role, asynchronously load saved addresses via authenticated endpoint
            if (user.role === "user") {
              authFetch("/api/addresses")
                .then((r) => r.ok ? r.json() : [])
                .then((addresses) => {
                  if (Array.isArray(addresses)) {
                    set((state) => {
                      if (!state.currentUser || state.currentUser.id !== user.id) return state;
                      const updated = { ...state.currentUser, addresses };
                      return { currentUser: updated };
                    });
                  }
                })
                .catch(() => {});
            }

            return { success: true, user, status: 200 };
          }

          // Handle specific HTTP failure statuses
          const retryAfterHeader = res.headers.get("Retry-After");
          const retryAfterSeconds = retryAfterHeader
            ? parseInt(retryAfterHeader, 10)
            : data.retryAfterSeconds;

          if (res.status === 401) {
            return {
              success: false,
              status: 401,
              error: data.error || "Incorrect email or password. Please try again."
            };
          }

          if (res.status === 429) {
            return {
              success: false,
              status: 429,
              retryAfterSeconds,
              error:
                data.error ||
                `Too many login attempts. Please try again in ${retryAfterSeconds || 60} seconds.`
            };
          }

          if (res.status === 503) {
            return {
              success: false,
              status: 503,
              retryAfterSeconds,
              error: "Database or server connection is busy. Please try again in a few moments."
            };
          }

          return {
            success: false,
            status: res.status,
            error: data.error || "Login failed. Please check your credentials."
          };
        } catch (e: any) {
          clearTimeout(timeoutId);
          console.error("Login API error:", e);
          if (e.name === "AbortError") {
            return {
              success: false,
              status: 408,
              error: "Login request timed out after 20 seconds. Please check your network connection."
            };
          }
          return {
            success: false,
            status: 0,
            error: "Unable to connect to the server. Please check your network connection."
          };
        }
      },

      updateProfile: async ({ name, phone, avatar }) => {
        const current = get().currentUser;
        if (!current) {
          return { ok: false, error: "Not authenticated" };
        }

        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (current.token) {
          headers["Authorization"] = `Bearer ${current.token}`;
        }

        try {
          const res = await fetch("/api/auth/sync", {
            method: "POST",
            headers,
            credentials: "include",
            body: JSON.stringify({
              name: name !== undefined ? name : current.name,
              phone: phone !== undefined ? phone : current.phone,
              avatar: avatar !== undefined ? avatar : current.avatar
            })
          });

          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            return {
              ok: false,
              error: data.error || "Failed to save profile changes."
            };
          }

          const serverUser = data.user || {};
          const updatedUser: AuthUser = {
            ...current,
            name: serverUser.name ?? (name !== undefined ? name : current.name),
            phone: serverUser.phone !== undefined ? serverUser.phone : (phone !== undefined ? phone : current.phone),
            avatar: serverUser.avatar !== undefined ? serverUser.avatar : (avatar !== undefined ? avatar : current.avatar)
          };

          set((state) => ({
            currentUser: updatedUser,
            usersList: state.usersList.map((u) =>
              u.id === current.id ? updatedUser : u
            )
          }));

          return { ok: true };
        } catch (err) {
          console.error("Profile sync failed:", err);
          return {
            ok: false,
            error: "Network error while saving profile. Please try again."
          };
        }
      },

      addAddress: async (addressData) => {
        const current = get().currentUser;
        if (!current) return;

        try {
          const res = await fetch("/api/addresses", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ userId: current.id, ...addressData })
          });
          if (res.ok) {
            const data = await res.json();
            if (data.success) {
              const newAddress = data.address;
              const updatedAddresses = [...(current.addresses || []), newAddress];
              const updatedUser: AuthUser = {
                ...current,
                addresses: updatedAddresses
              };
              set((state) => ({
                currentUser: updatedUser,
                usersList: state.usersList.map((u) => u.id === current.id ? updatedUser : u)
              }));
              return newAddress;
            }
          }
        } catch (err) {
          console.error("Failed to add address in PostgreSQL:", err);
        }
      },

      deleteAddress: async (id) => {
        const current = get().currentUser;
        if (!current) return;

        try {
          const headers: Record<string, string> = {};
          if (current.token) {
            headers["Authorization"] = `Bearer ${current.token}`;
          }

          const res = await fetch(`/api/addresses/${id}`, {
            method: "DELETE",
            headers,
            credentials: "include"
          });
          if (res.ok) {
            const updatedAddresses = (current.addresses || []).filter((a) => a.id !== id);
            const updatedUser: AuthUser = {
              ...current,
              addresses: updatedAddresses
            };
            set((state) => ({
              currentUser: updatedUser,
              usersList: state.usersList.map((u) => u.id === current.id ? updatedUser : u)
            }));
          }
        } catch (err) {
          console.error("Failed to delete address in PostgreSQL:", err);
        }
      },

      addBooking: (booking) => {
        const current = get().currentUser;
        if (!current) return;

        const newBooking: BookingItem = {
          ...booking,
          id: `B-${Math.floor(1000 + Math.random() * 9000)}`,
          createdAt: new Date().toISOString()
        };

        const updatedBookings = [newBooking, ...(current.bookings || [])];
        const updatedUser: AuthUser = {
          ...current,
          bookings: updatedBookings
        };

        set((state) => ({
          currentUser: updatedUser,
          usersList: state.usersList.map((u) =>
            u.id === current.id ? updatedUser : u
          )
        }));
      },

      fetchUserBookings: async () => {
        const current = get().currentUser;
        if (!current) return;

        try {
          const headers: Record<string, string> = { "x-user-id": current.id };
          if (current.token) {
            headers["Authorization"] = `Bearer ${current.token}`;
          }

          const res = await authFetch("/api/bookings", { headers });
          if (res.ok) {
            const dbBookings = await res.json();
            if (!Array.isArray(dbBookings)) return;

            // Only include bookings placed by this user as a customer
            const personalBookings = dbBookings.filter((b: any) => !b.customerId || b.customerId === current.id);

            const mappedBookings: BookingItem[] = personalBookings.map((b: any) => ({
              id: b.id,
              service: b.serviceName,
              provider: b.providerName || "Service Provider",
              providerId: b.providerId,
              date: `${b.date} at ${b.time}`,
              status: b.status || "Requested",
              rating: b.rating,
              reviewComment: b.reviewComment,
              createdAt: b.createdAt
            }));

            set((state) => {
              const latestCurrent = get().currentUser || current;
              const existingBookings = latestCurrent.bookings || [];
              if (
                existingBookings.length === mappedBookings.length &&
                JSON.stringify(existingBookings) === JSON.stringify(mappedBookings)
              ) {
                return state;
              }
              const updatedUser = { ...latestCurrent, bookings: mappedBookings };
              return {
                currentUser: updatedUser,
                usersList: state.usersList.map((u) => u.id === latestCurrent.id ? updatedUser : u)
              };
            });
          }
        } catch (_e) {
          // Ignore transient network errors during dev server compilation or restarts
        }
      },

      fetchUserAddresses: async () => {
        const current = get().currentUser;
        if (!current) return;

        try {
          const headers: Record<string, string> = { "x-user-id": current.id };
          if (current.token) {
            headers["Authorization"] = `Bearer ${current.token}`;
          }

          const res = await authFetch("/api/addresses", { headers });
          if (res.ok) {
            const addresses = await res.json();
            if (!Array.isArray(addresses)) return;

            set((state) => {
              const latestCurrent = get().currentUser || current;
              const existingAddresses = latestCurrent.addresses || [];
              if (
                existingAddresses.length === addresses.length &&
                JSON.stringify(existingAddresses) === JSON.stringify(addresses)
              ) {
                return state;
              }
              const updatedUser = { ...latestCurrent, addresses };
              return {
                currentUser: updatedUser,
                usersList: state.usersList.map((u) => u.id === latestCurrent.id ? updatedUser : u)
              };
            });
          }
        } catch (err) {
          console.error("Failed to fetch user addresses:", err);
        }
      },

      dismissTour: () => {
        const current = get().currentUser;
        if (!current) return;
        const updatedUser: AuthUser = { ...current, isFirstLogin: false };
        set((state) => ({
          currentUser: updatedUser,
          usersList: state.usersList.map((u) => u.id === current.id ? updatedUser : u)
        }));
      },

      restartTour: () => {
        const current = get().currentUser;
        if (!current) return;
        const updatedUser: AuthUser = { ...current, isFirstLogin: true };
        set((state) => ({
          currentUser: updatedUser,
          usersList: state.usersList.map((u) => u.id === current.id ? updatedUser : u)
        }));
      },

      checkSession: async () => {
        const requestEpoch = sessionEpoch;
        set({ isCheckingSession: true });
        try { activeCheckSessionController?.abort(); } catch {}
        const controller = new AbortController();
        activeCheckSessionController = controller;
        const timeoutId = setTimeout(() => {
          controller.abort();
        }, 8000);

        try {
          const res = await fetch("/api/auth/me", {
            method: "GET",
            credentials: "include",
            signal: controller.signal,
            headers: {
              "Cache-Control": "no-cache",
            }
          });
          if (requestEpoch !== sessionEpoch) {
            return get().currentUser;
          }
          if (res.ok) {
            const data = await res.json();
            if (requestEpoch !== sessionEpoch) {
              return get().currentUser;
            }
            if (data.success && data.user) {
              const currentToken = get().currentUser?.token || getStoredAuthToken() || undefined;
              const user: AuthUser = {
                bookings: [],
                addresses: [],
                ...data.user,
                token: currentToken
              };
              set({ currentUser: user });
              return user;
            }
          } else if (res.status === 401) {
            // Explicit unauthenticated signal: clear currentUser
            set({ currentUser: null, sessionChecked: true });
            return null;
          } else {
            // Transient server error (503, 500, etc.): do NOT log user out
            console.warn(`[useAuthStore] checkSession returned status ${res.status}: preserving existing user`);
            return get().currentUser;
          }
        } catch (e: unknown) {
          if (requestEpoch !== sessionEpoch) {
            return get().currentUser;
          }
          // Network error or timeout abort: do NOT log user out
          const isAbort = e instanceof Error && e.name === "AbortError";
          if (isAbort) {
            console.warn("[useAuthStore] checkSession timed out (network hang): preserving existing user");
          } else {
            console.warn("[useAuthStore] checkSession network error: preserving existing user", e);
          }
          return get().currentUser;
        } finally {
          clearTimeout(timeoutId);
          if (activeCheckSessionController === controller) {
            activeCheckSessionController = null;
          }
          set({ isCheckingSession: false, sessionChecked: true });
        }
        return null;
      },

      logout: async () => {
        sessionEpoch += 1;
        try { activeCheckSessionController?.abort(); } catch {}
        activeCheckSessionController = null;

        const currentToken = getStoredAuthToken();
        const currentUid = getStoredUserId();

        try {
          if (typeof window !== "undefined") {
            sessionStorage.setItem("belconnect_guest_mode_v1", "1");
            localStorage.removeItem("belconnect-provider-storage-v2");
            localStorage.removeItem("auth_token");
            localStorage.removeItem("belconnect_auth_token");
            localStorage.removeItem("cityconnect_token");
            localStorage.removeItem("cityconnect_auth_token");
            localStorage.removeItem("cityconnect_user_id");
            localStorage.removeItem("user_id");
            document.cookie = "auth_token=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT";
            document.cookie = "cityconnect_token=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT";
            try {
              disconnectChatSocket();
            } catch {}
          }
        } catch {}

        set({ currentUser: null, usersList: [], isCheckingSession: false, sessionChecked: true });

        if (typeof window !== "undefined") {
          detachPushSubscriptionOnLogout(currentToken).catch(() => {});
          try {
            nativeCallBridge.setAuthCredentials("", "").catch(() => {});
            if (currentToken && nativeCallBridge.isNative()) {
              nativeCallBridge.getDevicePushToken().then((devToken: string | null) => {
                fetch("/api/device/unregister", {
                  method: "POST",
                  headers: {
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${currentToken}`,
                    ...(currentUid ? { "x-user-id": currentUid } : {})
                  },
                  body: JSON.stringify({ token: devToken || undefined })
                }).catch(() => {});
              }).catch(() => {});
            }
          } catch {}

          // Await server session revocation before callers redirect/reload
          const logoutController = new AbortController();
          const logoutTimeout = setTimeout(() => logoutController.abort(), 4000);
          try {
            await fetch("/api/auth/logout", {
              method: "POST",
              credentials: "include",
              signal: logoutController.signal
            });
          } catch {
          } finally {
            clearTimeout(logoutTimeout);
          }
        }
      }
    }),
    {
      name: "belconnect-auth-store",
      storage: createJSONStorage(() => localStorage),
      partialize: (state) => {
        if (!state.currentUser) {
          return { currentUser: null };
        }
        const isNative = typeof window !== "undefined" && nativeCallBridge.isNative();
        if (isNative) {
          return { currentUser: state.currentUser };
        }
        // On web/PWA, omit bearer token from localStorage persistence (rely on HTTP-only session cookie)
        const { token: _omittedToken, ...safeUser } = state.currentUser;
        return { currentUser: safeUser };
      },
      onRehydrateStorage: () => (rehydratedState) => {
        if (!rehydratedState) return;
        // Scrub legacy persisted usersList and web tokens on upgrade from older versions
        rehydratedState.usersList = [];
        const isNative = typeof window !== "undefined" && nativeCallBridge.isNative();
        if (!isNative && rehydratedState.currentUser && "token" in rehydratedState.currentUser) {
          const { token: _omittedToken, ...safeUser } = rehydratedState.currentUser;
          rehydratedState.currentUser = safeUser as AuthUser;
          try {
            if (typeof window !== "undefined") {
              localStorage.setItem(
                "belconnect-auth-store",
                JSON.stringify({ state: { currentUser: safeUser }, version: 0 })
              );
            }
          } catch {}
        }
      }
    }
  )
);

export function getStoredAuthToken(): string | null {
  const authUser = useAuthStore.getState().currentUser;
  if (authUser?.token && typeof authUser.token === "string" && authUser.token !== "undefined" && authUser.token !== "null" && authUser.token.trim().length > 10) {
    return authUser.token.trim();
  }
  if (typeof window !== "undefined") {
    // 1. Check direct keys
    const keys = ["cityconnect_auth_token", "cityconnect_token", "auth_token"];
    for (const key of keys) {
      const val = localStorage.getItem(key);
      if (val && typeof val === "string" && val !== "undefined" && val !== "null" && val.trim().length > 10) {
        return val.trim();
      }
    }
    // 2. Check JSON store
    try {
      const rawStore = localStorage.getItem("belconnect-auth-store");
      if (rawStore) {
        const parsed = JSON.parse(rawStore);
        const storeToken = parsed?.state?.currentUser?.token;
        if (storeToken && typeof storeToken === "string" && storeToken.trim().length > 10) {
          return storeToken.trim();
        }
      }
    } catch {}
    // 3. Check cookie
    try {
      const match = document.cookie.match(/(?:^|;\s*)auth_token=([^;]+)/);
      if (match && match[1] && match[1] !== "undefined" && match[1] !== "null" && match[1].trim().length > 10) {
        return decodeURIComponent(match[1].trim());
      }
    } catch {}
  }
  return null;
}

export function getStoredUserId(): string | null {
  const authUser = useAuthStore.getState().currentUser;
  if (authUser?.id) return authUser.id;
  if (typeof window !== "undefined") {
    // 1. Direct keys
    const directId = localStorage.getItem("cityconnect_user_id") || localStorage.getItem("user_id");
    if (directId) return directId;
    // 2. JSON store
    try {
      const rawStore = localStorage.getItem("belconnect-auth-store");
      if (rawStore) {
        const parsed = JSON.parse(rawStore);
        const storeId = parsed?.state?.currentUser?.id;
        if (storeId) return storeId;
      }
    } catch {}
  }
  return null;
}


// Global listener for central auth:expired event (PART 2)
if (typeof window !== "undefined") {
  window.addEventListener("auth:expired", () => {
    try {
      const path = window.location.pathname.toLowerCase();
      // NEVER clear authentication state or force redirect if user is on /login, /auth, or /register
      if (path.startsWith("/login") || path.startsWith("/auth") || path.startsWith("/register")) {
        return;
      }

      const store = useAuthStore.getState();
      if (store.currentUser) {
        console.warn("[AUTH] Session expired. Clearing authenticated state and redirecting.");
        store.logout();
        window.location.href = `/login?expired=1&returnTo=${encodeURIComponent(window.location.pathname)}`;
      }
    } catch (e) {
      console.error("[AUTH] Error handling auth:expired:", e);
    }
  });
}
