import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getAuthenticatedUser } from "@/lib/jwt";

export async function GET(request: Request) {
  try {
    const authUser = await getAuthenticatedUser(request);
    if (!authUser || authUser.role !== "admin") {
      return NextResponse.json(
        { error: "Forbidden: Administrator privileges required." },
        { status: 403 }
      );
    }

    const res = await query(
      `SELECT id, tester_id, tester_role, assigned_task, completed, time_taken_seconds,
              assistance_required, difficulties, satisfaction_rating, suggestions, created_at
       FROM public.usability_test_sessions
       ORDER BY created_at DESC
       LIMIT 200`
    );

    const rows = res.rows;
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
