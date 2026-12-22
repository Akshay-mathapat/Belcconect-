"use client";

import Footer from "@/components/sections/Footer";
import { motion } from "framer-motion";
import { ArrowLeft, Star, Search, User, UserX, Loader2, MapPin } from "lucide-react";
import Link from "next/link";
import { useState, useEffect, useCallback, useRef, Suspense } from "react";
import { useRequireAuth } from "@/hooks/useRequireAuth";
import { useAuthStore } from "@/store/useAuthStore";
import { AuthRequiredDialog } from "@/components/auth/AuthRequiredDialog";
import CallButton from "@/components/calls/CallButton";
import { useRouter, useParams, useSearchParams } from "next/navigation";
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

import { SERVICE_CATEGORIES } from "@/constants/site";

function ServicesCategoryContent() {
  const { locale, t } = useTranslation();
  const { currentUser } = useAuthStore();
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();
  const categoryId = params.category as string;
  const urlArea = (searchParams.get("area") || "").trim().toLowerCase();
  const category = SERVICE_CATEGORIES.find(c => c.id === categoryId) || {
    name: "Services",
    description: "Explore registered local service professionals."
  };

  const { requireAuth, authDialogProps } = useRequireAuth();
  const [areas, setAreas] = useState<ServiceArea[]>([]);
  const [selectedAreaSlug, setSelectedAreaSlug] = useState<string>(urlArea);
  const [searchQuery, setSearchQuery] = useState("");
  const [sortBy, setSortBy] = useState("Recommended");
  const [dbPros, setDbPros] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const loggedZeroRef = useRef<string>("");

  useEffect(() => {
    fetchActiveAreas().then((loaded) => {
      if (loaded.length > 0) setAreas(loaded);
    });
  }, []);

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
        router.replace(`/services/${categoryId}?${nextParams.toString()}`, { scroll: false });
      } else {
        setSelectedAreaSlug("");
      }
    }
  }, [urlArea, categoryId, searchParams, router]);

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
    router.replace(qs ? `/services/${categoryId}?${qs}` : `/services/${categoryId}`, { scroll: false });
  };

  const handleBookNow = (pro: any) => {
    const bookingPath = `/book?pro=${pro.providerId}&service=${encodeURIComponent(pro.serviceName)}&proName=${encodeURIComponent(pro.name)}`;
    requireAuth({
      action: () => router.push(bookingPath),
      returnTo: bookingPath,
      title: "Log In to Book Service",
      description: `Sign in to confirm your booking request with ${pro.name} for ${pro.serviceName}.`
    });
  };

  const fetchCategoryServices = useCallback(async () => {
    setIsLoading(true);
    try {
      const qParams = new URLSearchParams({ category: categoryId });
      if (selectedAreaSlug) qParams.set("area", selectedAreaSlug);
      const res = await fetch(`/api/services?${qParams.toString()}`);
      if (res.ok) {
        const data = await res.json();
        const items = Array.isArray(data) ? data : [];
        setDbPros(items);
        if (items.length === 0 && selectedAreaSlug) {
          const logKey = `${selectedAreaSlug}::${categoryId}`;
          if (loggedZeroRef.current !== logKey) {
            loggedZeroRef.current = logKey;
            fetch("/api/areas/zero-results", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ areaSlug: selectedAreaSlug, category: categoryId })
            }).catch(() => {});
          }
        }
      }
    } catch (e) {
      console.error("Failed to load category services:", e);
    } finally {
      setIsLoading(false);
    }
  }, [categoryId, selectedAreaSlug]);

  useEffect(() => {
    fetchCategoryServices();
  }, [fetchCategoryServices]);

  const dbFormatted = dbPros.map((srv) => ({
    id: srv.id,
    name: srv.providerName || "Professional",
    rating: srv.rating !== undefined ? Number(srv.rating) : 0.0,
    reviews: srv.reviewsCount !== undefined ? Number(srv.reviewsCount) : (Number(srv.rating || 0) > 0 ? 1 : 0),
    jobs: srv.bookingsCount || 0,
    exp: srv.exp ? Number(srv.exp) : 0,
    providerId: srv.providerId,
    serviceId: srv.id,
    serviceName: srv.name,
    description: srv.description,
    verificationStatus: srv.verificationStatus,
    isVerified: srv.verificationStatus === "verified",
    servesAllAreas: Boolean(srv.servesAllAreas),
    areaSlugs: Array.isArray(srv.areaSlugs) ? srv.areaSlugs : []
  }));

  // Defensive deduplication by providerId + normalized serviceName (Identity Rule)
  const seenServiceKeys = new Set<string>();
  const deduplicatedPros = dbFormatted.filter((pro) => {
    const serviceKey = `${pro.providerId}::${(pro.serviceName || "").trim().toLowerCase()}`;
    if (seenServiceKeys.has(serviceKey)) return false;
    seenServiceKeys.add(serviceKey);
    return true;
  });

  // Apply sorting and filtering strictly on database providers
  const filteredPros = deduplicatedPros
    .filter((pro) =>
      pro.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      pro.serviceName.toLowerCase().includes(searchQuery.toLowerCase())
    )
    .sort((a, b) => {
      if (sortBy === "Rating: High to Low") return b.rating - a.rating;
      if (sortBy === "Most Experienced") return b.exp - a.exp;
      return 0; // Recommended (default order)
    });

  return (
    <main className="min-h-screen bg-muted/10 text-foreground flex flex-col">
      <div className="flex-1 pt-8 pb-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">

          <div className="mb-6">
            <Link
              href={buildAreaHref("/services", selectedAreaSlug)}
              className="inline-flex items-center text-sm font-medium text-muted-foreground hover:text-primary transition-colors min-h-[44px]"
            >
              <ArrowLeft className="mr-2 h-4 w-4" />
              Back to all categories
            </Link>
          </div>

          {/* Header */}
          <div className="mb-10 flex flex-col md:flex-row md:items-end justify-between gap-6">
            <div>
              <motion.h1
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                className="text-3xl sm:text-4xl font-heading font-bold tracking-tight text-foreground mb-3 capitalize"
              >
                {category.name}
              </motion.h1>
              <motion.p
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.1 }}
                className="text-muted-foreground max-w-2xl"
              >
                {category.description}
              </motion.p>
            </div>

            <motion.div
              initial={{ opacity: 0, x: 20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.2 }}
              className="flex flex-col sm:flex-row items-stretch gap-3 w-full md:w-auto"
            >
              <AreaSelector
                areas={areas}
                selectedAreaSlug={selectedAreaSlug}
                onChange={handleAreaChange}
                className="w-full sm:w-52 flex-shrink-0"
              />
              <div className="relative w-full sm:w-64">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                  <Search className="h-4 w-4 text-muted-foreground" />
                </div>
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="block w-full min-h-[44px] pl-10 pr-3 py-2.5 border border-border rounded-xl bg-card focus:bg-background focus:ring-2 focus:ring-primary focus:border-transparent transition-all text-sm text-foreground placeholder-muted-foreground"
                  placeholder="Search professionals..."
                  suppressHydrationWarning
                />
              </div>
            </motion.div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-4 gap-8">
            {/* Sidebar Filters */}
            <div className="lg:col-span-1 space-y-6">
              <div className="rounded-2xl border border-border bg-card p-5" data-tour="sort-by">
                <h3 className="font-semibold text-foreground mb-4">Sort By</h3>
                <div className="space-y-3">
                  {["Recommended", "Rating: High to Low", "Most Experienced"].map((sort, i) => (
                    <label key={i} className="flex items-center gap-3 cursor-pointer group">
                      <input
                        type="radio"
                        name="sort"
                        checked={sortBy === sort}
                        onChange={() => setSortBy(sort)}
                        className="text-primary focus:ring-primary bg-background border-border"
                        suppressHydrationWarning
                      />
                      <span className="text-sm text-muted-foreground group-hover:text-foreground transition-colors">
                        {sort}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            </div>

            {/* Real Database Professionals List */}
            <div className="lg:col-span-3 space-y-4" data-tour="providers-list">
              {isLoading ? (
                <div className="rounded-2xl border border-border bg-card p-12 text-center flex flex-col items-center justify-center gap-3">
                  <Loader2 className="h-8 w-8 text-primary animate-spin" />
                  <p className="text-sm text-muted-foreground font-medium">Searching for verified service providers...</p>
                </div>
              ) : filteredPros.length === 0 ? (
                <div className="rounded-2xl border border-border bg-card p-8 sm:p-12 text-center flex flex-col items-center justify-center gap-4">
                  <div className="w-14 h-14 rounded-full bg-muted flex items-center justify-center text-muted-foreground">
                    <UserX className="h-7 w-7" />
                  </div>
                  <div className="space-y-1 max-w-md mx-auto">
                    <h3 className="text-base font-bold text-foreground">
                      {selectedAreaSlug
                        ? (() => {
                            const areaObj = findAreaBySlug(areas, selectedAreaSlug);
                            const areaName = areaObj ? getLocalizedAreaName(areaObj, locale) : selectedAreaSlug;
                            const tpl = t("areaDiscovery.noProvidersInArea", { area: areaName });
                            return tpl !== "areaDiscovery.noProvidersInArea" ? tpl : `No providers in ${areaName} yet`;
                          })()
                        : "No service provider is available in your area right now."}
                    </h3>
                    <p className="text-sm text-muted-foreground">
                      We are onboarding local service providers across Belagavi.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                    {selectedAreaSlug ? (
                      <button
                        type="button"
                        onClick={() => handleAreaChange("")}
                        className="inline-flex items-center justify-center rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground transition-all hover:bg-primary/90 cursor-pointer min-h-[44px]"
                      >
                        {t("areaDiscovery.showAllBelagavi") !== "areaDiscovery.showAllBelagavi" ? t("areaDiscovery.showAllBelagavi") : "Show all Belagavi"}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => fetchCategoryServices()}
                        className="inline-flex items-center justify-center rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground transition-all hover:bg-primary/90 cursor-pointer min-h-[44px]"
                      >
                        Try Again
                      </button>
                    )}
                    <Link
                      href={buildAreaHref("/services", selectedAreaSlug)}
                      className="inline-flex items-center justify-center rounded-xl border border-border bg-card hover:bg-muted px-4 py-2 text-xs font-semibold text-foreground transition-all min-h-[44px]"
                    >
                      Choose Another Service
                    </Link>
                  </div>
                </div>
              ) : (
                filteredPros.map((pro, index) => (
                  <motion.div
                    key={pro.id}
                    data-tour-provider-card="true"
                    initial={{ opacity: 0, y: 20 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.4, delay: index * 0.1 }}
                    className="rounded-2xl border border-border bg-card p-5 sm:p-6 transition-all hover:shadow-lg hover:border-primary/30 flex flex-col sm:flex-row gap-5 relative"
                  >
                    <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full bg-muted flex items-center justify-center flex-shrink-0">
                      <User className="h-8 w-8 text-muted-foreground" />
                    </div>

                    <div className="flex-1">
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 mb-2">
                        <div>
                          <h3 className="text-lg font-bold text-foreground flex flex-wrap items-center gap-2">
                            {pro.name}
                            {pro.serviceId && (
                              <span className="text-xs font-semibold text-primary-foreground bg-primary px-2 py-0.5 rounded-lg">
                                {pro.serviceName}
                              </span>
                            )}
                            {pro.isVerified && (
                              <span className="inline-flex items-center rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 border border-emerald-500/20">
                                ID-Verified
                              </span>
                            )}
                          </h3>
                          <div className="flex flex-wrap items-center gap-3 mt-1.5 text-sm text-muted-foreground">
                            <span className="flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium">
                              <Star className={`h-3.5 w-3.5 text-amber-500 ${pro.rating > 0 ? "fill-amber-500" : ""}`} />
                              {pro.rating > 0 ? pro.rating : "No ratings"} ({pro.reviews})
                              {pro.rating > 0 && pro.reviews > 0 ? (
                                <span>{pro.rating.toFixed(1)} ({pro.reviews} {pro.reviews === 1 ? "review" : "reviews"})</span>
                              ) : (
                                <span>No reviews</span>
                              )}
                            </span>
                            <span>•</span>
                            <span>{pro.jobs} jobs done</span>
                            <span>•</span>
                            <span>{pro.exp} yrs exp</span>
                            <span className="inline-flex items-center gap-1 font-medium text-foreground bg-muted px-2.5 py-0.5 rounded-lg text-xs">
                              <MapPin className="h-3 w-3 text-primary flex-shrink-0" />
                              {formatProviderAreaLabel(pro.servesAllAreas, pro.areaSlugs, areas, locale, t)}
                            </span>
                          </div>
                        </div>
                      </div>

                      <p className="text-sm text-muted-foreground line-clamp-2 mt-3 mb-2">
                        {pro.description || `Experienced professional providing top-quality ${category.name.toLowerCase()} with a focus on reliability and customer satisfaction.`}
                      </p>

                      <p className="text-xs text-muted-foreground mb-4 flex items-center gap-1.5">
                        <span className="inline-block w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                        Service scope and charges are settled directly with the provider.
                      </p>

                      <div className="flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          data-tour-book-button="true"
                          onClick={() => handleBookNow(pro)}
                          className="inline-flex items-center justify-center rounded-xl bg-primary px-5 py-2 text-sm font-semibold text-primary-foreground transition-all hover:bg-primary/90 hover:shadow-md cursor-pointer"
                        >
                          Book Now
                        </button>
                        {currentUser?.id !== pro.providerId && (
                          <CallButton
                            providerId={pro.providerId}
                            providerName={pro.name}
                            serviceName={category.name}
                            label="Call"
                            title="Call provider to enquire before booking"
                            className="px-4 py-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400"
                          />
                        )}
                        <Link
                          href={`/provider-profile/${pro.providerId}`}
                          className="inline-flex items-center justify-center rounded-xl border border-border bg-transparent px-5 py-2 text-sm font-semibold text-foreground transition-all hover:bg-muted"
                        >
                          View Profile
                        </Link>
                      </div>
                    </div>
                  </motion.div>
                ))
              )}
            </div>
          </div>

        </div>
      </div>

      <Footer />
      <AuthRequiredDialog {...authDialogProps} />
    </main>
  );
}

export default function ServicesCategoryPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex justify-center items-center">
          <div className="animate-spin rounded-full h-10 w-10 border-t-2 border-b-2 border-primary"></div>
        </div>
      }
    >
      <ServicesCategoryContent />
    </Suspense>
  );
}
