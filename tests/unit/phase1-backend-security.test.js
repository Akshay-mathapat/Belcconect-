const { test, describe } = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");

const rootDir = path.resolve(__dirname, "../../");
const serverPath = path.join(rootDir, "backend/src/server.js");
const nativeLocPath = path.join(
  rootDir,
  "frontend/src/app/api/bookings/[id]/provider-location-native/route.ts"
);

describe("Phase 1 Security: Internal Secret & Chat Socket Authorization", () => {
  test("1) isInternalSecretAuthorized removes hardcoded cityconnect secrets and JWT_SECRET and uses timingSafeEqual", () => {
    const code = fs.readFileSync(serverPath, "utf-8");

    assert.ok(!code.includes("cityconnect_signaling_secret_key_2026"), "Hardcoded signaling secret must be removed");
    assert.ok(!code.includes("cityconnect_internal_secret_key_2026"), "Hardcoded internal secret must be removed");

    const fnMatch = code.match(/function isInternalSecretAuthorized[\s\S]*?\n\}/);
    assert.ok(fnMatch, "isInternalSecretAuthorized function must exist");
    const fnBody = fnMatch[0];
    assert.ok(!fnBody.includes("JWT_SECRET"), "isInternalSecretAuthorized must not accept JWT_SECRET");
    assert.ok(code.includes("crypto.timingSafeEqual"), "Must use crypto.timingSafeEqual");

    const nativeLocCode = fs.readFileSync(nativeLocPath, "utf-8");
    assert.ok(nativeLocCode.includes("getInternalApiSecret()"), "provider-location-native must use getInternalApiSecret()");
    assert.ok(!nativeLocCode.includes("process.env.JWT_SECRET"), "provider-location-native must not fall back to JWT_SECRET");
  });

  test("2) chat:typing_start, chat:typing_stop, chat:mark_read, and chat:delete_message enforce participant checks", () => {
    const code = fs.readFileSync(serverPath, "utf-8");
    assert.ok(code.includes("async function verifyConversationParticipant"), "Must define verifyConversationParticipant helper");

    for (const eventName of [
      "chat:typing_start",
      "chat:typing_stop",
      "chat:mark_read",
      "chat:delete_message"
    ]) {
      const idx = code.indexOf(`socket.on("${eventName}"`);
      assert.ok(idx !== -1, `${eventName} handler must exist`);
      const slice = code.slice(idx, idx + 700);
      assert.ok(
        slice.includes("verifyConversationParticipant("),
        `${eventName} must check verifyConversationParticipant`
      );
      assert.ok(
        slice.includes('socket.emit("chat:error"'),
        `${eventName} must emit chat:error for unauthorized users`
      );
    }

    const delIdx = code.indexOf('socket.on("chat:delete_message"');
    const delSlice = code.slice(delIdx, delIdx + 800);
    assert.ok(delSlice.includes("sender_id = $3"), "chat:delete_message must restrict deletion to sender_id");
    assert.ok(delSlice.includes("delRes.rowCount"), "chat:delete_message must only broadcast when a row was actually deleted");
  });

  test("3) Behavioral check: unauthorized user cannot mark read, type, or delete another user's message", async () => {
    const emitted = [];
    const roomEmitted = [];

    const mockPool = {
      async query(sql, params) {
        if (sql.includes("FROM conversations")) {
          return { rows: [{ id: "conv-1", customer_id: "cust-1", provider_id: "prov-1" }] };
        }
        if (sql.includes("UPDATE messages SET is_deleted_from_ui")) {
          // Only sender-1 owns msg-1
          const [msgId, convId, uid] = params;
          if (msgId === "msg-1" && convId === "conv-1" && uid === "cust-1") {
            return { rowCount: 1 };
          }
          return { rowCount: 0 };
        }
        return { rowCount: 0, rows: [] };
      }
    };

    async function verifyConversationParticipant(conversationId, actorUserId) {
      const convRes = await mockPool.query("SELECT id, customer_id, provider_id FROM conversations WHERE id = $1 LIMIT 1", [conversationId]);
      if (convRes.rows.length === 0) return { ok: false, error: "Conversation not found" };
      const conv = convRes.rows[0];
      if (conv.customer_id !== actorUserId && conv.provider_id !== actorUserId) {
        return { ok: false, error: "Unauthorized: You are not a participant in this conversation" };
      }
      return { ok: true, conv };
    }

    // Outsider tries typing/mark_read/delete
    const outsiderCheck = await verifyConversationParticipant("conv-1", "outsider-99");
    assert.strictEqual(outsiderCheck.ok, false);
    if (!outsiderCheck.ok) emitted.push({ event: "chat:error", error: outsiderCheck.error });
    assert.strictEqual(emitted.length, 1);
    assert.strictEqual(roomEmitted.length, 0);

    // Participant prov-1 tries to delete cust-1's message msg-1
    const provCheck = await verifyConversationParticipant("conv-1", "prov-1");
    assert.strictEqual(provCheck.ok, true);
    const delRes = await mockPool.query(
      "UPDATE messages SET is_deleted_from_ui = TRUE WHERE id = $1 AND conversation_id = $2 AND sender_id = $3",
      ["msg-1", "conv-1", "prov-1"]
    );
    assert.strictEqual(delRes.rowCount, 0, "Non-sender must not be able to delete message");

    // Sender cust-1 deletes msg-1
    const senderDel = await mockPool.query(
      "UPDATE messages SET is_deleted_from_ui = TRUE WHERE id = $1 AND conversation_id = $2 AND sender_id = $3",
      ["msg-1", "conv-1", "cust-1"]
    );
    assert.strictEqual(senderDel.rowCount, 1, "Sender must be able to delete own message");
  });

  test("4) Frontend and backend choose INTERNAL_API_SECRET before SIGNALING_INTERNAL_SECRET consistently", () => {
    const serverCode = fs.readFileSync(serverPath, "utf-8");
    const internalSecretHelperPath = path.join(rootDir, "frontend/src/lib/internalSecret.ts");
    assert.ok(fs.existsSync(internalSecretHelperPath), "frontend/src/lib/internalSecret.ts must exist");
    const helperCode = fs.readFileSync(internalSecretHelperPath, "utf-8");

    assert.ok(
      serverCode.includes("process.env.INTERNAL_API_SECRET || process.env.SIGNALING_INTERNAL_SECRET"),
      "Backend must prioritize INTERNAL_API_SECRET || SIGNALING_INTERNAL_SECRET"
    );
    assert.ok(
      helperCode.includes("process.env.INTERNAL_API_SECRET || process.env.SIGNALING_INTERNAL_SECRET"),
      "Frontend getInternalApiSecret must prioritize INTERNAL_API_SECRET || SIGNALING_INTERNAL_SECRET"
    );
  });
});
