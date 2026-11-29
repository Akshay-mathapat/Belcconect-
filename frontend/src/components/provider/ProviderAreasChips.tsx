"use client";

import { MapPin, Check } from "lucide-react";
import { useTranslation } from "@/lib/i18n";
import { getLocalizedAreaName, type ServiceArea } from "@/lib/areas";

interface ProviderAreasChipsProps {
  areas: ServiceArea[];
  servesAllAreas: boolean;
  selectedSlugs: string[];
  onChange: (nextServesAll: boolean, nextSlugs: string[]) => void;
  disabled?: boolean;
}

export function ProviderAreasChips({
  areas,
  servesAllAreas,
  selectedSlugs,
  onChange,
  disabled = false
}: ProviderAreasChipsProps) {
  const { locale, t } = useTranslation();

  const allLabel = t("areaDiscovery.allBelagavi") !== "areaDiscovery.allBelagavi"
    ? t("areaDiscovery.allBelagavi")
    : "All Belagavi";

  const titleLabel = t("areaDiscovery.whereDoYouWork") !== "areaDiscovery.whereDoYouWork"
    ? t("areaDiscovery.whereDoYouWork")
    : "Where do you work?";

  const hintLabel = t("areaDiscovery.selectAtLeastOneArea") !== "areaDiscovery.selectAtLeastOneArea"
    ? t("areaDiscovery.selectAtLeastOneArea")
    : "Pick All Belagavi or at least one area.";

  const toggleAll = () => {
    if (disabled) return;
    if (servesAllAreas) {
      // Only allow turning off All Belagavi if at least one area is selected, or keep it off so user picks areas
      onChange(false, selectedSlugs);
    } else {
      onChange(true, []);
    }
  };

  const toggleArea = (slug: string) => {
    if (disabled) return;
    const exists = selectedSlugs.includes(slug);
    const nextSlugs = exists
      ? selectedSlugs.filter((s) => s !== slug)
      : [...selectedSlugs, slug].slice(0, 10);
    onChange(false, nextSlugs);
  };

  return (
    <div className="space-y-3" data-testid="provider-areas-chips">
      <div>
        <h3 className="text-sm font-bold text-foreground flex items-center gap-1.5">
          <MapPin className="h-4 w-4 text-blue-600 flex-shrink-0" />
          <span>{titleLabel}</span>
        </h3>
        <p className="text-xs text-muted-foreground mt-0.5">{hintLabel}</p>
      </div>

      <div className="flex flex-wrap gap-2.5">
        <button
          type="button"
          disabled={disabled}
          aria-pressed={servesAllAreas}
          onClick={toggleAll}
          className={`min-h-[44px] px-4 py-2 rounded-xl border text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-all ${
            servesAllAreas
              ? "border-blue-600 bg-blue-600 text-white shadow-sm"
              : "border-border bg-muted/40 text-foreground hover:bg-muted"
          } disabled:opacity-60`}
        >
          {servesAllAreas && <Check className="h-4 w-4 flex-shrink-0" />}
          <span>{allLabel}</span>
        </button>

        {areas.map((area) => {
          const active = !servesAllAreas && selectedSlugs.includes(area.slug);
          return (
            <button
              key={area.slug}
              type="button"
              disabled={disabled}
              aria-pressed={active}
              onClick={() => toggleArea(area.slug)}
              className={`min-h-[44px] px-4 py-2 rounded-xl border text-xs sm:text-sm font-semibold inline-flex items-center gap-2 transition-all ${
                active
                  ? "border-blue-600 bg-blue-600 text-white shadow-sm"
                  : "border-border bg-muted/40 text-foreground hover:bg-muted"
              } disabled:opacity-60`}
            >
              {active && <Check className="h-4 w-4 flex-shrink-0" />}
              <span>{getLocalizedAreaName(area, locale)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
