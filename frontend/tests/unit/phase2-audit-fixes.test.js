import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  getTodayIstParts,
  getDaysInMonth,
  getFirstWeekdayOfMonth,
  formatIsoDate,
  shiftMonth,
  classifyBookingStatus,
  groupBookingsByDate,
} from "../../src/lib/calendarUtils.ts";
import {
  validateProviderSchedule,
  parseBookingTimeRangeToMinutes,
  isSlotAllowedBySchedule,
} from "../../src/lib/providerSchedule.ts";
import {
  purgeFeedbackAndSupportForUser,
  performAccountDeletionTx,
} from "../../src/lib/accountDeletion.ts";

const FRONTEND_ROOT = path.resolve(process.cwd());

test("AUD-004: calendarUtils handles Asia/Kolkata timezone, leap years, and year transitions", () => {
  // 2026-12-31 19:00 UTC is 2027-01-01 00:30 IST
  const utcLate = new Date("2026-12-31T19:00:00.000Z");
  const istParts = getTodayIstParts(utcLate);
  assert.equal(istParts.year, 2027);
  assert.equal(istParts.month, 0);
  assert.equal(istParts.day, 1);
  assert.equal(istParts.isoDate, "2027-01-01");

  // Leap year and non-leap year February lengths
  assert.equal(getDaysInMonth(2024, 1), 29);
  assert.equal(getDaysInMonth(2026, 1), 28);
  assert.equal(getDaysInMonth(2028, 1), 29);
  assert.equal(getDaysInMonth(2100, 1), 28);
  assert.equal(getDaysInMonth(2026, 11), 31);

  // Month/year transitions
  assert.deepEqual(shiftMonth(2026, 11, 1), { year: 2027, month: 0 });
  assert.deepEqual(shiftMonth(2027, 0, -1), { year: 2026, month: 11 });

  // Weekday alignment (2026-01-01 was Thursday = 4)
  assert.equal(getFirstWeekdayOfMonth(2026, 0), 4);
  assert.equal(formatIsoDate(2026, 0, 5), "2026-01-05");
});

test("AUD-004: groupBookingsByDate filters and classifies booking statuses accurately", () => {
  const bookings = [
    { id: "B-1", date: "2026-05-10", status: "Pending" },
    { id: "B-2", date: "2026-05-10", status: "Accepted" },
    { id: "B-3", date: "2026-05-10", status: "Completed" },
    { id: "B-4", date: "2026-05-11", status: "Cancelled" },
    { id: "B-5", date: "bad-date", status: "Pending" },
  ];

  assert.equal(classifyBookingStatus("Pending"), "pending");
  assert.equal(classifyBookingStatus("InProgress"), "accepted");
  assert.equal(classifyBookingStatus("Completed"), "completed");
  assert.equal(classifyBookingStatus("Rejected"), "cancelled");

  const grouped = groupBookingsByDate(bookings);
  assert.equal(grouped["2026-05-10"].items.length, 3);
  assert.equal(grouped["2026-05-10"].summary.pending, 1);
  assert.equal(grouped["2026-05-10"].summary.accepted, 1);
  assert.equal(grouped["2026-05-10"].summary.completed, 1);
  assert.equal(grouped["2026-05-11"].items.length, 1);
  assert.equal(grouped["2026-05-11"].summary.cancelled, 1);
  assert.equal(grouped["bad-date"], undefined);
});

test("AUD-005: validateProviderSchedule enforces valid hours, breaks, and date overrides", () => {
  const valid = validateProviderSchedule({
    weeklySchedule: [
      { day: "Mon", active: true, start: "09:00", end: "18:00", breakStart: "13:00", breakEnd: "14:00" },
    ],
    unavailableDates: ["2026-05-20"],
    specialHours: {
      "2026-05-21": { date: "2026-05-21", closed: false, start: "10:00", end: "15:00" },
    },
  });
  assert.equal(valid.valid, true);

  const badWindow = validateProviderSchedule({
    weeklySchedule: [
      { day: "Mon", active: true, start: "18:00", end: "09:00" },
    ],
  });
  assert.equal(badWindow.valid, false);

  const badBreak = validateProviderSchedule({
    weeklySchedule: [
      { day: "Mon", active: true, start: "09:00", end: "17:00", breakStart: "16:30", breakEnd: "18:00" },
    ],
  });
  assert.equal(badBreak.valid, false);

  const badDate = validateProviderSchedule({
    weeklySchedule: [{ day: "Mon", active: true, start: "09:00", end: "18:00" }],
    unavailableDates: ["20-05-2026"],
  });
  assert.equal(badDate.valid, false);
});

