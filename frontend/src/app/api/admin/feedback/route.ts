import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getAuthenticatedUser } from "@/lib/jwt";
import { formatFeedbackCsv } from "@/lib/feedback";

export async function GET(request: Request) {
  try {
    const authUser = await getAuthenticatedUser(request);
    if (!authUser || authUser.role !== "admin") {
      return NextResponse.json(
        { error: "Forbidden: Administrator privileges required." },
        { status: 403 }
      );
    }

    const url = new URL(request.url);
    const search = (url.searchParams.get("search") || "").trim();
    const role = (url.searchParams.get("role") || "").trim();
    const category = (url.searchParams.get("category") || "").trim();
    const moduleFilter = (url.searchParams.get("module") || "").trim();
    const rating = (url.searchParams.get("rating") || "").trim();
    const priority = (url.searchParams.get("priority") || "").trim();
    const status = (url.searchParams.get("status") || "").trim();
    const dateFrom = (url.searchParams.get("dateFrom") || "").trim();
    const dateTo = (url.searchParams.get("dateTo") || "").trim();
    const exportType = (url.searchParams.get("export") || "").trim().toLowerCase();

    const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(url.searchParams.get("limit") || "20", 10) || 20));
    const offset = (page - 1) * limit;

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (search) {
      params.push(`%${search}%`);
      conditions.push(`(message ILIKE $${params.length} OR category ILIKE $${params.length} OR module ILIKE $${params.length})`);
    }
    if (role) {
      params.push(role);
      conditions.push(`user_role = $${params.length}`);
    }
    if (category) {
      params.push(category);
      conditions.push(`category = $${params.length}`);
    }
    if (moduleFilter) {
      params.push(moduleFilter);
      conditions.push(`module = $${params.length}`);
    }
    if (rating) {
      const rNum = parseInt(rating, 10);
      if (Number.isInteger(rNum) && rNum >= 1 && rNum <= 5) {
        params.push(rNum);
        conditions.push(`rating = $${params.length}`);
      }
    }
    if (priority) {
      params.push(priority);
      conditions.push(`priority = $${params.length}`);
    }
    if (status) {
      params.push(status);
      conditions.push(`status = $${params.length}`);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
      params.push(dateFrom);
      conditions.push(`created_at >= $${params.length}::date`);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
      params.push(dateTo);
      conditions.push(`created_at < ($${params.length}::date + INTERVAL '1 day')`);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";

    if (exportType === "csv") {
      const csvRes = await query(
        `SELECT id, user_role, category, module, issue_type, rating,
                ease_of_use_rating, navigation_rating, performance_rating, module_rating,
                message, status, priority, assigned_to, user_response, resolution_notes,
                resolved_at, created_at
         FROM public.app_feedback
         ${whereSql}
         ORDER BY created_at DESC
         LIMIT 2000`,
        params
      );
      const csv = formatFeedbackCsv(csvRes.rows);
      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="belconnect-feedback-${new Date().toISOString().slice(0, 10)}.csv"`,
          "Cache-Control": "no-store",
        },
      });
    }

    const countRes = await query(
      `SELECT COUNT(*)::int AS total FROM public.app_feedback ${whereSql}`,
      params
    );
    const total = countRes.rows[0]?.total || 0;

    const listRes = await query(
      `SELECT id, user_id, user_role, category, module, issue_type, rating,
              ease_of_use_rating, navigation_rating, performance_rating, module_rating,
              message, status, priority, internal_notes, user_response, resolution_notes,
              assigned_to, resolved_at, updated_at, created_at
       FROM public.app_feedback
       ${whereSql}
       ORDER BY created_at DESC
       LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, limit, offset]
    );

    const summaryRes = await query(`
      SELECT
        COUNT(*)::int AS total_submissions,
        ROUND(AVG(rating)::numeric, 2) AS avg_rating,
        COUNT(rating)::int AS rated_count,
        COUNT(*) FILTER (WHERE status IN ('new', 'reviewed', 'in_progress'))::int AS open_issues,
        COUNT(*) FILTER (WHERE status IN ('resolved', 'closed'))::int AS resolved_issues,
        COUNT(*) FILTER (WHERE issue_type = 'bug' OR category = 'bug_report')::int AS bug_reports,
        COUNT(*) FILTER (WHERE issue_type = 'feature_request' OR category = 'feature_request')::int AS feature_requests
      FROM public.app_feedback
    `);

    const distRes = await query(`
      SELECT rating, COUNT(*)::int AS count
      FROM public.app_feedback
      WHERE rating IS NOT NULL
      GROUP BY rating
      ORDER BY rating DESC
    `);

    const roleRes = await query(`
      SELECT user_role AS role, COUNT(*)::int AS count, ROUND(AVG(rating)::numeric, 2) AS avg_rating
      FROM public.app_feedback
      GROUP BY user_role
      ORDER BY count DESC
    `);

    const moduleRes = await query(`
      SELECT module, COUNT(*)::int AS count, ROUND(AVG(rating)::numeric, 2) AS avg_rating
      FROM public.app_feedback
      GROUP BY module
      ORDER BY count DESC
    `);

    const trendRes = await query(`
      SELECT TO_CHAR(created_at::date, 'YYYY-MM-DD') AS day, COUNT(*)::int AS count
      FROM public.app_feedback
      WHERE created_at >= NOW() - INTERVAL '30 days'
      GROUP BY created_at::date
      ORDER BY created_at::date ASC
    `);

    const s = summaryRes.rows[0] || {};
    const totalCount = Number(s.total_submissions || 0);
    const resolvedCount = Number(s.resolved_issues || 0);

    return NextResponse.json(
      {
        success: true,
        items: listRes.rows,
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
        summary: {
          totalSubmissions: totalCount,
          avgRating: s.avg_rating !== null ? Number(s.avg_rating) : null,
          ratedCount: Number(s.rated_count || 0),
          openIssues: Number(s.open_issues || 0),
          resolvedIssues: resolvedCount,
          resolutionRatePct: totalCount > 0 ? Math.round((resolvedCount / totalCount) * 100) : 0,
          bugReports: Number(s.bug_reports || 0),
          featureRequests: Number(s.feature_requests || 0),
          ratingDistribution: distRes.rows,
          roleSatisfaction: roleRes.rows,
          moduleSatisfaction: moduleRes.rows,
          dailyTrend: trendRes.rows,
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error: unknown) {
    console.error("Error loading admin feedback dashboard:", error);
    return NextResponse.json(
      { error: "Failed to load feedback analytics." },
      { status: 500 }
    );
  }
}
