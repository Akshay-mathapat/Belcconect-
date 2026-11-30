import { test, expect, type Page } from "@playwright/test";
import path from "node:path";
import { Pool } from "pg";

const TEST_DB_URL =
  process.env.TEST_DATABASE_URL ||
  "postgresql://postgres:testpass@localhost:5433/belconnect_test";

const ARTIFACT_DIR = process.env.AREA_SCREENSHOT_DIR || "";

const PREFIX = "e2e_area_";
const PROV_A = `${PREFIX}prov_a`;
const PROV_B = `${PREFIX}prov_b`;
const PROV_C = `${PREFIX}prov_c`;

async function runAxeAudit(page: Page, label: string) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForTimeout(1500);
  const axePath = require.resolve("axe-core");
  await page.addScriptTag({ path: axePath });
  const results = await page.evaluate(async () => {
    // @ts-expect-error axe is injected globally
    return await window.axe.run(document, {
      runOnly: {
        type: "tag",
        values: ["wcag2a", "wcag2aa"]
      }
    });
  });

  const seriousOrCritical = results.violations.filter(
    (v: any) => v.impact === "critical" || v.impact === "serious"
  );
  if (seriousOrCritical.length > 0) {
    console.log(`[AXE ${label}] Violations:`, JSON.stringify(seriousOrCritical, null, 2));
  }
  expect(
    seriousOrCritical,
    `Expected 0 critical/serious axe violations on ${label}`
  ).toHaveLength(0);
}

