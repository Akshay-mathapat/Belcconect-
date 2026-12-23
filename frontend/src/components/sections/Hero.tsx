"use client";

import { useState, useRef, useEffect } from "react";
import { motion } from "framer-motion";
import { 
  MapPin, 
  Search, 
  ChevronDown, 
  ArrowRight
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { SERVICE_CATEGORIES, SERVICE_TAXONOMY } from "@/constants/site";
import { getCategoryIcon } from "@/constants/categoryIcons";
import { useTranslation } from "@/lib/i18n";
import {
  buildAreaHref,
  fetchActiveAreas,
  findAreaBySlug,
  getLocalizedAreaName,
  matchAddressToAreaSlug,
  readStoredAreaSlug,
  writeStoredAreaSlug,
  type ServiceArea
} from "@/lib/areas";
import { requestCurrentBrowserLocation } from "@/lib/locationGate";

export function Hero() {
  const { t, locale } = useTranslation();
  const [areas, setAreas] = useState<ServiceArea[]>([]);
  const [selectedAreaSlug, setSelectedAreaSlug] = useState<string>("");
  const [locatingArea, setLocatingArea] = useState(false);
  const [areaLocationError, setAreaLocationError] = useState<string | null>(null);

  const handleUseCurrentArea = async () => {
    setLocatingArea(true);
    setAreaLocationError(null);
    try {
      const res = await requestCurrentBrowserLocation();
      if (!res.ok || typeof res.latitude !== "number" || typeof res.longitude !== "number") {
        setAreaLocationError(res.message || "Could not detect current location.");
        return;
      }
      let matched = "";
      try {
        const geoRes = await fetch(
          `/api/location/reverse-geocode?lat=${encodeURIComponent(res.latitude)}&lng=${encodeURIComponent(res.longitude)}`
        );
        if (geoRes.ok) {
          const geoData = await geoRes.json();
          matched =
            matchAddressToAreaSlug(
              {
                address: geoData?.formattedAddress,
                locality: geoData?.locality,
                pincode: geoData?.pincode
              },
              areas
            ) || "";
        }
      } catch {}
      handleSelectArea(matched);
    } finally {
      setLocatingArea(false);
    }
  };
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [selectedSection, setSelectedSection] = useState<string>("all");
  const [areaDropdownOpen, setAreaDropdownOpen] = useState<boolean>(false);
  const [categoryCounts, setCategoryCounts] = useState<Record<string, number>>({});
  const dropdownRef = useRef<HTMLDivElement>(null);
  const router = useRouter();

  useEffect(() => {
    setSelectedAreaSlug(readStoredAreaSlug());
    fetchActiveAreas().then((loaded) => {
      if (loaded.length > 0) {
        setAreas(loaded);
      }
    });
  }, []);

  useEffect(() => {
    const url = selectedAreaSlug
      ? `/api/services/counts?area=${encodeURIComponent(selectedAreaSlug)}`
      : "/api/services/counts";
    fetch(url)
      .then((r) => (r.ok ? r.json() : { counts: {} }))
      .then((data) => {
        if (data && typeof data.counts === "object") {
          setCategoryCounts(data.counts);
        }
      })
      .catch(() => {});
  }, [selectedAreaSlug]);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setAreaDropdownOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setAreaDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const handleSelectArea = (slug: string) => {
    setSelectedAreaSlug(slug);
    writeStoredAreaSlug(slug);
    setAreaDropdownOpen(false);
  };

  const selectedAreaObj = findAreaBySlug(areas, selectedAreaSlug);
  const allAreasLabel = t("areaDiscovery.allBelagavi") !== "areaDiscovery.allBelagavi"
    ? t("areaDiscovery.allBelagavi")
    : t("common.allAreas");
  const selectedAreaLabel = selectedAreaObj ? getLocalizedAreaName(selectedAreaObj, locale) : allAreasLabel;

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const basePath = searchQuery.trim()
      ? `/services?q=${encodeURIComponent(searchQuery)}`
      : "/services";
    router.push(buildAreaHref(basePath, selectedAreaSlug));
  };

  return (
    <section className="relative overflow-hidden bg-background py-10 lg:py-16 border-b border-border/60">
      {/* Background radial gradient overlay */}
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_50%_0%,_rgba(37,99,235,0.06),_transparent_50%)] pointer-events-none" />

      <div className="relative mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        
        {/* Headline — Direct user action prompt like OLX */}
        <div className="text-center max-w-3xl mx-auto mb-8 sm:mb-10">
          <h1 className="text-3xl sm:text-4xl lg:text-5xl font-heading font-extrabold tracking-tight text-foreground">
            {t("hero.title")}
          </h1>
          <p className="mt-3 text-base sm:text-lg text-muted-foreground">
            {t("hero.subtitle")}
          </p>
        </div>

        {/* OLX-Style Search & Location Control Box */}
        <div className="max-w-4xl mx-auto mb-12 sm:mb-16">
          <form 
            role="search"
            aria-label="Find local services in Belagavi"
            data-tour="customer-search"
            onSubmit={handleSearch}
            className="flex flex-col sm:flex-row items-stretch gap-2 p-2 rounded-2xl sm:rounded-full bg-card border-2 border-primary/20 shadow-xl shadow-primary/5 hover:border-primary/40 transition-all"
            suppressHydrationWarning
          >
            {/* Location Filter Dropdown (OLX Style) */}
            <div ref={dropdownRef} className="relative min-w-[180px] sm:min-w-[200px] flex-shrink-0">
              <button
                type="button"
                data-testid="hero-area-trigger"
                aria-haspopup="listbox"
                aria-expanded={areaDropdownOpen}
                aria-label={`${t("common.selectLocation")}: ${selectedAreaLabel}`}
                onClick={() => setAreaDropdownOpen(!areaDropdownOpen)}
                className="w-full min-h-[44px] flex items-center justify-between gap-2.5 px-4 py-3 text-left text-sm font-semibold text-foreground bg-muted/50 sm:bg-transparent rounded-xl sm:rounded-full hover:bg-muted/80 transition-colors"
                suppressHydrationWarning
              >
                <div className="flex items-center gap-2 min-w-0">
                  <MapPin className="h-4 w-4 text-primary flex-shrink-0" />
                  <span className="truncate">{selectedAreaLabel}</span>
                </div>
                <ChevronDown className={`h-4 w-4 text-muted-foreground flex-shrink-0 transition-transform ${areaDropdownOpen ? "rotate-180" : ""}`} />
              </button>

              {/* Area Dropdown Menu */}
              {areaDropdownOpen && (
                <div
                  role="listbox"
                  aria-label={`${t("common.selectLocation")}: ${selectedAreaLabel}`}
                  className="absolute top-[calc(100%+0.5rem)] left-0 w-64 max-w-[calc(100vw-2rem)] rounded-2xl border border-border bg-card p-2 shadow-2xl z-50"
                >
                  <button
                    type="button"
                    onClick={handleUseCurrentArea}
                    disabled={locatingArea}
                    className="w-full min-h-[40px] mb-1.5 flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-bold text-blue-600 dark:text-blue-400 bg-blue-500/10 hover:bg-blue-500/20 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <MapPin className="h-3.5 w-3.5 shrink-0" />
                    <span>{locatingArea ? "Detecting location..." : "Use Current Location"}</span>
                  </button>
                  {areaLocationError && (
                    <p className="px-3 pb-1.5 text-[11px] text-amber-600 dark:text-amber-400 leading-snug">
                      {areaLocationError}
                    </p>
                  )}
                  <p className="px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-muted-foreground">{t("common.selectLocation")}</p>
                  <button
                    type="button"
                    role="option"
                    aria-selected={!selectedAreaSlug}
                    onClick={() => handleSelectArea("")}
                    className={`w-full min-h-[44px] text-left px-3 py-2 rounded-xl text-sm font-medium transition-colors ${
                      !selectedAreaSlug ? "bg-primary/10 text-primary font-semibold" : "text-foreground hover:bg-muted"
                    }`}
                    suppressHydrationWarning
                  >
                    {allAreasLabel}
                  </button>
                  {areas.map((area) => (
                    <button
                      key={area.slug}
                      type="button"
                      role="option"
                      aria-selected={selectedAreaSlug === area.slug}
                      onClick={() => handleSelectArea(area.slug)}
                      className={`w-full min-h-[44px] text-left px-3 py-2 rounded-xl text-sm font-medium transition-colors ${
                        selectedAreaSlug === area.slug ? "bg-primary/10 text-primary font-semibold" : "text-foreground hover:bg-muted"
                      }`}
                      suppressHydrationWarning
                    >
                      {getLocalizedAreaName(area, locale)}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Divider */}
            <div className="hidden sm:block w-px bg-border my-2" />

            {/* Main Hero Input */}
            <div className="relative flex-1 flex items-center">
              <Search className="absolute left-3.5 h-4 w-4 text-muted-foreground" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t("hero.searchPlaceholder") !== "hero.searchPlaceholder" ? t("hero.searchPlaceholder") : t("common.searchPlaceholder")}
                className="w-full bg-transparent pl-10 pr-4 py-3 text-sm text-foreground placeholder-muted-foreground/70 focus:outline-none"
                suppressHydrationWarning
              />
            </div>

            {/* Submit Button */}
            <button
              type="submit"
              className="flex items-center justify-center gap-2 rounded-xl sm:rounded-full bg-[#1D4ED8] hover:bg-blue-700 px-8 py-3 text-sm font-bold text-white shadow-md transition-all flex-shrink-0 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              suppressHydrationWarning
            >
              <Search className="h-4 w-4" />
              <span>{t("nav.searchButton")}</span>
            </button>
          </form>
        </div>

        {/* OLX-Style Category Tiles Grid — Immediate visual orientation */}
        <div data-tour="browse-services">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
            <div>
              <h2 className="text-xl font-heading font-bold text-foreground">{t("nav.browseAllCategories")}</h2>
              <p className="text-sm text-muted-foreground mt-0.5">Explore 33+ verified home & personal services across Belagavi</p>
            </div>
            <Link 
              href={buildAreaHref("/services", selectedAreaSlug)} 
              className="text-sm font-semibold text-primary hover:underline flex items-center gap-1 self-start sm:self-auto min-h-[44px]"
            >
              {t("nav.viewAll")} ({SERVICE_CATEGORIES.length}) <ArrowRight className="h-4 w-4" />
            </Link>
          </div>

          {/* Category Group Filter Pills */}
          <div className="flex items-center gap-2 overflow-x-auto pb-3 mb-6 scrollbar-hide">
            <button
              type="button"
              onClick={() => setSelectedSection("all")}
              className={`px-4 py-2 rounded-full text-xs sm:text-sm font-semibold transition-all whitespace-nowrap flex-shrink-0 ${
                selectedSection === "all"
                  ? "bg-[#1D4ED8] text-white shadow-md shadow-blue-700/20"
                  : "bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground"
              }`}
            >
              All Services ({SERVICE_CATEGORIES.length})
            </button>
            {SERVICE_TAXONOMY.map((tax) => {
              const count = tax.items[0]?.services?.length || 0;
              const isActive = selectedSection === tax.section;
              return (
                <button
                  key={tax.section}
                  type="button"
                  onClick={() => setSelectedSection(tax.section)}
                  className={`px-4 py-2 rounded-full text-xs sm:text-sm font-semibold transition-all whitespace-nowrap flex-shrink-0 ${
                    isActive
                      ? "bg-[#1D4ED8] text-white shadow-md shadow-blue-700/20"
                      : "bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground"
                  }`}
                >
                  {tax.section} ({count})
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-3 sm:gap-4">
            {SERVICE_CATEGORIES.filter((category) => {
              if (selectedSection === "all") return true;
              const targetTax = SERVICE_TAXONOMY.find((t) => t.section === selectedSection);
              return (targetTax?.items[0]?.services as readonly string[] | undefined)?.includes(category.id);
            }).map((category, index) => {
              const IconComponent = getCategoryIcon(category.icon);
              const catName = t("categories." + category.id) !== ("categories." + category.id) ? t("categories." + category.id) : (t(category.i18nKey) !== category.i18nKey ? t(category.i18nKey) : category.name);

              return (
                <motion.div
                  key={category.id}
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.25, delay: Math.min(index * 0.02, 0.3) }}
                >
                  <Link
                    href={buildAreaHref(`/services/${category.id}`, selectedAreaSlug)}
                    data-tour-category={category.id}
                    className="group relative flex flex-col items-center justify-center p-4 rounded-2xl border border-border bg-card hover:border-primary hover:shadow-lg hover:shadow-primary/5 transition-all duration-200 text-center h-full min-h-[104px] focus:outline-hidden focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
                  >
                    {(categoryCounts[category.id] || 0) > 0 && (
                      <span className="absolute top-2 right-2 inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                        {categoryCounts[category.id]} {categoryCounts[category.id] === 1 ? "Pro" : "Pros"}
                      </span>
                    )}
                    <div className={`w-12 h-12 rounded-2xl bg-gradient-to-br ${category.gradient} flex items-center justify-center mb-3 group-hover:scale-110 transition-transform shadow-xs`}>
                      <IconComponent className={`h-6 w-6 ${category.iconColor}`} />
                    </div>
                    <span className="text-xs sm:text-sm font-bold text-foreground group-hover:text-primary transition-colors line-clamp-1">
                      {catName}
                    </span>
                  </Link>
                </motion.div>
              );
            })}
          </div>
        </div>

      </div>
    </section>
  );
}
