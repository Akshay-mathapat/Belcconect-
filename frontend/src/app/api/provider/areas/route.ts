import { assertCsrfOrigin } from "@/lib/csrf";
import { NextResponse } from "next/server";
import { getPool, query } from "@/lib/db";
import { getAuthenticatedUser } from "@/lib/jwt";

const MAX_PROVIDER_AREAS = 10;

/**
 * GET /api/provider/areas
 * Returns the authenticated provider's servesAllAreas flag and areaSlugs (max 10).
 */
export async function GET(request: Request) {
  try {
    const authUser = await getAuthenticatedUser(request);
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized: Missing authentication token" }, { status: 401 });
    }

    if (authUser.role !== "provider" && authUser.role !== "admin") {
      return NextResponse.json({ error: "Forbidden: Provider account required" }, { status: 403 });
    }

    const providerId = authUser.userId;
    const provRes = await query(
      "SELECT id, serves_all_areas FROM service_providers WHERE id = $1",
      [providerId]
    );

    if (provRes.rows.length === 0) {
      return NextResponse.json({ error: "Provider not found in database" }, { status: 404 });
    }

    const areasRes = await query(
      `SELECT sa.slug
       FROM provider_service_areas psa
       JOIN service_areas sa ON sa.id = psa.area_id
       WHERE psa.provider_id = $1 AND sa.is_active = TRUE
       ORDER BY sa.sort_order ASC, sa.id ASC
       LIMIT $2`,
      [providerId, MAX_PROVIDER_AREAS]
    );

    return NextResponse.json({
      success: true,
      providerId,
      servesAllAreas: Boolean(provRes.rows[0].serves_all_areas),
      areaSlugs: areasRes.rows.map((r: any) => r.slug)
    });
  } catch (error: unknown) {
    console.error("Error fetching provider areas:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

async function handleUpdateProviderAreas(request: Request) {
  const csrfError = await assertCsrfOrigin(request);
  if (csrfError) return csrfError;

  try {
    const authUser = await getAuthenticatedUser(request);
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized: Missing authentication token" }, { status: 401 });
    }

    if (authUser.role !== "provider" && authUser.role !== "admin") {
      return NextResponse.json({ error: "Forbidden: Provider account required" }, { status: 403 });
    }

    const body = await request.json().catch(() => ({}));
    const servesAllAreas = typeof body.servesAllAreas === "boolean" ? body.servesAllAreas : false;
    const rawSlugs: unknown = body.areaSlugs ?? [];

    if (!Array.isArray(rawSlugs)) {
      return NextResponse.json({ error: "areaSlugs must be an array of area slugs" }, { status: 400 });
    }

    const normalizedSlugs = Array.from(
      new Set(
        rawSlugs
          .filter((s): s is string => typeof s === "string")
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean)
      )
    );

    if (normalizedSlugs.length > MAX_PROVIDER_AREAS) {
      return NextResponse.json(
        { error: `You can select at most ${MAX_PROVIDER_AREAS} service areas.` },
        { status: 400 }
      );
    }

    if (!servesAllAreas && normalizedSlugs.length === 0) {
      return NextResponse.json(
        { error: "Select at least one service area or enable All Belagavi." },
        { status: 400 }
      );
    }

    // Validate all slugs exist and are active
    let matchedAreaRows: { id: number; slug: string }[] = [];
    if (normalizedSlugs.length > 0) {
      const areaRes = await query(
        `SELECT id, slug
         FROM service_areas
         WHERE slug = ANY($1::text[]) AND is_active = TRUE
         ORDER BY sort_order ASC, id ASC`,
        [normalizedSlugs]
      );
      matchedAreaRows = areaRes.rows;

      const foundSet = new Set(matchedAreaRows.map((r) => r.slug));
      const unknownSlugs = normalizedSlugs.filter((s) => !foundSet.has(s));
      if (unknownSlugs.length > 0) {
        return NextResponse.json(
          { error: `Unknown service area(s): ${unknownSlugs.join(", ")}` },
          { status: 400 }
        );
      }
    }

    const providerId = authUser.userId;
    const client = await getPool().connect();

    try {
      await client.query("BEGIN");

      const provUpdate = await client.query(
        "UPDATE service_providers SET serves_all_areas = $1 WHERE id = $2 RETURNING id",
        [servesAllAreas, providerId]
      );
      if (provUpdate.rows.length === 0) {
        await client.query("ROLLBACK");
        return NextResponse.json({ error: "Provider not found in database" }, { status: 404 });
      }

      await client.query("DELETE FROM provider_service_areas WHERE provider_id = $1", [providerId]);

      if (matchedAreaRows.length > 0) {
        const areaIds = matchedAreaRows.map((r) => r.id);
        await client.query(
          `INSERT INTO provider_service_areas (provider_id, area_id)
           SELECT $1, UNNEST($2::int[])
           ON CONFLICT (provider_id, area_id) DO NOTHING`,
          [providerId, areaIds]
        );
      }

      await client.query("COMMIT");

      return NextResponse.json({
        success: true,
        providerId,
        servesAllAreas,
        areaSlugs: matchedAreaRows.map((r) => r.slug)
      });
    } catch (txError) {
      await client.query("ROLLBACK");
      throw txError;
    } finally {
      client.release();
    }
  } catch (error: unknown) {
    console.error("Error updating provider areas:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  const csrfError = await assertCsrfOrigin(request);
  if (csrfError) return csrfError;
  return handleUpdateProviderAreas(request);
}

export async function PATCH(request: Request) {
  const csrfError = await assertCsrfOrigin(request);
  if (csrfError) return csrfError;
  return handleUpdateProviderAreas(request);
}
