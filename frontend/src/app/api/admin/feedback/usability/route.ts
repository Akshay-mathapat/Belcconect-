import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getAuthenticatedUser } from "@/lib/jwt";
import { formatUsabilityCsv } from "@/lib/feedback";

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
    const exportType = (url.searchParams.get("export") || "").trim().toLowerCase();

    const res = await query(
      `SELECT id, tester_id, tester_role, assigned_task, completed, time_taken_seconds,
              assistance_required, difficulties, satisfaction_rating, suggestions, created_at
       FROM public.usability_test_sessions
       ORDER BY created_at DESC
       LIMIT 200`
    );

    const rows = res.rows;

    if (exportType === "csv") {
      const csv = formatUsabilityCsv(rows);
      return new NextResponse(csv, {
        status: 200,
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="belconnect-usability-sessions-${new Date().toISOString().slice(0, 10)}.csv"`,
          "Cache-Control": "no-store",
        },
      });
    }

    const total = rows.length;
    const completedCount = rows.filter((r: { completed: boolean }) => r.completed).length;

    return NextResponse.json(
      {
        success: true,
        items: rows,
        summary: {
          totalSessions: total,
          completedCount,
          completionRatePct: total > 0 ? Math.round((completedCount / total) * 100) : null,
        },
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error: unknown) {
    console.error("Error fetching admin usability test sessions:", error);
    return NextResponse.json(
      { error: "Failed to load usability test sessions." },
      { status: 500 }
    );
  }
}
