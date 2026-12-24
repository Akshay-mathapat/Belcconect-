import { assertCsrfOrigin } from "@/lib/csrf";
import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { checkRateLimit } from "@/lib/rateLimit";

/**
 * POST /api/areas/zero-results
 * Anonymous daily aggregate counter for zero-result searches by area and category.
 * Stores no user_id and no free-text search queries. Rate-limited per IP.
 */
export async function POST(request: Request) {
  const csrfError = await assertCsrfOrigin(request);
  if (csrfError) return csrfError;

  const rl = await checkRateLimit(request, 30, 60 * 1000, "area_zero_results");
  if (!rl.isAllowed) {
    return (
      rl.response ??
      NextResponse.json(
        { error: "Too many requests. Please try again later." },
        { status: 429 }
      )
    );
  }

  try {
    const body = await request.json().catch(() => ({}));
    const rawAreaSlug = typeof body.areaSlug === "string" ? body.areaSlug.trim().toLowerCase() : "";
    const rawCategory = typeof body.category === "string" ? body.category.trim().toLowerCase().slice(0, 64) : "";

    if (!rawAreaSlug) {
      return NextResponse.json({ error: "areaSlug is required" }, { status: 400 });
    }

    if (rawAreaSlug !== "all") {
      const areaRes = await query(
        "SELECT slug FROM service_areas WHERE slug = $1 AND is_active = TRUE LIMIT 1",
        [rawAreaSlug]
      );
      if (areaRes.rows.length === 0) {
        return NextResponse.json({ error: `Unknown service area: ${rawAreaSlug}` }, { status: 400 });
      }
    }

    await query(
      `INSERT INTO area_zero_result_counts (search_date, area_slug, category, hit_count, updated_at)
       VALUES (CURRENT_DATE, $1, $2, 1, NOW())
       ON CONFLICT (search_date, area_slug, category)
       DO UPDATE SET
         hit_count = area_zero_result_counts.hit_count + 1,
         updated_at = NOW()`,
      [rawAreaSlug, rawCategory]
    );

    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    console.error("Error recording zero-result area search:", error);
    return NextResponse.json(
      { error: "Internal Server Error" },
      { status: 500 }
    );
  }
}
