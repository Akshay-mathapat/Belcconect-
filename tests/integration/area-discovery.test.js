/**
 * BelConnect - Area-wise Provider Discovery Integration Tests (Part 1)
 * Runs against TEST_DATABASE_URL only.
 */

const { test, describe, before, after } = require("node:test");
const assert = require("node:assert");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const { validateTestDatabaseUrl } = require("./db-guard");
const guard = validateTestDatabaseUrl();

const rootDir = path.resolve(__dirname, "../../");
const { Pool } = require(path.join(rootDir, "frontend/node_modules/pg"));

const suite = guard.shouldRun ? describe : describe.skip;

suite("Area-wise Provider Discovery (Data + API)", () => {
  if (!guard.shouldRun) {
    console.log(`[AREA TESTS SKIPPED] ${guard.reason}`);
    return;
  }

  const pool = new Pool({
    connectionString: guard.url,
    ssl: false,
    max: 10,
    connectionTimeoutMillis: 10000
  });

  const PREFIX = "area_test_";
  const PROV_A = `${PREFIX}prov_a`; // serves_all_areas = TRUE, verified, available
  const PROV_B = `${PREFIX}prov_b`; // Tilakwadi only, verified, available
  const PROV_C = `${PREFIX}prov_c`; // Camp only, verified, available
  const PROV_D = `${PREFIX}prov_d`; // Tilakwadi only, unverified, available
  const PROV_E = `${PREFIX}prov_e`; // Tilakwadi only, verified, is_available = FALSE

  const SRV_A = `${PREFIX}srv_a`;
  const SRV_B = `${PREFIX}srv_b`;
  const SRV_C = `${PREFIX}srv_c`;
  const SRV_D = `${PREFIX}srv_d`;
  const SRV_E = `${PREFIX}srv_e`;

  let areasGET;
  let zeroResultsPOST;
  let servicesGET;
  let providerAreasGET;
  let providerAreasPUT;
  let signJwtToken;

  before(async () => {
    const areasMod = await import(pathToFileURL(path.join(rootDir, "frontend/src/app/api/areas/route.ts")).href);
    const zeroMod = await import(pathToFileURL(path.join(rootDir, "frontend/src/app/api/areas/zero-results/route.ts")).href);
    const servicesMod = await import(pathToFileURL(path.join(rootDir, "frontend/src/app/api/services/route.ts")).href);
    const provAreasMod = await import(pathToFileURL(path.join(rootDir, "frontend/src/app/api/provider/areas/route.ts")).href);
    const jwtMod = await import(pathToFileURL(path.join(rootDir, "frontend/src/lib/jwt.ts")).href);

    areasGET = areasMod.GET;
    zeroResultsPOST = zeroMod.POST;
    servicesGET = servicesMod.GET;
    providerAreasGET = provAreasMod.GET;
    providerAreasPUT = provAreasMod.PUT;
    signJwtToken = jwtMod.signJwtToken;

    // Clean any leftover test records
    await pool.query("DELETE FROM provider_service_areas WHERE provider_id LIKE $1", [`${PREFIX}%`]);
    await pool.query("DELETE FROM services WHERE id LIKE $1", [`${PREFIX}%`]);
    await pool.query("DELETE FROM service_providers WHERE id LIKE $1", [`${PREFIX}%`]);
    await pool.query("DELETE FROM area_zero_result_counts WHERE category = $1", ["area_test_cat"]);

    const areaRows = await pool.query("SELECT id, slug FROM service_areas WHERE slug IN ('tilakwadi', 'camp')");
    const areaMap = Object.fromEntries(areaRows.rows.map((r) => [r.slug, r.id]));

    // Seed 5 providers (A..E)
    await pool.query(
      `INSERT INTO service_providers (id, email, name, phone, is_available, is_verified, verification_status, serves_all_areas)
       VALUES
         ($1, $2, 'Provider A (All Belagavi)', '9000010001', TRUE, TRUE, 'verified', TRUE),
         ($3, $4, 'Provider B (Tilakwadi Only)', '9000010002', TRUE, TRUE, 'verified', FALSE),
         ($5, $6, 'Provider C (Camp Only)', '9000010003', TRUE, TRUE, 'verified', FALSE),
         ($7, $8, 'Provider D (Unverified Tilakwadi)', '9000010004', TRUE, FALSE, 'unverified', FALSE),
         ($9, $10, 'Provider E (Unavailable Tilakwadi)', '9000010005', FALSE, TRUE, 'verified', FALSE)`,
      [
        PROV_A, `${PROV_A}@test.local`,
        PROV_B, `${PROV_B}@test.local`,
        PROV_C, `${PROV_C}@test.local`,
        PROV_D, `${PROV_D}@test.local`,
        PROV_E, `${PROV_E}@test.local`
      ]
    );

    // Map B, D, E -> Tilakwadi; C -> Camp
    await pool.query(
      `INSERT INTO provider_service_areas (provider_id, area_id) VALUES
         ($1, $2), ($3, $4), ($5, $2), ($6, $2)`,
      [PROV_B, areaMap.tilakwadi, PROV_C, areaMap.camp, PROV_D, PROV_E]
    );

    // Seed services: make SRV_A newer than SRV_B to prove explicit area match (B) still orders before all-area (A)
    await pool.query(
      `INSERT INTO services (id, provider_id, name, category, description, is_available, created_at)
       VALUES
         ($1, $2, 'Area Test Plumber A', 'Plumbing', 'All Belagavi', TRUE, NOW()),
         ($3, $4, 'Area Test Plumber B', 'Plumbing', 'Tilakwadi', TRUE, NOW() - INTERVAL '1 hour'),
         ($5, $6, 'Area Test Plumber C', 'Plumbing', 'Camp', TRUE, NOW() - INTERVAL '2 hours'),
         ($7, $8, 'Area Test Plumber D', 'Plumbing', 'Unverified Tilakwadi', TRUE, NOW()),
         ($9, $10, 'Area Test Plumber E', 'Plumbing', 'Unavailable Tilakwadi', TRUE, NOW())`,
      [SRV_A, PROV_A, SRV_B, PROV_B, SRV_C, PROV_C, SRV_D, PROV_D, SRV_E, PROV_E]
    );
  });

  after(async () => {
    await pool.query("DELETE FROM provider_service_areas WHERE provider_id LIKE $1", [`${PREFIX}%`]);
    await pool.query("DELETE FROM services WHERE id LIKE $1", [`${PREFIX}%`]);
    await pool.query("DELETE FROM service_providers WHERE id LIKE $1", [`${PREFIX}%`]);
    await pool.query("DELETE FROM area_zero_result_counts WHERE category = $1", ["area_test_cat"]);
    await pool.end();
  });

  test("GET /api/areas returns 6 active Belagavi areas with localized names and Cache-Control", async () => {
    const res = await areasGET();
    assert.strictEqual(res.status, 200);
    assert.ok(res.headers.get("cache-control")?.includes("public"));

    const data = await res.json();
    assert.ok(Array.isArray(data.areas));
    assert.strictEqual(data.areas.length, 6);
    const slugs = data.areas.map((a) => a.slug);
    assert.deepStrictEqual(slugs, [
      "tilakwadi",
      "shahapur",
      "camp",
      "vadgaon",
      "angol",
      "mahantesh-nagar"
    ]);
    for (const area of data.areas) {
      assert.ok(area.name_en && area.name_hi && area.name_kn && area.name_mr);
    }
  });

  test("GET /api/services?area=tilakwadi returns B then A, and excludes C, D, E", async () => {
    const req = new Request("http://localhost:3000/api/services?area=tilakwadi&query=Area%20Test%20Plumber");
    const res = await servicesGET(req);
    assert.strictEqual(res.status, 200);

    const items = await res.json();
    const providerIds = items.map((i) => i.providerId);
    assert.deepStrictEqual(providerIds, [PROV_B, PROV_A]);

    // Verify per-provider area metadata
    const itemB = items.find((i) => i.providerId === PROV_B);
    const itemA = items.find((i) => i.providerId === PROV_A);
    assert.strictEqual(itemB.servesAllAreas, false);
    assert.deepStrictEqual(itemB.areaSlugs, ["tilakwadi"]);
    assert.strictEqual(itemA.servesAllAreas, true);
    assert.deepStrictEqual(itemA.areaSlugs, []);
  });

  test("GET /api/services without area preserves existing behavior (A, B, C; excludes D, E)", async () => {
    const req = new Request("http://localhost:3000/api/services?query=Area%20Test%20Plumber");
    const res = await servicesGET(req);
    assert.strictEqual(res.status, 200);

    const items = await res.json();
    const providerIds = items.map((i) => i.providerId);
    assert.deepStrictEqual(providerIds, [PROV_A, PROV_B, PROV_C]);
  });

  test("GET /api/services?area=nonexistent returns 400 with clear message", async () => {
    const req = new Request("http://localhost:3000/api/services?area=nonexistent");
    const res = await servicesGET(req);
    assert.strictEqual(res.status, 400);
    const body = await res.json();
    assert.ok(body.error.includes("Unknown service area"));
  });

  test("GET & PUT /api/provider/areas validates auth, slugs, and non-empty rule", async () => {
    const unauthRes = await providerAreasGET(new Request("http://localhost:3000/api/provider/areas"));
    assert.strictEqual(unauthRes.status, 401);

    const token = signJwtToken({ userId: PROV_C, role: "provider", email: `${PROV_C}@test.local` });

    // Empty areas + servesAllAreas=false -> 400
    const emptyRes = await providerAreasPUT(
      new Request("http://localhost:3000/api/provider/areas", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          Cookie: `auth_token=${token}`
        },
        body: JSON.stringify({ servesAllAreas: false, areaSlugs: [] })
      })
    );
    assert.strictEqual(emptyRes.status, 400);

    // Unknown slug -> 400
    const badSlugRes = await providerAreasPUT(
      new Request("http://localhost:3000/api/provider/areas", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          Cookie: `auth_token=${token}`
        },
        body: JSON.stringify({ servesAllAreas: false, areaSlugs: ["mars"] })
      })
    );
    assert.strictEqual(badSlugRes.status, 400);

    // Valid update for PROV_C -> Tilakwadi & Shahapur
    const updateRes = await providerAreasPUT(
      new Request("http://localhost:3000/api/provider/areas", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://localhost:3000",
          Cookie: `auth_token=${token}`
        },
        body: JSON.stringify({ servesAllAreas: false, areaSlugs: ["tilakwadi", "shahapur"] })
      })
    );
    assert.strictEqual(updateRes.status, 200);
    const updated = await updateRes.json();
    assert.strictEqual(updated.servesAllAreas, false);
    assert.deepStrictEqual(updated.areaSlugs, ["tilakwadi", "shahapur"]);

    // Read back
    const getRes = await providerAreasGET(
      new Request("http://localhost:3000/api/provider/areas", {
        headers: { Cookie: `auth_token=${token}` }
      })
    );
    assert.strictEqual(getRes.status, 200);
    const fetched = await getRes.json();
    assert.deepStrictEqual(fetched.areaSlugs, ["tilakwadi", "shahapur"]);
  });

  test("POST /api/areas/zero-results records anonymous daily counter and rejects unknown areas", async () => {
    const badRes = await zeroResultsPOST(
      new Request("http://localhost:3000/api/areas/zero-results", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "127.0.0.99" },
        body: JSON.stringify({ areaSlug: "unknown-area", category: "area_test_cat" })
      })
    );
    assert.strictEqual(badRes.status, 400);

    const okRes = await zeroResultsPOST(
      new Request("http://localhost:3000/api/areas/zero-results", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "127.0.0.99" },
        body: JSON.stringify({ areaSlug: "tilakwadi", category: "area_test_cat" })
      })
    );
    assert.strictEqual(okRes.status, 200);

    const dbCheck = await pool.query(
      "SELECT hit_count FROM area_zero_result_counts WHERE search_date = CURRENT_DATE AND area_slug = 'tilakwadi' AND category = 'area_test_cat'"
    );
    assert.strictEqual(dbCheck.rows.length, 1);
    assert.ok(dbCheck.rows[0].hit_count >= 1);
  });
});
