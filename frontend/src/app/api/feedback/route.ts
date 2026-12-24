import { assertCsrfOrigin } from "@/lib/csrf";
import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { getAuthenticatedUser } from "@/lib/jwt";
import { checkRateLimit } from "@/lib/rateLimit";
import {
  ALLOWED_FEEDBACK_CATEGORIES,
  ALLOWED_FEEDBACK_MODULES,
  ALLOWED_ISSUE_TYPES,
  parseOptionalRating,
} from "@/lib/feedback";
import { buildFeedbackFingerprint } from "@/lib/feedbackServer";

export async function GET(request: Request) {
  try {
    const authUser = await getAuthenticatedUser(request);
    if (!authUser) {
      return NextResponse.json(
        { error: "Unauthorized: Missing authentication token" },
        { status: 401 }
      );
    }

    const res = await query(
      `SELECT id, user_role, category, module, issue_type, rating,
              ease_of_use_rating, navigation_rating, performance_rating, module_rating,
              message, status, priority, user_response, resolution_notes, resolved_at, created_at
       FROM public.app_feedback
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 100`,
      [authUser.userId]
    );

    const items = res.rows.map((r: Record<string, unknown>) => ({
      id: r.id,
      userRole: r.user_role,
      category: r.category,
      module: r.module || "general",
      issueType: r.issue_type || "general",
      rating: r.rating ?? null,
      easeOfUseRating: r.ease_of_use_rating ?? null,
      navigationRating: r.navigation_rating ?? null,
      performanceRating: r.performance_rating ?? null,
      moduleRating: r.module_rating ?? null,
      message: r.message,
      status: r.status || "new",
      priority: r.priority || "medium",
      userResponse: r.user_response || null,
      resolutionNotes: r.resolution_notes || null,
      resolvedAt: r.resolved_at || null,
      createdAt: r.created_at,
    }));

    return NextResponse.json(
      { success: true, items },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error: unknown) {
    console.error("Error fetching user feedback history:", error);
    return NextResponse.json(
      { error: "Failed to load feedback history." },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const csrfError = await assertCsrfOrigin(request);
  if (csrfError) return csrfError;

  const rateLimit = await checkRateLimit(request, 10, 15 * 60 * 1000);
  if (!rateLimit.isAllowed && rateLimit.response) {
    return rateLimit.response;
  }

  try {
    const authUser = await getAuthenticatedUser(request);
    if (!authUser) {
      return NextResponse.json(
        { error: "Unauthorized: Missing authentication token" },
        { status: 401 }
      );
    }

    const body = await request.json().catch(() => ({}));
    const {
      category,
      module: rawModule,
      issueType: rawIssueType,
      rating,
      easeOfUseRating,
      navigationRating,
      performanceRating,
      moduleRating,
      message,
      roleContext,
    } = body;

    const normalizedCategory = typeof category === "string" ? category.trim().toLowerCase() : "";
    if (!normalizedCategory || !(ALLOWED_FEEDBACK_CATEGORIES as readonly string[]).includes(normalizedCategory)) {
      return NextResponse.json(
        { error: `Invalid category. Allowed: ${ALLOWED_FEEDBACK_CATEGORIES.join(", ")}` },
        { status: 400 }
      );
    }

    const normalizedModule = typeof rawModule === "string" && rawModule.trim()
      ? rawModule.trim().toLowerCase()
      : "general";
    if (!(ALLOWED_FEEDBACK_MODULES as readonly string[]).includes(normalizedModule)) {
      return NextResponse.json(
        { error: `Invalid module. Allowed: ${ALLOWED_FEEDBACK_MODULES.join(", ")}` },
        { status: 400 }
      );
    }

    const normalizedIssueType = typeof rawIssueType === "string" && rawIssueType.trim()
      ? rawIssueType.trim().toLowerCase()
      : normalizedCategory === "feature_request"
        ? "feature_request"
        : normalizedCategory === "bug_report"
          ? "bug"
          : "general";
    if (!(ALLOWED_ISSUE_TYPES as readonly string[]).includes(normalizedIssueType)) {
      return NextResponse.json(
        { error: `Invalid issueType. Allowed: ${ALLOWED_ISSUE_TYPES.join(", ")}` },
        { status: 400 }
      );
    }

    if (!message || typeof message !== "string" || message.trim().length === 0) {
      return NextResponse.json(
        { error: "Message is required" },
        { status: 400 }
      );
    }

    const rOverall = parseOptionalRating(rating);
    if (!rOverall.valid) return NextResponse.json({ error: rOverall.error }, { status: 400 });
    const rEase = parseOptionalRating(easeOfUseRating);
    if (!rEase.valid) return NextResponse.json({ error: rEase.error }, { status: 400 });
    const rNav = parseOptionalRating(navigationRating);
    if (!rNav.valid) return NextResponse.json({ error: rNav.error }, { status: 400 });
    const rPerf = parseOptionalRating(performanceRating);
    if (!rPerf.valid) return NextResponse.json({ error: rPerf.error }, { status: 400 });
    const rMod = parseOptionalRating(moduleRating);
    if (!rMod.valid) return NextResponse.json({ error: rMod.error }, { status: 400 });

    const cleanMessage = message.trim().slice(0, 3000);
    const userRole =
      authUser.role === "user" && roleContext === "job_seeker"
        ? "job_seeker"
        : authUser.role || "user";

    const fingerprint = buildFeedbackFingerprint(
      authUser.userId,
      normalizedCategory,
      normalizedModule,
      cleanMessage
    );

    const dupRes = await query(
      `SELECT id FROM public.app_feedback
       WHERE user_id = $1
         AND submission_fingerprint = $2
         AND created_at > NOW() - INTERVAL '5 minutes'
       LIMIT 1`,
      [authUser.userId, fingerprint]
    );
    if (dupRes.rows.length > 0) {
      return NextResponse.json(
        { error: "You have already submitted this exact feedback recently." },
        { status: 409 }
      );
    }

    const feedbackId = `fb-${Date.now()}-${Math.floor(Math.random() * 10000)}`;

    await query(
      `INSERT INTO public.app_feedback (
         id, user_id, user_role, category, module, issue_type,
         rating, ease_of_use_rating, navigation_rating, performance_rating, module_rating,
         message, status, priority, submission_fingerprint
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'new', 'medium', $13)`,
      [
        feedbackId,
        authUser.userId,
        userRole,
        normalizedCategory,
        normalizedModule,
        normalizedIssueType,
        rOverall.value,
        rEase.value,
        rNav.value,
        rPerf.value,
        rMod.value,
        cleanMessage,
        fingerprint,
      ]
    );

    return NextResponse.json({
      success: true,
      id: feedbackId,
      message: "Thank you for your feedback! It helps us improve BelConnect.",
    });
  } catch (error: unknown) {
    console.error("Error submitting app feedback:", error);
    return NextResponse.json(
      { error: "Failed to submit feedback. Please try again later." },
      { status: 500 }
    );
  }
}
