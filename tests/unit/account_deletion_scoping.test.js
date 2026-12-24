const { test, describe } = require("node:test");
const assert = require("node:assert");

describe("Account Deletion File & Record Scoping", () => {
  test("performAccountDeletionTx queries and collects only the deleted provider's own KYC records and attachment paths", async () => {
    const executedQueries = [];
    const mockClient = {
      async query(sql, params) {
        executedQueries.push({ sql, params });
        if (sql.includes("SELECT kyc_document_photo FROM public.service_providers")) {
          // Return only provider-A's attachment
          if (params[0] === "prov-A") {
            return { rows: [{ kyc_document_photo: "/api/attachments/kyc-documents/prov-A/docA.png" }] };
          }
          return { rows: [] };
        }
        if (sql.includes("SELECT id FROM public.provider_kyc WHERE provider_id = $1")) {
          if (params[0] === "prov-A") {
            return { rows: [{ id: "kyc_A" }] };
          }
          return { rows: [] };
        }
        if (sql.includes("FROM public.provider_kyc_documents WHERE kyc_id = ANY($1)")) {
          assert.deepStrictEqual(params[0], ["kyc_A"]);
          return {
            rows: [
              {
                document_photo_url: "/api/attachments/kyc-documents/prov-A/frontA.png",
                document_back_photo_url: "/api/attachments/kyc-documents/prov-A/backA.png"
              }
            ]
          };
        }
        if (sql.includes("FROM public.provider_kyc_selfies WHERE kyc_id = ANY($1)")) {
          assert.deepStrictEqual(params[0], ["kyc_A"]);
          return {
            rows: [{ selfie_url: "/api/attachments/kyc-selfies/prov-A/selfieA.jpg" }]
          };
        }
        return { rows: [], rowCount: 1 };
      }
    };

    const { performAccountDeletionTx } = await import("../../frontend/src/lib/accountDeletion.ts");
    const result = await performAccountDeletionTx(
      mockClient,
      "prov-A",
      "provider",
      "provA@example.com",
      "9876543210",
      "User requested deletion"
    );

    assert.strictEqual(result.role, "service_provider");

    // Verify every DELETE / SELECT query for KYC or provider is scoped strictly to prov-A or kyc_A
    const kycQueries = executedQueries.filter(
      (q) => q.sql.includes("provider_kyc") || q.sql.includes("service_providers")
    );
    assert.ok(kycQueries.length >= 6, "Must execute scoped provider and KYC cleanup queries");
    for (const q of kycQueries) {
      const flat = JSON.stringify(q.params || []);
      assert.ok(
        flat.includes("prov-A") || flat.includes("kyc_A"),
        `Query must be scoped to prov-A or kyc_A, got: ${q.sql} params=${flat}`
      );
      assert.ok(!flat.includes("prov-B") && !flat.includes("kyc_B"), "Must never touch other users' records");
    }
  });
});
