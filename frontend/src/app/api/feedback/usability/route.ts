import { assertCsrfOrigin } from "@/lib/csrf";
import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getAuthenticatedUser } from "@/lib/jwt";
import { checkRateLimit } from "@/lib/rateLimit";
import { parseOptionalRating } from "@/lib/feedback";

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
    console.error("Error fetching usability test sessions:", error);
    return NextResponse.json(
      { error: "Failed to load usability test sessions." },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const csrfError = await assertCsrfOrigin(request);
  if (csrfError) return csrfError;

  const rateLimit = await checkRateLimit(request, 15, 15 * 60 * 1000);
  if (!rateLimit.isAllowed && rateLimit.response) {
    return rateLimit.response;
  }

  try {
    const authUser = await getAuthenticatedUser(request);
    if (!authUser) {
      return NextResponse.json(
        { error: "Unauthorized: Sign in required to submit usability test evaluation." },
        { status: 401 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const {
      assignedTask,
      completed,
      timeTakenSeconds,
      assistanceRequired,
      difficulties,
      satisfactionRating,
      suggestions,
    } = body;

    if (!assignedTask || typeof assignedTask !== "string" || !assignedTask.trim()) {
      return NextResponse.json({ error: "Assigned task is required." }, { status: 400 });
    }
    if (typeof completed !== "boolean") {
      return NextResponse.json({ error: "Completion status (true/false) is required." }, { status: 400 });
    }

    const parsedSat = parseOptionalRating(satisfactionRating);
    if (!parsedSat.valid) {
      return NextResponse.json({ error: parsedSat.error }, { status: 400 });
    }

    let parsedSeconds: number | null = null;
    if (timeTakenSeconds !== undefined && timeTakenSeconds !== null && timeTakenSeconds !== "") {
      const sec = Number(timeTakenSeconds);
      if (!Number.isInteger(sec) || sec < 0 || sec > 86400) {
        return NextResponse.json({ error: "Time taken must be a non-negative integer (seconds)." }, { status: 400 });
      }
      parsedSeconds = sec;
    }

    const id = `ut-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    await query(
      `INSERT INTO public.usability_test_sessions (
         id, tester_id, tester_role, assigned_task, completed, time_taken_seconds,
         assistance_required, difficulties, satisfaction_rating, suggestions
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        id,
        authUser.userId,
        authUser.role || "user",
        assignedTask.trim().slice(0, 255),
        completed,
        parsedSeconds,
        Boolean(assistanceRequired),
        typeof difficulties === "string" ? difficulties.trim().slice(0, 2000) : null,
        parsedSat.value,
        typeof suggestions === "string" ? suggestions.trim().slice(0, 2000) : null,
      ]
    );

    return NextResponse.json({
      success: true,
      id,
      message: "Usability evaluation recorded. Thank you for testing BelConnect.",
    });
  } catch (error: unknown) {
    console.error("Error saving usability session:", error);
    return NextResponse.json(
      { error: "Failed to save usability evaluation." },
      { status: 500 }
    );
  }
}
