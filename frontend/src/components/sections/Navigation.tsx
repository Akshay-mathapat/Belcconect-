"use client";



import { useState, useEffect, useRef } from "react";

import { AnimatePresence, motion } from "framer-motion";

import { Menu, X, Search, Sun, Moon, Monitor, ArrowRight, Globe, User, LogOut, LayoutDashboard, Settings, Video, Calendar, HelpCircle, Briefcase, MessageSquare } from "lucide-react";

import { useTheme } from "@/components/providers/ThemeProvider";

import { SITE_NAME, NAV_LINKS, SEARCH_SUGGESTIONS } from "@/constants/site";

import Link from "next/link";

import { usePathname, useRouter } from "next/navigation";

import { useTranslation, LOCALES } from "@/lib/i18n";

import { ChevronRight } from "lucide-react";

import { SERVICE_TAXONOMY, SERVICE_CATEGORIES } from "@/constants/site";

import { getCategoryIcon } from "@/constants/categoryIcons";

import CategoryBar from "@/components/sections/CategoryBar";

import { useAuthStore } from "@/store/useAuthStore";

import NotificationBell from "@/components/notifications/NotificationBell";

import { InstallAppButton } from "@/components/common/InstallAppButton";

import { useOnboardingTour } from "@/components/onboarding/OnboardingContext";



/* ═══════ Animated Search Placeholder ═══════ */

function AnimatedPlaceholder() {

  const [currentIndex, setCurrentIndex] = useState(0);

  const [isAnimating, setIsAnimating] = useState(false);



  useEffect(() => {

    const interval = setInterval(() => {

      setIsAnimating(true);

      setTimeout(() => {

        setCurrentIndex((prev) => (prev + 1) % SEARCH_SUGGESTIONS.length);

        setIsAnimating(false);

      }, 300);

    }, 2500);

    return () => clearInterval(interval);

  }, []);



  return (

    <span className="pointer-events-none absolute inset-0 flex items-center pl-10 pr-4 text-muted-foreground/60 select-none overflow-hidden">

      <span className="whitespace-nowrap">Find a&nbsp;</span>

      <span className="relative inline-block overflow-hidden h-5">

        <motion.span

          key={currentIndex}

          initial={{ y: 20, opacity: 0 }}

          animate={{ y: isAnimating ? -20 : 0, opacity: isAnimating ? 0 : 1 }}

          transition={{ duration: 0.3, ease: "easeInOut" }}

          className="inline-block font-medium text-muted-foreground/80"

        >

          {SEARCH_SUGGESTIONS[currentIndex]}

        </motion.span>

      </span>

    </span>

  );

}



/* ═══════ Search Dropdown Results ═══════ */

export function SearchDropdown({

  query,

  onClose,

  isOpen

}: {

  query: string;

  onClose: () => void;

  isOpen: boolean;

}) {

  const { t } = useTranslation();

  const filteredServices = query.trim().length > 0

    ? SERVICE_CATEGORIES.filter(s =>

      s.name.toLowerCase().includes(query.toLowerCase()) ||

      s.description.toLowerCase().includes(query.toLowerCase())

    )

    : [];



  const hasQuery = query.trim().length > 0;



  return (

    <AnimatePresence>

      {isOpen && hasQuery && (

        <motion.div

          initial={{ opacity: 0, y: 8, scale: 0.97 }}

          animate={{ opacity: 1, y: 0, scale: 1 }}

          exit={{ opacity: 0, y: 8, scale: 0.97 }}

          transition={{ duration: 0.2, ease: "easeOut" }}

          className="absolute top-[calc(100%+0.5rem)] left-0 right-0 rounded-2xl border border-border bg-card shadow-2xl overflow-hidden z-50"

        >

          <div className="p-3">

            {filteredServices.length > 0 ? (

              <div className="space-y-0.5">

                {filteredServices.map((service) => {

                  const IconComponent = getCategoryIcon(service.icon);

                  return (

                    <Link

                      key={service.id}

                      href={`/services/${service.id}`}

                      onClick={onClose}

                      className="group flex items-center gap-3 p-3 rounded-xl hover:bg-muted/70 transition-all duration-150"

                    >

                      <div className={`flex-shrink-0 w-10 h-10 rounded-xl bg-gradient-to-br ${service.gradient} flex items-center justify-center transition-transform duration-200 group-hover:scale-110`}>

                        <IconComponent className={`h-5 w-5 ${service.iconColor}`} />

                      </div>

                      <div className="flex-1 min-w-0">

                        <p className="text-sm font-semibold text-foreground group-hover:text-[#1F5F5B] transition-colors">

                          {t("categories." + service.id) !== ("categories." + service.id) ? t("categories." + service.id) : service.name}

                        </p>

                        <p className="text-xs text-muted-foreground truncate">

                          {t("categoryDesc." + service.id) !== ("categoryDesc." + service.id) ? t("categoryDesc." + service.id) : service.description}

                        </p>

                      </div>

                      <ArrowRight className="h-4 w-4 text-muted-foreground opacity-0 group-hover:opacity-100 group-hover:translate-x-0.5 transition-all" />

                    </Link>

                  );

                })}

              </div>

            ) : (

              <div className="py-8 text-center">

                <Search className="h-8 w-8 text-muted-foreground/30 mx-auto mb-3" />

                <p className="text-sm font-medium text-foreground">{t("nav.noServicesFound", { query })}</p>

                <p className="text-xs text-muted-foreground mt-1">{t("nav.noServicesSuggestion")}</p>

                <Link

                  href="/services"

                  onClick={onClose}

                  className="inline-flex items-center gap-1.5 mt-4 text-sm font-medium text-[#1F5F5B] hover:text-[#164845] transition-colors"

                >

                  {t("nav.browseAllServices")}

                  <ArrowRight className="h-3.5 w-3.5" />

                </Link>

              </div>

            )}

          </div>

        </motion.div>

      )}

    </AnimatePresence>

  );

}



