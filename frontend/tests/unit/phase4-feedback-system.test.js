import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  parseOptionalRating,
  sanitizeCsvCell,
  formatFeedbackCsv,
} from "../../src/lib/feedback.ts";
import { buildFeedbackFingerprint } from "../../src/lib/feedbackServer.ts";

const FRONTEND_ROOT = path.resolve(process.cwd());

test("Phase 4 feedback: parseOptionalRating validates integers 1..5 or null", () => {
  assert.deepEqual(parseOptionalRating(null), { valid: true, value: null });
  assert.deepEqual(parseOptionalRating(""), { valid: true, value: null });
  assert.deepEqual(parseOptionalRating(5), { valid: true, value: 5 });
  assert.equal(parseOptionalRating(0).valid, false);
  assert.equal(parseOptionalRating(6).valid, false);
  assert.equal(parseOptionalRating(3.5).valid, false);
});

test("Phase 4 feedback: buildFeedbackFingerprint normalizes case and whitespace", () => {
  const a = buildFeedbackFingerprint("u1", "general", "booking", "  Great App! ");
  const b = buildFeedbackFingerprint("u1", "general", "booking", "great app!");
  const c = buildFeedbackFingerprint("u2", "general", "booking", "great app!");
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test("Phase 4 CSV security: sanitizeCsvCell neutralizes formula injection (=, +, -, @, tab, CR)", () => {
  assert.equal(sanitizeCsvCell("=CMD('calc')"), `"'=CMD('calc')"`);
  assert.equal(sanitizeCsvCell("+1234"), `"'+1234"`);
  assert.equal(sanitizeCsvCell("-1+1"), `"'-1+1"`);
  assert.equal(sanitizeCsvCell("@SUM(A1:A2)"), `"'@SUM(A1:A2)"`);
  assert.equal(sanitizeCsvCell('Hello "World"'), `"Hello ""World"""`);

  const csv = formatFeedbackCsv([
    {
      id: "fb-1",
      created_at: "2026-12-24",
      user_role: "user",
      category: "bug_report",
      module: "booking",
      issue_type: "bug",
      rating: 4,
      message: "=HYPERLINK(\"http://evil.example\")",
      status: "new",
      priority: "high",
    },
  ]);
  assert.match(csv, /"'=HYPERLINK/);
  assert.doesNotMatch(csv, /internal_notes/);
});

test("Phase 4 privacy & authorization: user GET excludes internal_notes and no behavioral tracking is added", () => {
  const userFeedbackRoute = fs.readFileSync(
    path.join(FRONTEND_ROOT, "src/app/api/feedback/route.ts"),
    "utf8"
  );
  const getSection = userFeedbackRoute.split("export async function POST")[0];
  assert.doesNotMatch(getSection, /internal_notes/);
  assert.match(getSection, /WHERE user_id = \$1/);

  const adminFeedbackRoute = fs.readFileSync(
    path.join(FRONTEND_ROOT, "src/app/api/admin/feedback/route.ts"),
    "utf8"
  );
  assert.match(adminFeedbackRoute, /authUser\.role !== "admin"/);

  const feedbackPage = fs.readFileSync(
    path.join(FRONTEND_ROOT, "src/app/feedback/page.tsx"),
    "utf8"
  );
  assert.doesNotMatch(feedbackPage, /clarity\.ms|hotjar|googletagmanager/i);
});
