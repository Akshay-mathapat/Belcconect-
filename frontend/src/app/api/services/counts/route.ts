import { NextResponse } from "next/server";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";

/**
 * GET /api/services/counts?area=<slug>
 * Returns a map of lowercase category -> count of distinct verified, available providers.
 */
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const areaSlug = searchParams.get("area")?.trim().toLowerCase() || "";

    const params: any[] = [];
    let areaClause = "";

    if (areaSlug) {
      params.push(areaSlug);
      areaClause = `
        AND (
          u.serves_all_areas = TRUE
          OR EXISTS (
            SELECT 1
            FROM provider_service_areas psa
            JOIN service_areas sa ON sa.id = psa.area_id
            WHERE psa.provider_id = u.id
              AND sa.slug = $1
              AND sa.is_active = TRUE
          )
        )
      `;
    }

    const sql = `
      SELECT LOWER(TRIM(s.category)) AS category, COUNT(DISTINCT s.provider_id)::int AS count
      FROM services s
      JOIN service_providers u ON s.provider_id = u.id
      WHERE s.is_available = TRUE
        AND u.is_available = TRUE
        AND u.verification_status = 'verified'
        ${areaClause}
      GROUP BY LOWER(TRIM(s.category))
    `;

    const res = await query(sql, params);
    const counts: Record<string, number> = {};
    for (const row of res.rows) {
      if (row.category) {
        counts[row.category] = Number(row.count) || 0;
      }
    }

    return NextResponse.json({ counts });
  } catch (error) {
    console.error("Failed to fetch category provider counts:", error);
    return NextResponse.json({ counts: {} }, { status: 200 });
  }
}
