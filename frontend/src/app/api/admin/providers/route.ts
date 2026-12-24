import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getAuthenticatedUser } from "@/lib/jwt";

function formatMaskedNumber(type: string | null, last4: string | null): string | null {
  if (!last4) return null;
  if (type === "Aadhaar Card") {
    return `XXXX-XXXX-${last4}`;
  }
  if (type === "PAN Card") {
    return `XXXXXX${last4}`;
  }
  return `XXXX-${last4}`;
}

export async function GET(request: Request) {
  try {
    // 1. Strict server-side admin check
    const authUser = await getAuthenticatedUser(request);
    if (!authUser || authUser.role !== "admin") {
      return NextResponse.json(
        { error: "Forbidden: Administrator privileges required." },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(request.url);
    const statusFilter = searchParams.get("status")?.toLowerCase()?.trim();

    let sql = `
      SELECT 
        sp.id, 
        sp.name, 
        sp.email, 
        sp.phone,
        sp.serves_all_areas,
        sp.is_verified, 
        sp.verification_status, 
        sp.rejection_reason, 
        sp.created_at, 
        sp.verified_at, 
        sp.verified_by,
        COALESCE(
          (SELECT string_agg(DISTINCT COALESCE(NULLIF(s.category, ''), s.title), ', ')
           FROM services s WHERE s.provider_id = sp.id),
          ''
        ) AS service_names,
        COALESCE(
          (SELECT string_agg(DISTINCT sa.name, ', ')
           FROM provider_service_areas psa
           JOIN service_areas sa ON sa.id = psa.area_id
           WHERE psa.provider_id = sp.id),
          ''
        ) AS area_names
      FROM service_providers sp
    `;
    const params: any[] = [];

    if (statusFilter && ["pending", "verified", "rejected", "unverified"].includes(statusFilter)) {
      if (statusFilter === "pending") {
        sql += " WHERE (COALESCE(sp.verification_status, 'pending') NOT IN ('verified', 'rejected') AND sp.is_verified IS NOT TRUE)";
      } else if (statusFilter === "verified") {
        sql += " WHERE (sp.verification_status = 'verified' OR sp.is_verified = TRUE)";
      } else if (statusFilter === "rejected") {
        sql += " WHERE sp.verification_status = 'rejected'";
      } else {
        sql += " WHERE sp.verification_status = $1";
        params.push(statusFilter);
      }
    }

    sql += " ORDER BY sp.created_at DESC NULLS LAST, sp.id DESC";

    const result = await query(sql, params);

    const providers = result.rows.map((row: any) => {
      const isApproved = row.verification_status === "verified" || row.is_verified === true;
      const normalizedStatus = isApproved
        ? "verified"
        : row.verification_status === "rejected"
          ? "rejected"
          : "pending";
      const areaDisplay = row.area_names
        ? row.area_names
        : row.serves_all_areas
          ? "All Belagavi"
          : "Not selected";

      return {
        id: row.id,
        name: row.name,
        email: row.email,
        phone: row.phone,
        services: row.service_names || "Not listed",
        areas: areaDisplay,
        isVerified: isApproved,
        verificationStatus: normalizedStatus,
        rejectionReason: row.rejection_reason || null,
        createdAt: row.created_at,
        verifiedAt: row.verified_at,
        verifiedBy: row.verified_by
      };
    });

    return NextResponse.json({
      success: true,
      count: providers.length,
      providers
    });
  } catch (error: any) {
    console.error("Admin list providers error:", error?.message || error);
    return NextResponse.json(
      { error: "Failed to list service providers." },
      { status: 500 }
    );
  }
}

