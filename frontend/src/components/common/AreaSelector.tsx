"use client";

import { useState, useRef, useEffect } from "react";
import { MapPin, ChevronDown } from "lucide-react";
import { useTranslation } from "@/lib/i18n";
import { findAreaBySlug, getLocalizedAreaName, type ServiceArea } from "@/lib/areas";

interface AreaSelectorProps {
  areas: ServiceArea[];
  selectedAreaSlug: string;
  onChange: (slug: string) => void;
  className?: string;
}

export function AreaSelector({
  areas,
  selectedAreaSlug,
  onChange,
  className = ""
}: AreaSelectorProps) {
  const { locale, t } = useTranslation();
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const selectedArea = findAreaBySlug(areas, selectedAreaSlug);
  const allLabel = t("areaDiscovery.allBelagavi") !== "areaDiscovery.allBelagavi"
    ? t("areaDiscovery.allBelagavi")
    : t("common.allAreas");
  const displayLabel = selectedArea ? getLocalizedAreaName(selectedArea, locale) : allLabel;

  return (
    <div ref={containerRef} className={`relative ${className}`}>
      <button
        type="button"
        data-testid="area-selector-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={t("common.selectLocation")}
        onClick={() => setOpen((prev) => !prev)}
        className="w-full min-h-[44px] flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl border border-border bg-card hover:bg-muted/60 text-sm font-semibold text-foreground transition-colors"
      >
        <span className="flex items-center gap-2 min-w-0">
          <MapPin className="h-4 w-4 text-primary flex-shrink-0" />
          <span className="truncate">{displayLabel}</span>
        </span>
        <ChevronDown
          className={`h-4 w-4 text-muted-foreground flex-shrink-0 transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={t("common.selectLocation")}
          className="absolute top-[calc(100%+0.5rem)] left-0 w-64 max-w-[calc(100vw-2rem)] rounded-2xl border border-border bg-card p-2 shadow-2xl z-50"
        >
          <p className="px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-muted-foreground">
            {t("common.selectLocation")}
          </p>
          <button
            type="button"
            role="option"
            aria-selected={!selectedAreaSlug}
            onClick={() => {
              onChange("");
              setOpen(false);
            }}
            className={`w-full min-h-[44px] text-left px-3 py-2 rounded-xl text-sm font-medium transition-colors ${
              !selectedAreaSlug
                ? "bg-primary/10 text-primary font-semibold"
                : "text-foreground hover:bg-muted"
            }`}
          >
            {allLabel}
          </button>
          {areas.map((area) => {
            const isSelected = selectedAreaSlug === area.slug;
            return (
              <button
                key={area.slug}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => {
                  onChange(area.slug);
                  setOpen(false);
                }}
                className={`w-full min-h-[44px] text-left px-3 py-2 rounded-xl text-sm font-medium transition-colors ${
                  isSelected
                    ? "bg-primary/10 text-primary font-semibold"
                    : "text-foreground hover:bg-muted"
                }`}
              >
                {getLocalizedAreaName(area, locale)}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
