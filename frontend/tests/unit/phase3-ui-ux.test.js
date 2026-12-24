import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const FRONTEND_ROOT = path.resolve(process.cwd());

const flatten = (obj, prefix = "") =>
  Object.entries(obj).reduce((acc, [k, v]) => {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === "object" && !Array.isArray(v)) {
      Object.assign(acc, flatten(v, key));
    } else {
      acc[key] = v;
    }
    return acc;
  }, {});

test("Phase 3 i18n: en, hi, kn, and mr translation files have 100% key parity", () => {
  const dir = path.join(FRONTEND_ROOT, "src/lib/translations");
  const en = flatten(JSON.parse(fs.readFileSync(path.join(dir, "en.json"), "utf8")));
  const enKeys = Object.keys(en);

  for (const lang of ["hi", "kn", "mr"]) {
    const map = flatten(JSON.parse(fs.readFileSync(path.join(dir, `${lang}.json`), "utf8")));
    const missing = enKeys.filter((k) => !(k in map));
    const empty = enKeys.filter((k) => k in map && String(map[k]).trim() === "");
    assert.deepEqual(missing, [], `${lang}.json must have no missing keys`);
    assert.deepEqual(empty, [], `${lang}.json must have no empty translations`);
  }
});

test("Phase 3 error & loading boundaries: app/error.tsx and app/loading.tsx exist with accessible recovery UI", () => {
  const errorSrc = fs.readFileSync(path.join(FRONTEND_ROOT, "src/app/error.tsx"), "utf8");
  const loadingSrc = fs.readFileSync(path.join(FRONTEND_ROOT, "src/app/loading.tsx"), "utf8");

  assert.match(errorSrc, /Try again/);
  assert.match(errorSrc, /<main/);
  assert.match(loadingSrc, /role="status"/);
  assert.match(loadingSrc, /aria-live="polite"/);
});

test("Phase 3 a11y & alert cleanup: landmarks, aria-labels, and no window.alert in useProviderStore", () => {
  const bookingsSrc = fs.readFileSync(path.join(FRONTEND_ROOT, "src/app/bookings/page.tsx"), "utf8");
  const adminSrc = fs.readFileSync(path.join(FRONTEND_ROOT, "src/app/admin/page.tsx"), "utf8");
  const jobsSrc = fs.readFileSync(path.join(FRONTEND_ROOT, "src/app/jobs/page.tsx"), "utf8");
  const storeSrc = fs.readFileSync(path.join(FRONTEND_ROOT, "src/store/useProviderStore.ts"), "utf8");

  assert.match(bookingsSrc, /<main\s+className=/);
  assert.match(adminSrc, /<main\s+className="min-h-screen flex items-center justify-center/);
  assert.match(jobsSrc, /aria-label="Filter jobs by location"/);
  assert.doesNotMatch(storeSrc, /window\.alert\(/);
});
