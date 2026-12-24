import { assertCsrfOrigin } from "@/lib/csrf";
import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getAuthenticatedUser } from "@/lib/jwt";
import {
  ALLOWED_FEEDBACK_CATEGORIES,
  ALLOWED_FEEDBACK_PRIORITIES,
  ALLOWED_FEEDBACK_STATUSES,
} from "@/lib/feedback";

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const csrfError = await assertCsrfOrigin(request);
  if (csrfError) return csrfError;

  try {
    const authUser = await getAuthenticatedUser(request);
    if (!authUser || authUser.role !== "admin") {
      return NextResponse.json(
        { error: "Forbidden: Administrator privileges required." },
        { status: 403 }
      );
    }

    const { id } = await context.params;
    const body = await request.json().catch(() => ({}));
    const {
      status,
      priority,
      category,
      internalNotes,
      userResponse,
      resolutionNotes,
      assignedTo,
    } = body;

    if (status !== undefined && !(ALLOWED_FEEDBACK_STATUSES as readonly string[]).includes(String(status))) {
      return NextResponse.json({ error: "Invalid feedback status." }, { status: 400 });
    }
    if (priority !== undefined && !(ALLOWED_FEEDBACK_PRIORITIES as readonly string[]).includes(String(priority))) {
      return NextResponse.json({ error: "Invalid feedback priority." }, { status: 400 });
    }
    if (category !== undefined && !(ALLOWED_FEEDBACK_CATEGORIES as readonly string[]).includes(String(category))) {
      return NextResponse.json({ error: "Invalid feedback category." }, { status: 400 });
    }

    const existingRes = await query(
      "SELECT id, status FROM public.app_feedback WHERE id = $1 LIMIT 1",
      [id]
    );
    if (existingRes.rows.length === 0) {
      return NextResponse.json({ error: "Feedback item not found." }, { status: 404 });
    }

    const nextStatus = status !== undefined ? String(status) : existingRes.rows[0].status;
    const isTerminal = nextStatus === "resolved" || nextStatus === "closed";

    const updateRes = await query(
      `UPDATE public.app_feedback
       SET status = COALESCE($1, status),
           priority = COALESCE($2, priority),
           category = COALESCE($3, category),
           internal_notes = COALESCE($4, internal_notes),
           user_response = COALESCE($5, user_response),
           resolution_notes = COALESCE($6, resolution_notes),
           assigned_to = COALESCE($7, assigned_to),
           resolved_at = CASE WHEN $8 THEN COALESCE(resolved_at, NOW()) ELSE NULL END,
           updated_at = NOW()
       WHERE id = $9
       RETURNING id, status, priority, category, internal_notes, user_response, resolution_notes, assigned_to, resolved_at, updated_at`,
      [
        status !== undefined ? String(status) : null,
        priority !== undefined ? String(priority) : null,
        category !== undefined ? String(category) : null,
        internalNotes !== undefined ? String(internalNotes).slice(0, 3000) : null,
        userResponse !== undefined ? String(userResponse).slice(0, 2000) : null,
        resolutionNotes !== undefined ? String(resolutionNotes).slice(0, 2000) : null,
        assignedTo !== undefined ? String(assignedTo).slice(0, 120) : null,
        isTerminal,
        id,
      ]
    );

    return NextResponse.json({
      success: true,
      item: updateRes.rows[0],
    });
  } catch (error: unknown) {
    console.error("Error updating feedback issue:", error);
    return NextResponse.json(
      { error: "Failed to update feedback item." },
      { status: 500 }
    );
  }
}