export default function Navigation() {

  const [scrolled, setScrolled] = useState(false);

  const [mobileOpen, setMobileOpen] = useState(false);

  const [mobileServicesOpen, setMobileServicesOpen] = useState(false);

  const [themeOpen, setThemeOpen] = useState(false);

  const [langOpen, setLangOpen] = useState(false);

  const [searchFocused, setSearchFocused] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");

  const [userMenuOpen, setUserMenuOpen] = useState(false);

  const [scrollDirection, setScrollDirection] = useState<"up" | "down" | null>(null);

  const lastScrollY = useRef(0);

  const { currentUser, logout, restartTour, checkSession, isCheckingSession } = useAuthStore();

  useEffect(() => {
    try {
      if (window.localStorage.getItem("belconnect_analytics_consent") !== null) {
        window.localStorage.removeItem("belconnect_analytics_consent");
      }
      const cookieStr = document.cookie || "";
      const legacyNames = ["_clck", "_clsk", "CLID", "ANONCHK", "MR", "MUID", "SM"];
      const hasLegacyCookie = legacyNames.some((n) => cookieStr.includes(`${n}=`));
      if (hasLegacyCookie) {
        const hostname = window.location.hostname;
        const parts = hostname.split(".");
        const domains = ["", hostname];
        if (parts.length >= 2) domains.push(`.${parts.slice(-2).join(".")}`);
        for (const name of legacyNames) {
          for (const d of domains) {
            const domainAttr = d ? `; domain=${d}` : "";
            document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/${domainAttr}; SameSite=Lax`;
          }
        }
      }
    } catch {}
  }, []);

  const { replayTour } = useOnboardingTour();

  const { theme, setTheme } = useTheme();

  const { locale, setLocale, t } = useTranslation();

  const pathname = usePathname();

  const router = useRouter();

  const searchRef = useRef<HTMLDivElement>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);

  const langRef = useRef<HTMLDivElement>(null);

  const themeRef = useRef<HTMLDivElement>(null);

  const userMenuRef = useRef<HTMLDivElement>(null);



  useEffect(() => {

    const handleScrollValue = (currentScrollY: number) => {

      setScrolled(currentScrollY > 30);



      if (currentScrollY <= 30) {

        setScrollDirection(null);

      } else if (currentScrollY > lastScrollY.current + 5) {

        setScrollDirection("down");

      } else if (currentScrollY < lastScrollY.current - 5) {

        setScrollDirection("up");

      }



      lastScrollY.current = currentScrollY;

    };



    const onScroll = () => {

      handleScrollValue(window.scrollY);

    };



    const onAuthScroll = (e: Event) => {

      const customEvt = e as CustomEvent<{ scrollTop: number }>;

      if (customEvt.detail && typeof customEvt.detail.scrollTop === "number") {

        handleScrollValue(customEvt.detail.scrollTop);

      }

    };



    onScroll();

    window.addEventListener("scroll", onScroll, { passive: true });

    window.addEventListener("auth-scroll", onAuthScroll);

    return () => {

      window.removeEventListener("scroll", onScroll);

      window.removeEventListener("auth-scroll", onAuthScroll);

    };

  }, []);

  // On client startup: validate server session cookie and synchronize user state
  useEffect(() => {
    checkSession().catch(() => {});
  }, [checkSession]);



  useEffect(() => {

    document.body.style.overflow = mobileOpen ? "hidden" : "";

    return () => { document.body.style.overflow = ""; };

  }, [mobileOpen]);



  // Close mobile menu and dropdowns on route change

  useEffect(() => {

    setMobileOpen(false);

    setSearchFocused(false);

    setSearchQuery("");

    setLangOpen(false);

    setThemeOpen(false);

    setUserMenuOpen(false);

    setScrollDirection(null);

    lastScrollY.current = 0;

  }, [pathname]);



  // Close all dropdowns on click outside (mousedown & touchstart)

  useEffect(() => {

    const handleClickOutside = (e: MouseEvent | TouchEvent) => {

      const target = e.target as Node;

      if (searchRef.current && !searchRef.current.contains(target)) {

        setSearchFocused(false);

      }

      if (langRef.current && !langRef.current.contains(target)) {

        setLangOpen(false);

      }

      if (themeRef.current && !themeRef.current.contains(target)) {

        setThemeOpen(false);

      }

      if (userMenuRef.current && !userMenuRef.current.contains(target)) {

        setUserMenuOpen(false);

      }

    };



    document.addEventListener("mousedown", handleClickOutside);

    document.addEventListener("touchstart", handleClickOutside);

    return () => {

      document.removeEventListener("mousedown", handleClickOutside);

      document.removeEventListener("touchstart", handleClickOutside);

    };

  }, []);



  // Close all dropdowns on Escape key

  useEffect(() => {

    const handleKeyDown = (e: KeyboardEvent) => {

      if (e.key === "Escape") {

        setSearchFocused(false);

        searchInputRef.current?.blur();

        setLangOpen(false);

        setThemeOpen(false);

        setUserMenuOpen(false);

      }

    };

    document.addEventListener("keydown", handleKeyDown);

    return () => document.removeEventListener("keydown", handleKeyDown);

  }, []);



  const themeOptions = [

    { value: "light" as const, icon: Sun, label: "Light" },

    { value: "dark" as const, icon: Moon, label: "Dark" },

    { value: "system" as const, icon: Monitor, label: "System" },

  ];



  // Suppress public customer navigation inside Provider & Job Provider Dashboards

  if (pathname?.startsWith("/provider") || pathname?.startsWith("/jobprovider")) {

    return null;

  }



  return (

    <>

      <motion.header

        initial={{ y: -20, opacity: 0 }}

        animate={{ y: 0, opacity: 1 }}

        transition={{ duration: 0.5, ease: "easeOut" }}

        className={`fixed inset-x-0 top-0 z-50 transition-all duration-300 ${scrolled

          ? "bg-background/95 backdrop-blur-md supports-[backdrop-filter]:bg-background/60 border-b border-border shadow-sm"

          : "bg-transparent"

          }`}

      >

        <nav className="mx-auto flex h-16 max-w-7xl items-center gap-4 px-4 sm:px-6 lg:px-8">

          {/* Logo */}

          <Link href="/" className="flex items-center gap-2.5 group focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1F5F5B] rounded-lg flex-shrink-0">

            <div className="relative flex h-9 w-9 items-center justify-center rounded-xl overflow-hidden shadow-md group-hover:scale-105 transition-transform duration-200">

              <img src="/belconnect.png" alt="BelConnect" className="h-full w-full object-contain p-1 rounded-lg" />

            </div>

            <span className="font-heading text-lg font-bold tracking-tight text-foreground hidden sm:inline">

              {SITE_NAME}

            </span>

          </Link>



          {/* ═══════ Clean Simple Search Bar ═══════ */}

          {pathname !== "/" && (
            <div ref={searchRef} data-tour="search-bar" role="search" aria-label="Sitewide service search" className="hidden lg:block flex-1 max-w-2xl relative">

            <div className={`relative flex items-center rounded-full border-2 transition-all duration-200 ${searchFocused

              ? "border-primary bg-card shadow-lg shadow-primary/10"

              : "border-border bg-muted/50 hover:border-primary/40 hover:bg-card hover:shadow-md"

              }`}>

              <Search className={`absolute left-3.5 h-4 w-4 transition-colors duration-200 ${searchFocused ? "text-primary" : "text-muted-foreground"

                }`} />

              <input

                ref={searchInputRef}

                type="text"

                value={searchQuery}

                onChange={(e) => setSearchQuery(e.target.value)}

                onFocus={() => setSearchFocused(true)}

                className="w-full bg-transparent pl-10 pr-24 py-2.5 text-sm text-foreground placeholder-muted-foreground/60 focus:outline-none"

                placeholder={t("nav.search")}

                aria-label="Search"

                id="navbar-search-input"

                suppressHydrationWarning

              />

              {/* Search button */}

              <button

                onClick={() => {

                  if (searchQuery.trim()) {

                    router.push(`/services`);

                    setSearchFocused(false);

                  }

                }}

                className="absolute right-1.5 inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-1.5 text-xs font-semibold text-primary-foreground shadow-sm hover:bg-primary/90 transition-all"

                suppressHydrationWarning

              >

                <Search className="h-3.5 w-3.5" />

                {t("nav.searchButton")}

              </button>

            </div>



            {/* Search dropdown */}

            <SearchDropdown

              query={searchQuery}

              onClose={() => { setSearchFocused(false); setSearchQuery(""); }}

              isOpen={searchFocused}

            />

          </div>
          )}



          {/* Right actions — desktop */}

          <div className="hidden lg:flex items-center gap-3 flex-shrink-0 ml-auto">

            {/* Quick Links */}

            <div className="flex items-center gap-1 mr-1">

              <Link

                href="/services"

                className="text-xs font-bold text-muted-foreground hover:text-foreground hover:bg-muted/70 px-3 py-1.5 rounded-full transition-colors"

              >

                {t("nav.services")}

              </Link>

            </div>



            <div className="flex items-center gap-1">

              {/* Quick Guide Tour Button */}

              <button

                type="button"

                onClick={() => replayTour("customer")}

                className="flex h-9 items-center gap-1.5 rounded-full px-3 text-xs font-bold text-blue-600 dark:text-blue-400 hover:bg-blue-500/10 border border-blue-500/25 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1F5F5B]"

                aria-label="Open Quick Guide"

                suppressHydrationWarning

              >

                <HelpCircle className="h-3.5 w-3.5" />

                <span>Quick Guide</span>

              </button>

              {/* Install App Button */}

              <InstallAppButton />



              {/* Language Switcher */}

              <div ref={langRef} className="relative" data-tour="language-switcher">

                <button

                  onClick={() => {

                    const next = !langOpen;

                    setLangOpen(next);

                    if (next) {

                      setThemeOpen(false);

                      setUserMenuOpen(false);

                      setSearchFocused(false);

                    }

                  }}

                  className="flex h-9 items-center justify-center rounded-full px-2.5 text-xs font-bold text-muted-foreground hover:text-foreground hover:bg-muted border border-border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1F5F5B]"

                  aria-label="Toggle language"

                  aria-expanded={langOpen}

                  suppressHydrationWarning

                >

                  <span className="font-semibold">{LOCALES.find((l) => l.code === locale)?.nativeLabel || "English"}</span>

                </button>

                <AnimatePresence>

                  {langOpen && (

                    <motion.div

                      initial={{ opacity: 0, y: 8, scale: 0.95 }}

                      animate={{ opacity: 1, y: 0, scale: 1 }}

                      exit={{ opacity: 0, y: 8, scale: 0.95 }}

                      transition={{ duration: 0.15 }}

                      className="absolute right-0 mt-2 w-36 rounded-xl border border-border bg-card p-1 shadow-lg overflow-hidden z-50"

                    >

                      {LOCALES.map((opt) => (

                        <button

                          key={opt.code}

                          onClick={() => { setLocale(opt.code); setLangOpen(false); }}

                          className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1F5F5B] ${locale === opt.code ? "bg-[#1F5F5B]/10 text-[#1F5F5B] font-medium" : "text-foreground hover:bg-muted"

                            }`}

                          suppressHydrationWarning

                        >

                          {opt.nativeLabel}

                        </button>

                      ))}

                    </motion.div>

                  )}

                </AnimatePresence>

              </div>



              {/* Theme Switcher */}

              <div ref={themeRef} className="relative">

                <button

                  onClick={() => {

                    const next = !themeOpen;

                    setThemeOpen(next);

                    if (next) {

                      setLangOpen(false);

                      setUserMenuOpen(false);

                      setSearchFocused(false);

                    }

                  }}

                  className="flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground hover:text-foreground hover:bg-muted transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"

                  aria-label="Toggle theme"

                  aria-expanded={themeOpen}

                  suppressHydrationWarning

                >

                  {theme === "dark" ? <Moon className="h-4 w-4 text-[#D4A017]" /> : theme === "light" ? <Sun className="h-4 w-4 text-[#D4A017]" /> : <Monitor className="h-4 w-4" />}

                </button>

                <AnimatePresence>

                  {themeOpen && (

                    <motion.div

                      initial={{ opacity: 0, y: 8, scale: 0.95 }}

                      animate={{ opacity: 1, y: 0, scale: 1 }}

                      exit={{ opacity: 0, y: 8, scale: 0.95 }}

                      transition={{ duration: 0.15 }}

                      className="absolute right-0 mt-2 w-36 rounded-xl border border-border bg-card p-1 shadow-lg overflow-hidden z-50"

                    >

                      {themeOptions.map((opt) => (

                        <button

                          key={opt.value}

                          onClick={() => { setTheme(opt.value); setThemeOpen(false); }}

                          className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 ${theme === opt.value ? "bg-blue-600/10 text-blue-600 font-medium" : "text-foreground hover:bg-muted"

                            }`}

                          suppressHydrationWarning

                        >

                          <opt.icon className="h-4 w-4" />

                          {opt.value === "light" ? t("common.lightMode") : opt.value === "dark" ? t("common.darkMode") : t("common.systemMode")}

                        </button>

                      ))}

                    </motion.div>

                  )}

                </AnimatePresence>

              </div>

            </div>



            {/* Auth CTA or User Profile Avatar */}

            {currentUser ? (

              <div ref={userMenuRef} className="relative border-l border-border pl-3">

                <button

                  type="button"

                  data-tour="nav-user-menu"

                  onClick={() => {

                    const next = !userMenuOpen;

                    setUserMenuOpen(next);

                    if (next) {

                      setLangOpen(false);

                      setThemeOpen(false);

                      setSearchFocused(false);

                    }

                  }}

                  className="flex items-center gap-2.5 p-1 rounded-full hover:bg-muted transition-colors focus:outline-none cursor-pointer"

                  suppressHydrationWarning

                >

                  <div className="w-9 h-9 rounded-full bg-gradient-to-br from-blue-600 to-indigo-600 text-white font-bold text-sm flex items-center justify-center border-2 border-blue-600/40 shadow-sm shrink-0">

                    {currentUser.name ? currentUser.name.trim().charAt(0).toUpperCase() : "U"}

                  </div>

                  <span className="text-xs font-bold text-foreground hidden xl:block max-w-[110px] truncate">

                    {currentUser.name}

                  </span>

                </button>



                <AnimatePresence>

                  {userMenuOpen && (

                    <motion.div

                      initial={{ opacity: 0, y: 8, scale: 0.95 }}

                      animate={{ opacity: 1, y: 0, scale: 1 }}

                      exit={{ opacity: 0, y: 8, scale: 0.95 }}

                      transition={{ duration: 0.15 }}

                      className="absolute right-0 mt-2 w-56 rounded-2xl border border-border bg-card p-2 shadow-2xl overflow-hidden z-50 text-xs space-y-1"

                    >

                      <div className="px-3 py-2 border-b border-border/60">

                        <p className="font-bold text-foreground truncate">{currentUser.name}</p>

                        <p className="text-[10px] text-muted-foreground truncate">{currentUser.email}</p>

                        <span className="inline-block mt-1 text-[9px] font-extrabold uppercase px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-600 border border-blue-500/20">

                          {currentUser.role === "provider" ? t("common.serviceProvider") : currentUser.role === "job_provider" ? t("common.employer") : t("common.customerAccount")}

                        </span>

                      </div>



                      <Link

                        href={currentUser.role === "provider" ? "/provider" : currentUser.role === "job_provider" ? "/jobprovider/dashboard" : "/account"}

                        data-tour="my-bookings"

                        onClick={() => setUserMenuOpen(false)}

                        className="flex items-center gap-2 px-3 py-2 rounded-xl text-foreground hover:bg-muted font-medium transition-colors"

                      >

                        <LayoutDashboard className="h-4 w-4 text-blue-600" />

                        <span>

                          {currentUser.role === "provider" ? t("common.providerDashboard") : currentUser.role === "job_provider" ? t("common.jobProviderWorkspace") : t("common.myAccount")}

                        </span>

                      </Link>



                      <Link

                        href="/help"

                        onClick={() => setUserMenuOpen(false)}

                        className="flex items-center gap-2 px-3 py-2 rounded-xl text-foreground hover:bg-muted font-medium transition-colors"

                      >

                        <HelpCircle className="h-4 w-4 text-blue-600" />

                        <span>Help & Support</span>

                      </Link>

                      <Link
                        href="/feedback"
                        onClick={() => setUserMenuOpen(false)}
                        className="flex items-center gap-2 px-3 py-2 rounded-xl text-foreground hover:bg-muted font-medium transition-colors"
                      >
                        <MessageSquare className="h-4 w-4 text-blue-600" />
                        <span>Send Feedback</span>
                      </Link>



                      <button

                        type="button"

                        onClick={async () => {

                          setUserMenuOpen(false);

                          await logout();

                          router.push("/");

                          router.refresh();

                        }}

                        className="flex w-full items-center gap-2 px-3 py-2 rounded-xl text-rose-500 hover:bg-rose-500/10 font-bold transition-colors cursor-pointer"

                        suppressHydrationWarning

                      >

                        <LogOut className="h-4 w-4" />

                        <span>{t("common.signOut")}</span>

                      </button>

                    </motion.div>

                  )}

                </AnimatePresence>

              </div>

            ) : (

              <div className="flex items-center gap-3 border-l border-border pl-3">

                <Link

                  href="/login"

                  data-tour="nav-login"

                  className="text-sm font-semibold text-foreground hover:text-blue-600 transition-colors focus:outline-none rounded-md px-3 py-1.5"

                >

                  {t("nav.signIn")}

                </Link>



                <Link

                  href="/register"

                  className="inline-flex items-center justify-center gap-2 rounded-full bg-blue-600 px-5 py-2 text-sm font-semibold text-white shadow-md hover:bg-blue-700 transition-all"

                >

                  {t("nav.getStarted")}

                  <ArrowRight className="h-4 w-4" />

                </Link>

              </div>

            )}

          </div>



          {/* Shared Notification Bell + mobile controls */}
          <div className="flex items-center gap-2 ml-auto lg:ml-0">
            {/* Mobile-only Install App button */}
            <div className="lg:hidden">
              <InstallAppButton isMobileOnly />
            </div>

            {/*
              IMPORTANT: NotificationBell is mounted only once.
              This prevents duplicate notification API requests from
              separate desktop and mobile bell instances.
            */}
            <NotificationBell />

            {/* Mobile prominent Sign In button or User Avatar */}
            {!currentUser ? (
              <Link
                href="/login"
                data-tour="mobile-nav-login"
                className="lg:hidden inline-flex items-center justify-center rounded-full bg-[#1D4ED8] hover:bg-blue-700 px-3.5 py-1.5 text-xs font-bold text-white shadow-sm transition-all whitespace-nowrap"
              >
                {t("nav.signIn")}
              </Link>
            ) : (
              <Link
                href={currentUser.role === "provider" ? "/provider" : "/account"}
                className="lg:hidden flex h-9 w-9 items-center justify-center rounded-full bg-blue-600/10 text-blue-600 dark:text-blue-400 font-bold text-xs hover:bg-blue-600/20 transition-colors"
                aria-label="User Account"
              >
                {currentUser.name ? currentUser.name.charAt(0).toUpperCase() : <User className="h-4 w-4" />}
              </Link>
            )}

            {/* Mobile menu button */}
            <button
              type="button"
              onClick={() => setMobileOpen((prev) => !prev)}
              data-tour="mobile-menu"
              className="lg:hidden flex h-10 w-10 items-center justify-center rounded-full text-foreground hover:bg-muted transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1F5F5B]"
              aria-label={mobileOpen ? "Close menu" : "Open menu"}
              aria-expanded={mobileOpen}
              suppressHydrationWarning
            >
              {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>

        </nav>

      </motion.header>



      {/* Category Bar — desktop only */}

      <motion.div

        className={`fixed inset-x-0 top-16 z-40 ${pathname === "/" && scrollDirection !== "down" ? "" : "pointer-events-none"}`}

        initial={{ y: 0, opacity: 1 }}

        animate={{

          y: pathname === "/" ? 0 : scrollDirection === "down" ? -60 : 0,

          opacity: pathname === "/" ? 1 : scrollDirection === "down" ? 0 : 1,

        }}

        transition={{ duration: 0.3, ease: "easeInOut" }}

      >

        <CategoryBar />

      </motion.div>



      {/* Spacer — accounts for navbar (h-16) + category bar (h-12) */}

      <div className="h-16 lg:h-28" aria-hidden="true" />



      {/* Mobile menu */}

      <AnimatePresence>

        {mobileOpen && (

          <motion.div

            initial={{ opacity: 0, y: -10 }}

            animate={{ opacity: 1, y: 0 }}

            exit={{ opacity: 0, y: -10 }}

            transition={{ duration: 0.2 }}

            className="fixed inset-0 top-16 z-40 bg-background lg:hidden overflow-y-auto border-t border-border"

          >

            <div className="px-4 py-6 space-y-1">
              <button
                type="button"
                onClick={() => {
                  setMobileOpen(false);
                  replayTour("customer");
                }}
                className="mb-3 flex items-center justify-center gap-2 w-full rounded-xl border border-blue-500/30 bg-blue-500/10 py-2.5 text-center text-sm font-semibold text-blue-600 dark:text-blue-400 transition-colors hover:bg-blue-500/20"
              >
                <HelpCircle className="h-4 w-4" />
                <span>Quick Guide</span>
              </button>

              {/* Mobile Guest Account & Provider Portal Card */}
              {!currentUser ? (
                <div className="mb-5 rounded-2xl border border-border bg-gradient-to-br from-card via-card to-muted/40 p-4 shadow-sm">
                  <div className="mb-3">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                      BelConnect Account
                    </p>
                    <h3 className="text-base font-bold text-foreground">
                      Welcome to BelConnect
                    </h3>
                  </div>

                  {/* Customer actions */}
                  <div className="grid grid-cols-2 gap-2 mb-3.5">
                    <Link
                      href="/login"
                      onClick={() => setMobileOpen(false)}
                      className="flex items-center justify-center rounded-xl bg-blue-600 px-3 py-2.5 text-xs font-bold text-white shadow-sm hover:bg-blue-700 transition-all text-center"
                    >
                      {t("nav.signIn")}
                    </Link>
                    <Link
                      href="/register"
                      onClick={() => setMobileOpen(false)}
                      className="flex items-center justify-center rounded-xl border border-border bg-card px-3 py-2.5 text-xs font-bold text-foreground hover:bg-muted transition-all text-center"
                    >
                      {t("nav.getStarted")}
                    </Link>
                  </div>

                  {/* Service Professional & Partner section */}
                  <div className="pt-3 border-t border-border/70 flex flex-col gap-1.5">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                      <Briefcase className="h-3.5 w-3.5 text-[#1F5F5B]" />
                      <span>Are you a Service Professional?</span>
                    </div>
                    <div className="flex items-center justify-between text-xs pt-0.5">
                      <Link
                        href="/login?accountType=provider"
                        onClick={() => setMobileOpen(false)}
                        className="font-bold text-[#1F5F5B] hover:underline"
                      >
                        Provider Login
                      </Link>
                      <Link
                        href="/register?accountType=provider"
                        onClick={() => setMobileOpen(false)}
                        className="font-bold text-blue-600 hover:underline flex items-center gap-1"
                      >
                        <span>Join as Partner</span>
                        <ArrowRight className="h-3 w-3" />
                      </Link>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="mb-5 rounded-2xl border border-border bg-gradient-to-br from-card to-muted/30 p-4 shadow-sm flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="flex h-11 w-11 items-center justify-center rounded-full bg-blue-600/10 text-blue-600 font-bold text-base">
                      {currentUser.name ? currentUser.name.charAt(0).toUpperCase() : <User className="h-5 w-5" />}
                    </div>
                    <div>
                      <p className="text-sm font-bold text-foreground leading-tight">{currentUser.name || "My Account"}</p>
                      <p className="text-xs text-muted-foreground capitalize">{currentUser.role || "Customer"}</p>
                    </div>
                  </div>
                  <Link
                    href={currentUser.role === "provider" ? "/provider" : "/account"}
                    onClick={() => setMobileOpen(false)}
                    className="text-xs font-bold text-blue-600 bg-blue-50 dark:bg-blue-950/40 px-3 py-1.5 rounded-lg hover:bg-blue-100 transition-colors"
                  >
                    Dashboard →
                  </Link>
                </div>
              )}

              {/* Mobile search bar */}

              <div className="mb-5 relative">

                <div className="flex items-center rounded-2xl border-2 border-border bg-muted/50 focus-within:border-[#1F5F5B] focus-within:bg-card focus-within:shadow-lg transition-all">

                  <Search className="absolute left-4 h-4.5 w-4.5 text-muted-foreground" />

                  <input

                    id="mobile-search-input"

                    type="text"

                    placeholder="Find a Painter, Electrician, Carpenter..."

                    className="w-full bg-transparent pl-11 pr-4 py-3.5 text-sm text-foreground placeholder-muted-foreground/60 focus:outline-none"

                    aria-label="Search for services"

                  />

                </div>

              </div>



              {NAV_LINKS.map((link) => {

                const isActive = pathname === link.href;

                const linkText = t(link.i18nKey) !== link.i18nKey ? t(link.i18nKey) : link.label;



                if (link.label === "Services") {

                  return (

                    <div key={link.href} className="flex flex-col">

                      <button

                        onClick={() => setMobileServicesOpen(!mobileServicesOpen)}

                        className={`flex w-full items-center justify-between rounded-xl px-4 py-3.5 text-base font-medium transition-colors ${isActive || mobileServicesOpen ? "bg-[#1F5F5B]/10 text-[#1F5F5B]" : "text-foreground hover:bg-muted"

                          }`}

                      >

                        {linkText}

                        <ChevronRight className={`h-5 w-5 transition-transform ${mobileServicesOpen ? "rotate-90" : ""}`} />

                      </button>



                      <AnimatePresence>

                        {mobileServicesOpen && (

                          <motion.div

                            initial={{ opacity: 0, height: 0 }}

                            animate={{ opacity: 1, height: "auto" }}

                            exit={{ opacity: 0, height: 0 }}

                            className="overflow-hidden"

                          >

                            <div className="pl-4 pr-2 py-2 space-y-4">

                              {(SERVICE_TAXONOMY as unknown as any[]).map((section: any) => (

                                <div key={section.section} className="pl-4 border-l-2 border-border/50 space-y-2">

                                  <h4 className="text-sm font-semibold text-foreground/80 pt-2">

                                    {section.section}

                                  </h4>

                                  {section.items.map((group: any) => {

                                    const localizedGroupName = group.name;

                                    return (

                                      <div key={group.id} className="space-y-1">

                                        <p className="text-xs font-medium text-muted-foreground pt-1">{localizedGroupName}</p>

                                        {group.services.map((serviceId: string) => {

                                          const service = SERVICE_CATEGORIES.find(s => s.id === serviceId);

                                          if (!service) return null;

                                          const localizedServiceName = t("categories." + service.id) !== ("categories." + service.id) ? t("categories." + service.id) : service.name;

                                          return (

                                            <Link

                                              key={service.id}

                                              href={`/services/${service.id}`}

                                              onClick={() => setMobileOpen(false)}

                                              className="block py-1.5 pl-2 text-sm text-foreground hover:text-[#1F5F5B] transition-colors"

                                            >

                                              {localizedServiceName}

                                            </Link>

                                          )

                                        })}

                                      </div>

                                    );

                                  })}

                                </div>

                              ))}

                            </div>

                          </motion.div>

                        )}

                      </AnimatePresence>

                    </div>

                  );

                }



                return (

                  <Link

                    key={link.href}

                    href={link.href}

                    className={`block rounded-xl px-4 py-3.5 text-base font-medium transition-colors ${isActive ? "bg-[#1F5F5B]/10 text-[#1F5F5B]" : "text-foreground hover:bg-muted"

                      }`}

                  >

                    {linkText}

                  </Link>

                );

              })}



              <div className="my-6 border-t border-border pt-6 px-4">

                <div className="mb-4">

                  <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">{t("common.language")}</p>

                  <div className="flex flex-wrap gap-2">

                    {LOCALES.map((opt) => (

                      <button

                        key={opt.code}

                        onClick={() => { setLocale(opt.code); }}

                        className={`px-3 py-1.5 text-sm rounded-lg border transition-colors ${locale === opt.code

                          ? "border-blue-600 bg-blue-600/10 text-blue-600 font-medium"

                          : "border-border bg-card text-foreground hover:bg-muted"

                          }`}

                      >

                        {opt.nativeLabel}

                      </button>

                    ))}

                  </div>

                </div>

              </div>



              <div className="border-t border-border pt-6 px-4 space-y-3">

                {currentUser ? (

                  <div className="space-y-3">

                    <div className="flex items-center gap-3 p-3 rounded-2xl bg-muted/50 border border-border">

                      <div className="w-10 h-10 rounded-full bg-gradient-to-br from-blue-600 to-indigo-600 text-white font-bold text-base flex items-center justify-center border-2 border-blue-600/40 shadow-sm shrink-0">

                        {currentUser.name ? currentUser.name.trim().charAt(0).toUpperCase() : "U"}

                      </div>

                      <div className="overflow-hidden">

                        <p className="text-sm font-bold text-foreground truncate">{currentUser.name}</p>

                        <p className="text-xs text-muted-foreground truncate">{currentUser.email}</p>

                      </div>

                    </div>



                    <Link

                      href={currentUser.role === "provider" ? "/provider" : currentUser.role === "job_provider" ? "/jobprovider/dashboard" : "/account"}

                      onClick={() => setMobileOpen(false)}

                      className="block w-full rounded-xl bg-blue-600 py-3 text-center text-sm font-semibold text-white shadow-sm transition-all hover:bg-blue-700"

                    >

                      {currentUser.role === "provider" ? t("common.providerDashboard") : currentUser.role === "job_provider" ? t("common.jobProviderWorkspace") : t("common.myAccount")}

                    </Link>



                    <button

                      type="button"

                      onClick={() => {

                        setMobileOpen(false);

                        replayTour("customer");

                      }}

                      className="flex items-center justify-center gap-2 w-full rounded-xl border border-blue-500/30 bg-blue-500/10 py-3 text-center text-sm font-semibold text-blue-600 dark:text-blue-400 transition-colors hover:bg-blue-500/20"

                    >

                      <HelpCircle className="h-4 w-4" />

                      <span>Quick Guide</span>

                    </button>

                    <Link

                      href="/help"

                      onClick={() => setMobileOpen(false)}

                      className="flex items-center justify-center gap-2 w-full rounded-xl border border-border bg-card py-3 text-center text-sm font-semibold text-foreground transition-colors hover:bg-muted"

                    >

                      <HelpCircle className="h-4 w-4 text-blue-600" />

                      <span>Help & Support</span>

                    </Link>

                    <Link
                      href="/feedback"
                      onClick={() => setMobileOpen(false)}
                      className="flex items-center justify-center gap-2 w-full rounded-xl border border-border bg-card py-3 text-center text-sm font-semibold text-foreground transition-colors hover:bg-muted"
                    >
                      <MessageSquare className="h-4 w-4 text-blue-600" />
                      <span>Send Feedback</span>
                    </Link>



                    <button

                      type="button"

                      onClick={async () => {

                        setMobileOpen(false);

                        await logout();

                        router.push("/");

                        router.refresh();

                      }}

                      className="block w-full rounded-xl border border-rose-500/30 bg-rose-500/10 py-3 text-center text-sm font-bold text-rose-500 transition-colors hover:bg-rose-500/20 cursor-pointer"

                    >

                      {t("common.signOut")}

                    </button>

                  </div>

                ) : (

                  <>

                    <Link

                      href="/login"

                      onClick={() => setMobileOpen(false)}

                      className="block w-full rounded-xl border border-border bg-card py-3 text-center text-sm font-semibold text-foreground transition-colors hover:bg-muted"

                    >

                      {t("nav.signIn")}

                    </Link>

                    <Link

                      href="/register"

                      onClick={() => setMobileOpen(false)}

                      className="block w-full rounded-xl bg-blue-600 py-3 text-center text-sm font-semibold text-white shadow-sm transition-all hover:bg-blue-700 flex items-center justify-center gap-2"

                    >

                      {t("nav.getStarted")}

                      <ArrowRight className="h-4 w-4" />

                    </Link>

                  </>

                )}

              </div>

            </div>

          </motion.div>

        )}

      </AnimatePresence>



      {/* Search overlay backdrop (desktop) */}

      <AnimatePresence>

        {searchFocused && searchQuery.trim().length > 0 && (

          <motion.div

            initial={{ opacity: 0 }}

            animate={{ opacity: 1 }}

            exit={{ opacity: 0 }}

            transition={{ duration: 0.15 }}

            className="fixed inset-0 bg-black/20 backdrop-blur-sm z-40 hidden lg:block"

            onClick={() => setSearchFocused(false)}

          />

        )}

      </AnimatePresence>

    </>

  );

}