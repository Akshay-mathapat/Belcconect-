export const CLARITY_CONSENT_STORAGE_KEY = "belconnect_analytics_consent";

export type AnalyticsConsentStatus = "granted" | "denied" | null;

const EXACT_PUBLIC_ROUTES = new Set<string>([
  "/",
  "/about",
  "/services",
  "/blog",
  "/careers",
  "/help",
]);

const PREFIX_PUBLIC_ROUTES = [
  "/services/",
  "/blog/",
  "/careers/",
  "/help/",
] as const;

/**
 * Normalizes a pathname (strips trailing slash except root) and checks
 * whether it belongs to the reviewed public allowlist for Microsoft Clarity.
 * All auth, account, booking, payment, provider, admin, eKYC, and feedback
 * routes are excluded by default.
 */
export function isApprovedClarityRoute(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const cleanPath = pathname.split("?")[0].split("#")[0];
  const normalized = cleanPath.length > 1 ? cleanPath.replace(/\/+$/, "") : cleanPath;

  if (EXACT_PUBLIC_ROUTES.has(normalized)) {
    return true;
  }

  return PREFIX_PUBLIC_ROUTES.some((prefix) => normalized.startsWith(prefix));
}

/**
 * Returns the configured Clarity project ID from the public environment variable.
 */
export function getClarityProjectId(): string {
  return (process.env.NEXT_PUBLIC_CLARITY_PROJECT_ID || "").trim();
}

/**
 * Analytics is enabled only when NEXT_PUBLIC_CLARITY_ENABLED === "true"
 * and a valid NEXT_PUBLIC_CLARITY_PROJECT_ID is configured.
 * Remains disabled in local development unless explicitly enabled.
 */
export function isClarityConfigEnabled(): boolean {
  const enabledFlag = (process.env.NEXT_PUBLIC_CLARITY_ENABLED || "").trim().toLowerCase();
  return enabledFlag === "true" && getClarityProjectId().length > 0;
}

const CLARITY_COOKIE_NAMES = [
  "_clck",
  "_clsk",
  "CLID",
  "ANONCHK",
  "MR",
  "MUID",
  "SM",
];

/**
 * Clears Microsoft Clarity cookies on consent withdrawal or route isolation.
 */
export function clearClarityCookies(): void {
  if (typeof document === "undefined") return;
  const hostname = window.location.hostname;
  const parts = hostname.split(".");
  const domains: string[] = [""];

  if (hostname) {
    domains.push(hostname);
    if (parts.length >= 2) {
      domains.push(`.${parts.slice(-2).join(".")}`);
    }
  }

  for (const name of CLARITY_COOKIE_NAMES) {
    for (const domain of domains) {
      const domainAttr = domain ? `; domain=${domain}` : "";
      document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${domainAttr}; SameSite=Lax`;
    }
  }
}

declare global {
  interface Window {
    clarity?: ((command: string, ...args: unknown[]) => void) & { q?: unknown[] };
    __belconnectClarityInitialized?: boolean;
  }
}

/**
 * Stops an active Clarity recording/consent state and clears Clarity cookies.
 */
export function stopClaritySession(): void {
  if (typeof window === "undefined") return;

  try {
    if (typeof window.clarity === "function") {
      window.clarity("consent", false);
      window.clarity("stop");
    }
  } catch {
    // Ignore errors if Clarity has not finished loading
  }

  clearClarityCookies();
}
