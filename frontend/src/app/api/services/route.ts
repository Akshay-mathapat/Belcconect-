import { assertCsrfOrigin } from "@/lib/csrf";
import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getAuthenticatedUser } from "@/lib/jwt";
import { enforcePolicyRateLimit, RATE_LIMIT_POLICIES } from "@/lib/rateLimit";

export async function GET(request: Request) {
  try {
    const searchBlocked = await enforcePolicyRateLimit(RATE_LIMIT_POLICIES.providerSearch, request);
    if (searchBlocked) {
      return searchBlocked;
    }

    const { searchParams } = new URL(request.url);
    const providerId = searchParams.get("providerId");
    const category = searchParams.get("category");
    const searchQuery = searchParams.get("query");
    const areaSlug = searchParams.get("area")?.trim().toLowerCase() || "";

    let areaId: number | null = null;
    if (areaSlug) {
      const areaRes = await query(
        "SELECT id, slug FROM service_areas WHERE slug = $1 AND is_active = TRUE LIMIT 1",
        [areaSlug]
      );
      if (areaRes.rows.length === 0) {
        return NextResponse.json(
          { error: `Unknown service area: ${areaSlug}` },
          { status: 400 }
        );
      }
      areaId = areaRes.rows[0].id;
    }

    const authUser = await getAuthenticatedUser(request);
    let baseWhere = "WHERE s.is_available = TRUE";
    const queryParams: any[] = [];
    let paramIndex = 1;

    if (providerId) {
      baseWhere += ` AND s.provider_id = $${paramIndex++}`;
      queryParams.push(providerId);

      // Only the provider themselves or an admin can view services of an unverified provider
      const isOwnerOrAdmin = authUser && (authUser.userId === providerId || authUser.role === "admin");
      if (!isOwnerOrAdmin) {
        baseWhere += " AND u.verification_status = 'verified'";
      }
    } else {
      // Marketplace customer discovery: show only services from currently available and verified providers
      baseWhere += " AND u.is_available = TRUE AND u.verification_status = 'verified'";
    }

    if (category) {
      baseWhere += ` AND LOWER(s.category) = LOWER($${paramIndex++})`;
      queryParams.push(category);
    }

    if (searchQuery) {
      const formattedSearch = `%${searchQuery}%`;
      baseWhere += ` AND (LOWER(s.name) LIKE LOWER($${paramIndex}) OR LOWER(u.name) LIKE LOWER($${paramIndex}) OR LOWER(s.description) LIKE LOWER($${paramIndex}))`;
      queryParams.push(formattedSearch);
      paramIndex++;
    }

    let areaPriorityExpr = "0 as area_match_priority";
    let outerOrderBy = "ORDER BY created_at DESC, id DESC";

    if (areaId !== null) {
      const areaParamIndex = paramIndex++;
      queryParams.push(areaId);
      baseWhere += ` AND (u.serves_all_areas = TRUE OR EXISTS (SELECT 1 FROM provider_service_areas psa WHERE psa.provider_id = u.id AND psa.area_id = $${areaParamIndex}))`;
      areaPriorityExpr = `CASE WHEN EXISTS (SELECT 1 FROM provider_service_areas psa WHERE psa.provider_id = u.id AND psa.area_id = $${areaParamIndex}) THEN 0 ELSE 1 END as area_match_priority`;
      outerOrderBy = "ORDER BY area_match_priority ASC, created_at DESC, id DESC";
    }

    const sql = `
      WITH ranked_services AS (
        SELECT s.*, u.name as provider_name, u.avatar as provider_avatar, u.phone as provider_phone,
               u.is_available as provider_is_available,
               u.is_verified as provider_is_verified,
               u.verification_status as provider_verification_status,
               u.serves_all_areas as provider_serves_all_areas,
               COALESCE(
                 (SELECT ARRAY(
                   SELECT sa.slug
                   FROM provider_service_areas psa
                   JOIN service_areas sa ON sa.id = psa.area_id
                   WHERE psa.provider_id = u.id AND sa.is_active = TRUE
                   ORDER BY sa.sort_order ASC, sa.id ASC
                   LIMIT 10
                 )),
                 ARRAY[]::text[]
               ) as provider_area_slugs,
               ${areaPriorityExpr},
               (SELECT COUNT(*) FROM bookings b WHERE b.service_name = s.name AND b.provider_id = s.provider_id) as bookings_count,
               (SELECT COUNT(*) FROM bookings b WHERE b.service_name = s.name AND b.provider_id = s.provider_id AND b.rating IS NOT NULL AND b.rating > 0) as reviews_count,
               (SELECT ROUND(AVG(b.rating), 1) FROM bookings b WHERE b.service_name = s.name AND b.provider_id = s.provider_id AND b.rating IS NOT NULL) as avg_rating,
               ROW_NUMBER() OVER (
                 PARTITION BY s.provider_id, LOWER(s.category), LOWER(TRIM(s.name))
                 ORDER BY s.created_at DESC, s.id DESC
               ) as rn
        FROM services s
        JOIN service_providers u ON s.provider_id = u.id
        ${baseWhere}
      )
      SELECT * FROM ranked_services
      WHERE rn = 1
      ${outerOrderBy}
    `;

    const res = await query(sql, queryParams);
    
    // Map DB rows to Frontend ServiceItem type with safe provider trust attributes
    const services = res.rows.map((row: any) => ({
      id: row.id,
      name: row.name,
      category: row.category,
      subcategory: row.subcategory || "",
      description: row.description || "",
      isAvailable: row.is_available,
      providerId: row.provider_id,
      providerName: row.provider_name,
      providerAvatar: row.provider_avatar,
      providerPhone: row.provider_phone,
      providerIsAvailable: Boolean(row.provider_is_available),
      isVerified: row.provider_verification_status === "verified",
      verificationStatus: row.provider_verification_status || "unverified",
      servesAllAreas: Boolean(row.provider_serves_all_areas),
      areaSlugs: Array.isArray(row.provider_area_slugs) ? row.provider_area_slugs.slice(0, 10) : [],
      bookingsCount: Number(row.bookings_count || 0),
      reviewsCount: Number(row.reviews_count || 0),
      rating: row.avg_rating ? Number(row.avg_rating) : 0.0
    }));

    return NextResponse.json(services);
  } catch (error: any) {
    console.error("Error fetching services:", error);
    return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const csrfError = await assertCsrfOrigin(request);
  if (csrfError) return csrfError;

  try {
    const authUser = await getAuthenticatedUser(request);
    if (!authUser) {
      return NextResponse.json({ error: "Unauthorized: Missing authentication token" }, { status: 401 });
    }

    if (authUser.role !== "provider" && authUser.role !== "admin") {
      return NextResponse.json({ error: "Provider account required" }, { status: 403 });
    }

    const body = await request.json();
    const { name, category, subcategory, description } = body;
    const providerId = authUser.userId;

    if (!name || !category) {
      return NextResponse.json({ error: "Service name and category are required" }, { status: 400 });
    }

    // Check for existing service with same provider, category, and normalized name
    const existing = await query(
      `SELECT id FROM services
       WHERE provider_id = $1 AND LOWER(category) = LOWER($2) AND LOWER(TRIM(name)) = LOWER(TRIM($3))
       LIMIT 1`,
      [providerId, category, name]
    );

    let targetServiceId = `SRV-${Date.now()}`;
    if (existing.rows.length > 0) {
      targetServiceId = existing.rows[0].id;
      await query(
        `UPDATE services
         SET is_available = TRUE,
             description = COALESCE(NULLIF($1, ''), description),
             subcategory = COALESCE(NULLIF($2, ''), subcategory)
         WHERE id = $3`,
        [description || null, subcategory || null, targetServiceId]
      );
    } else {
      await query(
        `INSERT INTO services (id, provider_id, name, category, subcategory, description, is_available)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [targetServiceId, providerId, name, category, subcategory || null, description || null, true]
      );
    }

    // Fetch the newly created or updated service with joined provider details
    const res = await query(
      `SELECT s.*, u.name as provider_name, u.avatar as provider_avatar, u.phone as provider_phone
       FROM services s
       JOIN service_providers u ON s.provider_id = u.id
       WHERE s.id = $1`,
      [targetServiceId]
    );

    const row = res.rows[0];
    const createdService = {
      id: row.id,
      name: row.name,
      category: row.category,
      subcategory: row.subcategory || "",
      description: row.description || "",
      isAvailable: row.is_available,
      providerId: row.provider_id,
      providerName: row.provider_name,
      providerAvatar: row.provider_avatar,
      providerPhone: row.provider_phone,
      bookingsCount: 0,
      rating: 0.0
    };

    return NextResponse.json({ success: true, service: createdService });
  } catch (error: any) {
    console.error("Error creating service:", error);
    return NextResponse.json({ error: error.message || "Internal Server Error" }, { status: 500 });
  }
}
