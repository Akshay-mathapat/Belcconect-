import { NextResponse } from "next/server";
import { query } from "@/lib/db";

/**
 * GET /api/areas
 * Public, cacheable list of active Belagavi service areas with localized names.
 */
export async function GET() {
  try {
    const res = await query(
      `SELECT id, slug, name_en, name_hi, name_kn, name_mr, sort_order
       FROM service_areas
       WHERE is_active = TRUE
       ORDER BY sort_order ASC, id ASC`
    );

    return NextResponse.json(
      { areas: res.rows },
      {
        headers: {
          "Cache-Control": "public, max-age=300, stale-while-revalidate=600"
        }
      }
    );
  } catch (error: any) {
    console.error("Error fetching service areas:", error);
    return NextResponse.json(
      { error: error.message || "Failed to fetch service areas" },
      { status: 500 }
    );
  }
}
