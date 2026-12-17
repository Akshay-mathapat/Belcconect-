"use client";

import Footer from "@/components/sections/Footer";
import { motion } from "framer-motion";
import { Search, ChevronRight, MapPin } from "lucide-react";
import Link from "next/link";
import { useState, useEffect, useRef, Suspense } from "react";
import { useSearchParams, useRouter } from "next/navigation";
import { SERVICE_CATEGORIES, SERVICE_TAXONOMY } from "@/constants/site";
import { getCategoryIcon } from "@/constants/categoryIcons";
import { useTranslation } from "@/lib/i18n";
import { AreaSelector } from "@/components/common/AreaSelector";
import {
  buildAreaHref,
  fetchActiveAreas,
  findAreaBySlug,
  formatProviderAreaLabel,
  getLocalizedAreaName,
  readStoredAreaSlug,
  writeStoredAreaSlug,
  type ServiceArea
} from "@/lib/areas";

function ServicesContent() {
  const { locale, t } = useTranslation();
  const searchParams = useSearchParams();
  const router = useRouter();
  const initialQuery = searchParams.get("q") || "";
  const urlArea = (searchParams.get("area") || "").trim().toLowerCase();
  const [searchQuery, setSearchQuery] = useState(initialQuery);
  const [areas, setAreas] = useState<ServiceArea[]>([]);
  const [selectedAreaSlug, setSelectedAreaSlug] = useState<string>(urlArea);
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [categoryCounts, setCategoryCounts] = useState<Record<string, number>>({});
  const [isLoading, setIsLoading] = useState(false);
  const loggedZeroRef = useRef<string>("");

  useEffect(() => {
    fetchActiveAreas().then((loaded) => {
      if (loaded.length > 0) setAreas(loaded);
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
    if (urlArea) {
      setSelectedAreaSlug(urlArea);
      writeStoredAreaSlug(urlArea);
    } else {
      const stored = readStoredAreaSlug();
      if (stored) {
        setSelectedAreaSlug(stored);
        const nextParams = new URLSearchParams(searchParams.toString());
        nextParams.set("area", stored);
        router.replace(`/services?${nextParams.toString()}`, { scroll: false });
      } else {
        setSelectedAreaSlug("");
      }
    }
  }, [urlArea, searchParams, router]);

  const handleAreaChange = (newSlug: string) => {
    setSelectedAreaSlug(newSlug);
    writeStoredAreaSlug(newSlug);
    const nextParams = new URLSearchParams(searchParams.toString());
    if (newSlug) {
      nextParams.set("area", newSlug);
    } else {
      nextParams.delete("area");
    }
    const qs = nextParams.toString();
    router.replace(qs ? `/services?${qs}` : "/services", { scroll: false });
  };

  useEffect(() => {
    const queryFromUrl = searchParams.get("q");
    if (queryFromUrl !== null) {
      setSearchQuery(queryFromUrl);
    }
  }, [searchParams]);

  useEffect(() => {
    if (!searchQuery.trim()) {
      setSearchResults([]);
      return;
    }
    const delayDebounce = setTimeout(async () => {
      setIsLoading(true);
      try {
        const params = new URLSearchParams({ query: searchQuery });
        if (selectedAreaSlug) params.set("area", selectedAreaSlug);
        const res = await fetch(`/api/services?${params.toString()}`);
        if (res.ok) {
          const data = await res.json();
          const items = Array.isArray(data) ? data : [];
          setSearchResults(items);
          if (items.length === 0 && selectedAreaSlug) {
            const logKey = `${selectedAreaSlug}::search`;
            if (loggedZeroRef.current !== logKey) {
              loggedZeroRef.current = logKey;
              fetch("/api/areas/zero-results", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ areaSlug: selectedAreaSlug, category: "" })
              }).catch(() => {});
            }
          }
        }
      } catch (e) {
        console.error("Failed to search services:", e);
      } finally {
        setIsLoading(false);
      }
    }, 300); // 300ms debounce
    return () => clearTimeout(delayDebounce);
  }, [searchQuery, selectedAreaSlug]);

  const filteredCategories = SERVICE_CATEGORIES.filter(cat =>
    cat.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    cat.description.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <main className="min-h-screen bg-muted/10 text-foreground flex flex-col">
      <div className="flex-1 pt-8 pb-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">

          {/* Header & Search */}
          <div className="mb-12 text-center max-w-3xl mx-auto">
            <motion.h1
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              className="text-4xl sm:text-5xl font-heading font-bold tracking-tight text-foreground mb-4"
            >
              All Services
            </motion.h1>
            <motion.p
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.1 }}
              className="text-lg text-muted-foreground mb-8"
            >
              Find the perfect professional for your home, business, or personal needs in Belagavi.
            </motion.p>

            <motion.div
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.2 }}
              className="flex flex-col sm:flex-row items-stretch gap-3 max-w-2xl mx-auto"
            >
              <AreaSelector
                areas={areas}
                selectedAreaSlug={selectedAreaSlug}
                onChange={handleAreaChange}
                className="sm:w-56 flex-shrink-0"
              />
              <div className="relative flex-1">
                <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
                  <Search className="h-5 w-5 text-muted-foreground" />
                </div>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="block w-full min-h-[44px] pl-11 pr-4 py-3.5 border border-border rounded-full bg-card focus:bg-background focus:ring-2 focus:ring-primary focus:border-transparent transition-all sm:text-base text-foreground placeholder-muted-foreground shadow-sm"
                  placeholder="Search for 'AC repair', 'Cleaning', etc."
                  suppressHydrationWarning
                />
              </div>
            </motion.div>
          </div>

          {/* Categories Grid */}
          {searchQuery ? (
            <div className="space-y-10">
              {/* Database search results */}
              <div>
                <h2 className="text-xl sm:text-2xl font-heading font-bold text-foreground mb-6 flex items-center gap-2">
                  <span>Matched Professionals & Services</span>
                  <span className="text-sm font-normal text-muted-foreground">({searchResults.length} found)</span>
                </h2>

                {isLoading ? (
                  <div className="flex justify-center py-12">
                    <div className="animate-spin rounded-full h-8 w-8 border-t-2 border-b-2 border-primary"></div>
                  </div>
                ) : searchResults.length > 0 ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {searchResults.map((srv, index) => (
                      <motion.div
                        key={srv.id}
                        initial={{ opacity: 0, y: 15 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ delay: index * 0.05 }}
                        className="rounded-[1.5rem] border border-border bg-card p-6 shadow-sm flex flex-col justify-between hover:shadow-md hover:border-primary/20 transition-all"
                      >
                        <div>
                          <div className="flex items-center gap-3 mb-4">
                            <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center text-primary font-bold">
                              {srv.providerName ? srv.providerName[0] : "P"}
                            </div>
                            <div>
                              <h4 className="font-semibold text-foreground">{srv.providerName || "Professional"}</h4>
                              <span className="inline-block text-xs font-semibold px-2.5 py-0.5 rounded-full bg-primary/10 text-primary">
                                {srv.category}
                              </span>
                            </div>
                          </div>

                          <h3 className="text-lg font-bold text-foreground mb-1">{srv.name}</h3>
                          <p className="text-xs font-medium text-muted-foreground flex items-center gap-1 mb-2">
                            <MapPin className="h-3.5 w-3.5 text-primary flex-shrink-0" />
                            <span>{formatProviderAreaLabel(srv.servesAllAreas, srv.areaSlugs, areas, locale, t)}</span>
                          </p>
                          <p className="text-sm text-muted-foreground line-clamp-2 mb-4">{srv.description}</p>
                        </div>

                        <div className="mt-4 pt-4 border-t border-border flex items-center justify-between">
                          <div>
                            <span className="text-xs text-muted-foreground block font-medium">Pricing Model</span>
                            <span className="text-sm font-bold text-emerald-600 dark:text-emerald-400">Mutual Pricing</span>
                          </div>
                          <Link
                            href={`/book?pro=${srv.providerId}&service=${encodeURIComponent(srv.name)}&proName=${encodeURIComponent(srv.providerName || "")}`}
                            className="inline-flex items-center justify-center rounded-xl bg-primary text-primary-foreground font-semibold px-4 py-2 text-sm hover:bg-primary/95 shadow-sm transition-colors min-h-[44px]"
                          >
                            Book Now
                          </Link>
                        </div>
                      </motion.div>
                    ))}
                  </div>
                ) : selectedAreaSlug ? (
                  <div className="rounded-2xl border border-border bg-card p-6 text-center space-y-3">
                    <p className="text-base font-bold text-foreground">
                      {(() => {
                        const areaObj = findAreaBySlug(areas, selectedAreaSlug);
                        const areaName = areaObj ? getLocalizedAreaName(areaObj, locale) : selectedAreaSlug;
                        const tpl = t("areaDiscovery.noProvidersInArea", { area: areaName });
                        return tpl !== "areaDiscovery.noProvidersInArea" ? tpl : `No providers in ${areaName} yet`;
                      })()}
                    </p>
                    <button
                      type="button"
                      onClick={() => handleAreaChange("")}
                      className="inline-flex items-center justify-center rounded-xl bg-primary px-4 py-2.5 text-sm font-semibold text-primary-foreground hover:bg-primary/90 min-h-[44px]"
                    >
                      {t("areaDiscovery.showAllBelagavi") !== "areaDiscovery.showAllBelagavi" ? t("areaDiscovery.showAllBelagavi") : "Show all Belagavi"}
                    </button>
                  </div>
                ) : (
                  <p className="text-muted-foreground text-sm">No custom professionals matched your exact search query. Browse matching categories below.</p>
                )}
              </div>

              {/* Category Search Results */}
              <div className="pt-6 border-t border-border">
                <h2 className="text-xl sm:text-2xl font-heading font-bold text-foreground mb-6">Matching Categories</h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
                  {filteredCategories.length > 0 ? (
                    filteredCategories.map((category, index) => (
                      <motion.div
                        key={category.id}
                        initial={{ opacity: 0, scale: 0.95 }}
                        animate={{ opacity: 1, scale: 1 }}
                        transition={{ duration: 0.4, delay: index * 0.05 }}
                      >
                        <Link href={buildAreaHref(`/services/${category.id}`, selectedAreaSlug)} className="group block h-full">
                          <div className="rounded-[1.5rem] border border-border bg-card p-6 h-full transition-all duration-300 hover:shadow-xl hover:-translate-y-1 hover:border-primary/30 flex flex-col">
                            <div className="flex items-start justify-between mb-4">
                              <div className={`w-14 h-14 rounded-2xl bg-gradient-to-br ${category.gradient} flex items-center justify-center transition-transform group-hover:scale-110`}>
                                {(() => {
                                  const IconComponent = getCategoryIcon(category.icon);
                                  return <IconComponent className={`h-7 w-7 ${category.iconColor}`} />;
                                })()}
                              </div>
                            </div>
                            <h3 className="text-xl font-semibold text-foreground mb-2 group-hover:text-primary transition-colors">{category.name}</h3>
                            <p className="text-sm text-muted-foreground line-clamp-2 mb-4 flex-1">{category.description}</p>

                            <div className="mt-auto flex items-center text-sm font-semibold text-primary">
                              View services
                              <ChevronRight className="ml-1 h-4 w-4 transition-transform group-hover:translate-x-1" />
                            </div>
                          </div>
                        </Link>
                      </motion.div>
                    ))
                  ) : (
                    searchResults.length === 0 && (
                      <div className="col-span-full py-12 text-center">
                        <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-muted mb-4">
                          <Search className="h-8 w-8 text-muted-foreground/50" />
                        </div>
                        <h3 className="text-xl font-semibold text-foreground mb-2">No categories found</h3>
                        <p className="text-muted-foreground">Try a different keyword.</p>
                      </div>
                    )
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-16">
              {SERVICE_TAXONOMY.map((section, sIndex) => (
                <div key={section.section}>
                  <motion.h2
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ delay: sIndex * 0.1 }}
                    className="text-3xl font-heading font-bold text-foreground mb-8"
                  >
                    {section.section}
                  </motion.h2>

                  <div className="space-y-12">
                    {section.items.map((group, gIndex) => (
                      <div key={group.id}>
                        <motion.h3
                          initial={{ opacity: 0, y: 10 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ delay: sIndex * 0.1 + gIndex * 0.05 }}
                          className="text-xl font-semibold text-foreground/80 mb-6 flex items-center gap-2"
                        >
                          {group.name}
                        </motion.h3>

                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6">
                          {group.services.map((serviceId, iIndex) => {
                            const category = SERVICE_CATEGORIES.find(s => s.id === serviceId);
                            if (!category) return null;

                            return (
                              <motion.div
                                key={category.id}
                                initial={{ opacity: 0, scale: 0.95 }}
                                animate={{ opacity: 1, scale: 1 }}
                                transition={{ duration: 0.4, delay: sIndex * 0.1 + gIndex * 0.05 + iIndex * 0.05 }}
                              >
                                <Link href={buildAreaHref(`/services/${category.id}`, selectedAreaSlug)} className="group block h-full">
                                  <div className="rounded-[1.5rem] border border-border bg-card p-6 h-full transition-all duration-300 hover:shadow-xl hover:-translate-y-1 hover:border-primary/30 flex flex-col">
                                    <div className="flex items-start justify-between mb-4">
                                      <div className={`w-14 h-14 rounded-2xl bg-gradient-to-br ${category.gradient} flex items-center justify-center transition-transform group-hover:scale-110`}>
                                        {(() => {
                                          const IconComponent = getCategoryIcon(category.icon);
                                          return <IconComponent className={`h-7 w-7 ${category.iconColor}`} />;
                                        })()}
                                      </div>
                                      {(categoryCounts[category.id] || 0) > 0 && (
                                        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                                          <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse" />
                                          {categoryCounts[category.id]} {categoryCounts[category.id] === 1 ? "Pro" : "Pros"} Available
                                        </span>
                                      )}
                                    </div>
                                    <h3 className="text-xl font-semibold text-foreground mb-2 group-hover:text-primary transition-colors">{category.name}</h3>
                                    <p className="text-sm text-muted-foreground line-clamp-2 mb-4 flex-1">{category.description}</p>

                                    <div className="mt-auto flex items-center text-sm font-semibold text-primary">
                                      View services
                                      <ChevronRight className="ml-1 h-4 w-4 transition-transform group-hover:translate-x-1" />
                                    </div>
                                  </div>
                                </Link>
                              </motion.div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}

        </div>
      </div>

      <Footer />
    </main>
  );
}

export default function ServicesPage() {
  return (
    <Suspense fallback={
      <div className="min-h-screen flex justify-center items-center">
        <div className="animate-spin rounded-full h-10 w-10 border-t-2 border-b-2 border-primary"></div>
      </div>
    }>
      <ServicesContent />
    </Suspense>
  );
}