test("AUD-005: isSlotAllowedBySchedule enforces working hours, breaks, holidays, and backward-compatibility", () => {
  // Backward-compatible default when provider has never configured a schedule (NULL in DB)
  assert.deepEqual(
    isSlotAllowedBySchedule(
      { weeklySchedule: null, unavailableDates: [], specialHours: {} },
      "2026-05-11",
      "10:00 AM - 11:00 AM"
    ),
    { allowed: true }
  );

  const scheduleData = {
    weeklySchedule: [
      { day: "Mon", active: true, start: "09:00", end: "18:00", breakStart: "13:00", breakEnd: "14:00" },
      { day: "Sun", active: false, start: "09:00", end: "18:00" },
    ],
    unavailableDates: [],
    specialHours: {},
  };

  // Break period blocked (2026-05-11 is Monday)
  const duringBreak = isSlotAllowedBySchedule(scheduleData, "2026-05-11", "01:00 PM - 02:00 PM");
  assert.equal(duringBreak.allowed, false);

  // Outside working hours blocked
  const afterHours = isSlotAllowedBySchedule(scheduleData, "2026-05-11", "07:00 PM - 08:00 PM");
  assert.equal(afterHours.allowed, false);

  // Unavailable date blocked
  const onHoliday = isSlotAllowedBySchedule(
    { ...scheduleData, unavailableDates: ["2026-05-11"] },
    "2026-05-11",
    "10:00 AM - 11:00 AM"
  );
  assert.equal(onHoliday.allowed, false);

  // Weekly holiday blocked unless special hours override exists (2026-05-10 is Sunday)
  const onSunday = isSlotAllowedBySchedule(scheduleData, "2026-05-10", "10:00 AM - 11:00 AM");
  assert.equal(onSunday.allowed, false);

  const onSpecialSunday = isSlotAllowedBySchedule(
    {
      ...scheduleData,
      specialHours: {
        "2026-05-10": { date: "2026-05-10", closed: false, start: "09:00", end: "14:00" },
      },
    },
    "2026-05-10",
    "10:00 AM - 11:00 AM"
  );
  assert.equal(onSpecialSunday.allowed, true);

  assert.deepEqual(parseBookingTimeRangeToMinutes("09:30 AM – 10:30 AM"), {
    startMin: 570,
    endMin: 630,
  });
});

test("AUD-007: purgeFeedbackAndSupportForUser scopes deletions strictly to user_id and handles missing optional tables", async () => {
  const executed = [];
  const mockClient = {
    async query(sql, params) {
      executed.push({ sql, params });
      if (sql.startsWith("DELETE") && sql.includes("support_requests")) {
        const err = new Error("relation does not exist");
        err.code = "42P01";
        throw err;
      }
      return { rows: [] };
    },
  };

  await purgeFeedbackAndSupportForUser(mockClient, "cust-user-1");

  const feedbackDelete = executed.find((q) => q.sql.includes("DELETE FROM public.app_feedback"));
  const supportDelete = executed.find((q) => q.sql.includes("DELETE FROM public.support_requests"));
  assert.ok(feedbackDelete);
  assert.ok(supportDelete);
  assert.match(feedbackDelete.sql, /WHERE user_id = \$1/);
  assert.match(supportDelete.sql, /WHERE user_id = \$1/);
  assert.deepEqual(feedbackDelete.params, ["cust-user-1"]);
  assert.deepEqual(supportDelete.params, ["cust-user-1"]);
  assert.ok(executed.some((q) => q.sql.includes("ROLLBACK TO SAVEPOINT sp_del_support_requests")));
});

test("AUD-007: performAccountDeletionTx purges feedback and support for customer, service_provider, and job_provider", async () => {
  for (const role of ["customer", "service_provider", "job_provider"]) {
    const queries = [];
    const mockClient = {
      async query(sql, params) {
        queries.push({ sql, params });
        return { rows: [] };
      },
    };

    const res = await performAccountDeletionTx(
      mockClient,
      `user-${role}`,
      role,
      `${role}@example.test`,
      "9876543210",
      "Testing deletion"
    );

    assert.equal(res.role, role);
    assert.ok(queries.some((q) => q.sql.includes("DELETE FROM public.app_feedback WHERE user_id = $1") && q.params[0] === `user-${role}`));
    assert.ok(queries.some((q) => q.sql.includes("DELETE FROM public.support_requests WHERE user_id = $1") && q.params[0] === `user-${role}`));
  }
});

test("AUD-008: demo conversations, fake support contacts, and unconfirmed profile saves are removed", () => {
  const providerStoreSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, "src/store/useProviderStore.ts"),
    "utf8"
  );
  assert.match(providerStoreSrc, /const initialConversations: ChatConversation\[\] = \[\];/);
  assert.doesNotMatch(providerStoreSrc, /Hi Rohan, are you available today/);
  assert.doesNotMatch(providerStoreSrc, /partialize:[\s\S]*?schedule:\s*state\.schedule/);

  const helpPanelSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, "src/components/jobprovider/help/HelpPanel.tsx"),
    "utf8"
  );
  assert.doesNotMatch(helpPanelSrc, /18001234567|1800-JOB-CONNECT|employers@belconnect\.com/);
  assert.match(helpPanelSrc, /href="\/jobprovider\/messages"/);
  assert.match(helpPanelSrc, /href="\/support"/);

  const authStoreSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, "src/store/useAuthStore.ts"),
    "utf8"
  );
  assert.match(authStoreSrc, /updateProfile:\s*async\s*\(\{\s*name,\s*phone,\s*avatar\s*\}\)/);
  assert.match(authStoreSrc, /if\s*\(!res\.ok\)/);

  const deletionSrc = fs.readFileSync(
    path.join(FRONTEND_ROOT, "src/lib/accountDeletion.ts"),
    "utf8"
  );
  assert.doesNotMatch(deletionSrc, /customer_name\s*=|customer_phone\s*=|customer_address\s*=/);
  assert.match(deletionSrc, /destination_address\s*=\s*'Redacted'/);
});
