import type { Locale } from "@/lib/i18n";

export interface ServiceArea {
  id: number;
  slug: string;
  name_en: string;
  name_hi: string;
  name_kn: string;
  name_mr: string;
  sort_order: number;
}

export const AREA_STORAGE_KEY = "belconnect_selected_area_v1";
export const PROVIDER_AREA_PROMPT_DISMISSED_KEY_PREFIX = "belconnect_provider_area_prompt_dismissed_v1_";

const DEFAULT_BELAGAVI_AREAS: ServiceArea[] = [
  { id: 1, slug: "tilakwadi", name_en: "Tilakwadi", name_hi: "तिलकवाड़ी", name_kn: "ತಿಲಕವಾಡಿ", name_mr: "टिळकवाडी", sort_order: 1 },
  { id: 2, slug: "shahapur", name_en: "Shahapur", name_hi: "शाहपुर", name_kn: "ಶಹಾಪುರ", name_mr: "शहापूर", sort_order: 2 },
  { id: 3, slug: "camp", name_en: "Camp", name_hi: "कैंप", name_kn: "ಕ್ಯಾಂಪ್", name_mr: "कॅम्प", sort_order: 3 },
  { id: 4, slug: "vadgaon", name_en: "Vadgaon", name_hi: "वडगांव", name_kn: "ವಡಗಾಂವ್", name_mr: "वडगाव", sort_order: 4 },
  { id: 5, slug: "angol", name_en: "Angol", name_hi: "अंगोल", name_kn: "ಅಂಗೋಲ್", name_mr: "अंगोळ", sort_order: 5 },
  { id: 6, slug: "mahantesh-nagar", name_en: "Mahantesh Nagar", name_hi: "महांतेश नगर", name_kn: "ಮಹಾಂತೇಶ ನಗರ", name_mr: "महांतेश नगर", sort_order: 6 }
];

let cachedAreas: ServiceArea[] | null = null;
let inflightAreasPromise: Promise<ServiceArea[]> | null = null;

export async function fetchActiveAreas(): Promise<ServiceArea[]> {
  if (cachedAreas) return cachedAreas;
  if (inflightAreasPromise) return inflightAreasPromise;

  inflightAreasPromise = fetch("/api/areas")
    .then(async (res) => {
      if (!res.ok) return DEFAULT_BELAGAVI_AREAS;
      const data = await res.json();
      const areas = Array.isArray(data?.areas) ? (data.areas as ServiceArea[]) : [];
      if (areas.length > 0) {
        cachedAreas = areas;
        return areas;
      }
      return DEFAULT_BELAGAVI_AREAS;
    })
    .catch(() => DEFAULT_BELAGAVI_AREAS)
    .finally(() => {
      inflightAreasPromise = null;
    });

  return inflightAreasPromise;
}

export function readStoredAreaSlug(): string {
  if (typeof window === "undefined") return "";
  try {
    const val = window.localStorage.getItem(AREA_STORAGE_KEY);
    return val ? val.trim().toLowerCase() : "";
  } catch {
    return "";
  }
}

export function writeStoredAreaSlug(slug: string): void {
  if (typeof window === "undefined") return;
  try {
    const normalized = slug.trim().toLowerCase();
    if (!normalized || normalized === "all") {
      window.localStorage.removeItem(AREA_STORAGE_KEY);
    } else {
      window.localStorage.setItem(AREA_STORAGE_KEY, normalized);
    }
  } catch {
    // Ignore storage errors in private browsing
  }
}

export function getLocalizedAreaName(area: ServiceArea, locale: Locale): string {
  switch (locale) {
    case "kn":
      return area.name_kn || area.name_en;
    case "hi":
      return area.name_hi || area.name_en;
    case "mr":
      return area.name_mr || area.name_en;
    case "en":
    default:
      return area.name_en;
  }
}

export function findAreaBySlug(areas: ServiceArea[], slug: string): ServiceArea | undefined {
  const normalized = slug.trim().toLowerCase();
  if (!normalized) return undefined;
  return areas.find((a) => a.slug === normalized);
}

export function buildAreaHref(path: string, areaSlug: string): string {
  const normalized = areaSlug.trim().toLowerCase();
  if (!normalized || normalized === "all") return path;
  const separator = path.includes("?") ? "&" : "?";
  return `${path}${separator}area=${encodeURIComponent(normalized)}`;
}

/**
 * Best-effort address-to-area matcher using locality/address text and known Belagavi pincodes.
 * Areas do not have polygon/coordinate boundaries yet, so this is a soft heuristic only.
 */
const BELAGAVI_PINCODE_TO_AREA: Record<string, string> = {
  "590006": "tilakwadi",
  "590003": "shahapur",
  "590001": "camp",
  "590005": "vadgaon",
  "590008": "angol",
  "590016": "mahantesh-nagar"
};

export function matchAddressToAreaSlug(
  input: { address?: string; locality?: string; pincode?: string },
  areas: ServiceArea[]
): string | null {
  const text = `${input.locality || ""} ${input.address || ""}`.toLowerCase();
  if (text.trim()) {
    for (const area of areas) {
      const enLower = area.name_en.toLowerCase();
      const slugSpace = area.slug.replace(/-/g, " ");
      if (text.includes(enLower) || text.includes(slugSpace) || text.includes(area.slug)) {
        return area.slug;
      }
    }
  }

  const pinMatch = (input.pincode || input.address || "").match(/\b(590\d{3})\b/);
  if (pinMatch) {
    const mapped = BELAGAVI_PINCODE_TO_AREA[pinMatch[1]];
    if (mapped && areas.some((a) => a.slug === mapped)) {
      return mapped;
    }
  }

  return null;
}

export function formatProviderAreaLabel(
  servesAllAreas: boolean | undefined,
  areaSlugs: string[] | undefined,
  areas: ServiceArea[],
  locale: Locale,
  t: (key: string, params?: Record<string, string | number>) => string
): string {
  if (servesAllAreas || !areaSlugs || areaSlugs.length === 0) {
    const fallback = t("areaDiscovery.servesAllBelagavi");
    return fallback !== "areaDiscovery.servesAllBelagavi" ? fallback : "Serves all Belagavi";
  }

  const localizedNames = areaSlugs
    .map((slug) => {
      const found = findAreaBySlug(areas, slug);
      return found ? getLocalizedAreaName(found, locale) : slug;
    })
    .slice(0, 3);

  const labelText = localizedNames.join(", ") + (areaSlugs.length > 3 ? ` +${areaSlugs.length - 3}` : "");
  const tpl = t("areaDiscovery.servesArea", { area: labelText });
  return tpl !== "areaDiscovery.servesArea" ? tpl : `Serves ${labelText}`;
}
