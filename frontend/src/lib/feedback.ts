export const ALLOWED_FEEDBACK_CATEGORIES = [
  "general",
  "booking_flow",
  "calling_chat",
  "location_tracking",
  "provider_quality",
  "feature_request",
  "bug_report",
  "navigation",
  "registration",
  "performance",
  "provider_dashboard",
  "job_portal",
] as const;

export const ALLOWED_FEEDBACK_MODULES = [
  "general",
  "navigation",
  "registration",
  "performance",
  "booking",
  "calling_chat",
  "location_tracking",
  "provider_dashboard",
  "job_portal",
] as const;

export const ALLOWED_ISSUE_TYPES = [
  "general",
  "bug",
  "feature_request",
  "usability",
] as const;

export const ALLOWED_FEEDBACK_STATUSES = [
  "new",
  "reviewed",
  "in_progress",
  "resolved",
  "closed",
] as const;

export const ALLOWED_FEEDBACK_PRIORITIES = [
  "low",
  "medium",
  "high",
  "critical",
] as const;

export type FeedbackStatus = (typeof ALLOWED_FEEDBACK_STATUSES)[number];
export type FeedbackPriority = (typeof ALLOWED_FEEDBACK_PRIORITIES)[number];

export function parseOptionalRating(val: unknown): { valid: true; value: number | null } | { valid: false; error: string } {
  if (val === undefined || val === null || val === "") {
    return { valid: true, value: null };
  }
  const n = Number(val);
  if (!Number.isInteger(n) || n < 1 || n > 5) {
    return { valid: false, error: "Ratings must be whole numbers between 1 and 5." };
  }
  return { valid: true, value: n };
}

/**
 * Neutralize spreadsheet formula injection (=, +, -, @, tab, CR) and escape RFC-4180 CSV cells.
 */
export function sanitizeCsvCell(raw: unknown): string {
  if (raw === null || raw === undefined) return '""';
  let str = String(raw).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  const escaped = str.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function formatFeedbackCsv(rows: Record<string, unknown>[]): string {
  const headers = [
    "ID",
    "Submitted At",
    "User Role",
    "Category",
    "Module",
    "Issue Type",
    "Overall Rating",
    "Ease Of Use",
    "Navigation",
    "Performance",
    "Module Rating",
    "Status",
    "Priority",
    "Assigned To",
    "Comments",
    "User Response",
    "Resolution Notes",
    "Resolved At",
  ];
  const lines = [headers.map(sanitizeCsvCell).join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.id,
        r.created_at,
        r.user_role,
        r.category,
        r.module,
        r.issue_type,
        r.rating,
        r.ease_of_use_rating,
        r.navigation_rating,
        r.performance_rating,
        r.module_rating,
        r.status,
        r.priority,
        r.assigned_to,
        r.message,
        r.user_response,
        r.resolution_notes,
        r.resolved_at,
      ]
        .map(sanitizeCsvCell)
        .join(",")
    );
  }
  return lines.join("\r\n");
}

export function formatUsabilityCsv(rows: Record<string, unknown>[]): string {
  const headers = [
    "ID",
    "Submitted At",
    "Tester ID",
    "Tester Role",
    "Assigned Task",
    "Completed",
    "Time Taken (s)",
    "Assistance Required",
    "Satisfaction Rating",
    "Difficulties",
    "Suggestions",
  ];
  const lines = [headers.map(sanitizeCsvCell).join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.id,
        r.created_at,
        r.tester_id,
        r.tester_role,
        r.assigned_task,
        r.completed ? "Yes" : "No",
        r.time_taken_seconds,
        r.assistance_required ? "Yes" : "No",
        r.satisfaction_rating,
        r.difficulties,
        r.suggestions,
      ]
        .map(sanitizeCsvCell)
        .join(",")
    );
  }
  return lines.join("\r\n");
}