test.describe("Area-wise Provider Discovery E2E & Axe", () => {
  let pool: Pool;

  test.beforeAll(async () => {
    pool = new Pool({ connectionString: TEST_DB_URL, ssl: false });
    await pool.query("DELETE FROM provider_service_areas WHERE provider_id LIKE $1", [`${PREFIX}%`]);
    await pool.query("DELETE FROM services WHERE id LIKE $1", [`${PREFIX}%`]);
    await pool.query("DELETE FROM service_providers WHERE id LIKE $1", [`${PREFIX}%`]);

    const areasRes = await pool.query("SELECT id, slug FROM service_areas WHERE slug IN ('tilakwadi', 'camp')");
    const areaMap = Object.fromEntries(areasRes.rows.map((r) => [r.slug, r.id]));

    await pool.query(
      `INSERT INTO service_providers (id, email, name, phone, is_available, is_verified, verification_status, serves_all_areas)
       VALUES
         ($1, $2, 'E2E All Belagavi Pro', '9000020001', TRUE, TRUE, 'verified', TRUE),
         ($3, $4, 'E2E Tilakwadi Pro', '9000020002', TRUE, TRUE, 'verified', FALSE),
         ($5, $6, 'E2E Camp Pro', '9000020003', TRUE, TRUE, 'verified', FALSE)`,
      [
        PROV_A, `${PROV_A}@test.local`,
        PROV_B, `${PROV_B}@test.local`,
        PROV_C, `${PROV_C}@test.local`
      ]
    );

    await pool.query(
      `INSERT INTO provider_service_areas (provider_id, area_id) VALUES ($1, $2), ($3, $4)`,
      [PROV_B, areaMap.tilakwadi, PROV_C, areaMap.camp]
    );

    await pool.query(
      `INSERT INTO services (id, provider_id, name, category, description, is_available, created_at)
       VALUES
         ($1, $2, 'E2E Plumbing All', 'plumbing', 'All Belagavi plumbing', TRUE, NOW()),
         ($3, $4, 'E2E Plumbing Tilakwadi', 'plumbing', 'Tilakwadi plumbing', TRUE, NOW() - INTERVAL '1 hour'),
         ($5, $6, 'E2E Plumbing Camp', 'plumbing', 'Camp plumbing', TRUE, NOW() - INTERVAL '2 hours')`,
      [`${PREFIX}srv_a`, PROV_A, `${PREFIX}srv_b`, PROV_B, `${PREFIX}srv_c`, PROV_C]
    );
  });

  test.afterAll(async () => {
    await pool.query("DELETE FROM provider_service_areas WHERE provider_id LIKE $1", [`${PREFIX}%`]);
    await pool.query("DELETE FROM services WHERE id LIKE $1", [`${PREFIX}%`]);
    await pool.query("DELETE FROM service_providers WHERE id LIKE $1", [`${PREFIX}%`]);
    await pool.end();
  });

  for (const vp of [
    { name: "mobile-390", width: 390, height: 844 },
    { name: "desktop-1440", width: 1440, height: 900 }
  ]) {
    for (const lang of ["en", "kn"] as const) {
      test(`Flow in ${lang} at ${vp.name}: select Tilakwadi, verify order, reload, deep-link, change area, empty state`, async ({ page }) => {
        const consoleErrors: string[] = [];
        page.on("console", (msg) => {
          if (msg.type() === "error") {
            const text = msg.text();
            if (!text.includes("401 (Unauthorized)")) {
              consoleErrors.push(text);
            }
          }
        });
        page.on("pageerror", (err) => {
          consoleErrors.push(err.message);
        });

        await page.setViewportSize({ width: vp.width, height: vp.height });
        await page.addInitScript((localeCode) => {
          window.localStorage.setItem("cityconnect:language", localeCode);
          window.localStorage.setItem("cityconnect-locale", localeCode);
          window.localStorage.removeItem("belconnect_selected_area_v1");
          window.sessionStorage.setItem("belconnect_login_prompt_dismissed_v1", "1");
        }, lang);

        await page.goto("/", { waitUntil: "load" });

        // Onboarding tour targets intact
        await expect(page.locator('[data-tour="customer-search"]')).toBeVisible();
        await expect(page.locator('[data-tour="browse-services"]')).toBeVisible();

        if (ARTIFACT_DIR && lang === "en") {
          await page.screenshot({ path: path.join(ARTIFACT_DIR, `home-before-${vp.name}.png`) });
        }

        // Choose Tilakwadi in Hero dropdown
        const heroTrigger = page.getByTestId("hero-area-trigger");
        await expect(heroTrigger).toBeVisible();
        await expect(async () => {
          await heroTrigger.click();
          await expect(heroTrigger).toHaveAttribute("aria-expanded", "true", { timeout: 2000 });
        }).toPass({ timeout: 15000 });

        const tilakwadiLabel = lang === "kn" ? "ತಿಲಕವಾಡಿ" : "Tilakwadi";
        await expect(page.getByRole("option", { name: tilakwadiLabel })).toBeVisible();
        await page.getByRole("option", { name: tilakwadiLabel }).click();
        await expect(heroTrigger).toContainText(tilakwadiLabel);

        // Navigate via Plumbing category tile (carries ?area=tilakwadi)
        await page.locator('[data-tour="browse-services"] [data-tour-category="plumbing"]').click();
        await page.waitForURL(/\/services\/plumbing\?area=tilakwadi/);

        // Wait for provider cards to render
        const cards = page.locator('[data-tour-provider-card="true"]');
        await expect(cards.first()).toBeVisible();

        const bodyText = await page.locator("main").innerText();
        expect(bodyText).toContain("E2E Tilakwadi Pro");
        expect(bodyText).toContain("E2E All Belagavi Pro");
        expect(bodyText).not.toContain("E2E Camp Pro");

        // Explicit Tilakwadi provider appears before All Belagavi provider
        const tilakwadiIdx = bodyText.indexOf("E2E Tilakwadi Pro");
        const allIdx = bodyText.indexOf("E2E All Belagavi Pro");
        expect(tilakwadiIdx).toBeGreaterThan(-1);
        expect(allIdx).toBeGreaterThan(tilakwadiIdx);

        if (ARTIFACT_DIR && lang === "en") {
          await page.screenshot({ path: path.join(ARTIFACT_DIR, `category-tilakwadi-${vp.name}.png`) });
        }

        // Reload keeps Tilakwadi
        await page.reload({ waitUntil: "load" });
        await expect(page.getByTestId("area-selector-trigger")).toContainText(tilakwadiLabel);

        // Deep link directly to /services/plumbing?area=camp
        await page.goto("/services/plumbing?area=camp", { waitUntil: "load" });
        await expect(page.locator("main")).toContainText("E2E Camp Pro");
        const campText = await page.locator("main").innerText();
        expect(campText).toContain("E2E Camp Pro");
        expect(campText).toContain("E2E All Belagavi Pro");
        expect(campText).not.toContain("E2E Tilakwadi Pro");

        // Change area on category page back to Tilakwadi
        await expect(async () => {
          await page.getByTestId("area-selector-trigger").click();
          await expect(page.getByTestId("area-selector-trigger")).toHaveAttribute("aria-expanded", "true", { timeout: 2000 });
        }).toPass({ timeout: 15000 });
        await page.getByRole("option", { name: tilakwadiLabel }).click();
        await page.waitForURL(/\/services\/plumbing\?area=tilakwadi/);

        // Empty state check on a category with 0 providers in Tilakwadi (e.g. mehendi)
        await page.goto("/services/mehendi?area=tilakwadi", { waitUntil: "load" });
        const emptyHeading = lang === "kn" ? "ತಿಲಕವಾಡಿ ನಲ್ಲಿ ಇನ್ನೂ ಸೇವಾ ಪೂರೈಕೆದಾರರಿಲ್ಲ" : "No providers in Tilakwadi yet";
        await expect(page.locator("main")).toContainText(emptyHeading);

        const showAllLabel = lang === "kn" ? "ಎಲ್ಲಾ ಬೆಳಗಾವಿ ತೋರಿಸಿ" : "Show all Belagavi";
        await page.getByRole("button", { name: showAllLabel }).click();
        await expect(page).toHaveURL(/\/services\/mehendi$/);

        expect(consoleErrors, `Console errors in ${lang} ${vp.name}`).toEqual([]);
      });
    }
  }

  test("Axe accessibility audit on /, /services, and /services/plumbing?area=tilakwadi", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.goto("/", { waitUntil: "load" });
    await expect(page.locator('[data-tour="customer-search"]')).toBeVisible();
    await runAxeAudit(page, "home");

    await page.goto("/services?area=tilakwadi", { waitUntil: "load" });
    await expect(page.getByTestId("area-selector-trigger")).toBeVisible();
    await runAxeAudit(page, "services");

    await page.goto("/services/plumbing?area=tilakwadi", { waitUntil: "load" });
    await expect(page.locator("main")).toContainText("E2E Tilakwadi Pro");
    await runAxeAudit(page, "services-category");
  });
});
