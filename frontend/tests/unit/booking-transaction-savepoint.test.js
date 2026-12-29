import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

test("Booking transaction wraps 42703 schedule fallback in SAVEPOINT to prevent 25P02", () => {
  const routePath = path.join(process.cwd(), "src/app/api/bookings/route.ts");
  const src = fs.readFileSync(routePath, "utf8");

  assert.match(src, /SAVEPOINT booking_sched_col_check/);
  assert.match(src, /ROLLBACK TO SAVEPOINT booking_sched_col_check/);
  assert.match(src, /RELEASE SAVEPOINT booking_sched_col_check/);
  assert.match(src, /txErr\?\.code === "42703" \|\| txErr\?\.code === "42P01"/);
  assert.match(src, /status:\s*503/);
  assert.match(src, /Booking service is temporarily unavailable while a system update is being completed/);
});

test("common.cancel is present and non-empty across en, hi, kn, and mr", () => {
  for (const lang of ["en", "hi", "kn", "mr"]) {
    const filePath = path.join(process.cwd(), `src/lib/translations/${lang}.json`);
    const data = JSON.parse(fs.readFileSync(filePath, "utf8"));
    assert.equal(typeof data.common?.cancel, "string", `${lang}.json missing common.cancel`);
    assert.ok(data.common.cancel.trim().length > 0, `${lang}.json common.cancel is empty`);
    assert.notEqual(data.common.cancel, "common.cancel");
  }
});
