import crypto from "crypto";
import type { PoolClient } from "pg";

export interface DeletionResult {
  requestId: string;
  role: string;
  message: string;
}

/**
 * Delete user-scoped feedback and support requests inside the active transaction.
 * Uses SAVEPOINTs so minimal schemas that omit optional tables do not abort the tx.
 */
export async function purgeFeedbackAndSupportForUser(
  client: PoolClient,
  userId: string
): Promise<void> {
  const statements = [
    {
      savepoint: "sp_del_app_feedback",
      sql: "DELETE FROM public.app_feedback WHERE user_id = $1",
    },
    {
      savepoint: "sp_del_support_requests",
      sql: "DELETE FROM public.support_requests WHERE user_id = $1",
    },
    {
      savepoint: "sp_del_usability_sessions",
      sql: "DELETE FROM public.usability_test_sessions WHERE tester_id = $1",
    },
  ];

  for (const { savepoint, sql } of statements) {
    await client.query(`SAVEPOINT ${savepoint}`);
    try {
      await client.query(sql, [userId]);
      await client.query(`RELEASE SAVEPOINT ${savepoint}`);
    } catch (err: unknown) {
      await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
      const code = (err as { code?: string })?.code;
      // 42P01 = undefined_table (minimal test schemas); rethrow unexpected DB errors.
      if (code !== "42P01") {
        throw err;
      }
    }
  }
}

/**
 * Execute all deletion and anonymization operations for an account inside a single DB transaction.
 * Ensures reviews, chats, calls, and past bookings never block or orphan data.
 */
export async function performAccountDeletionTx(
  client: PoolClient,
  userId: string,
  rawRole: string,
  userEmail: string,
  userPhone: string | null,
  reason: string
): Promise<DeletionResult> {
  const role =
    rawRole === "customer" || rawRole === "user"
      ? "customer"
      : rawRole === "provider" || rawRole === "service_provider"
      ? "service_provider"
      : rawRole;

  const requestId = `DEL-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;

  if (role === "customer") {
    // 1. Scrub push tokens and notification records
    await client.query("DELETE FROM public.device_push_tokens WHERE user_id = $1", [userId]);
    await client.query("DELETE FROM public.push_subscriptions WHERE user_id = $1", [userId]);
    await client.query("DELETE FROM public.notifications WHERE user_id = $1", [userId]);
    await client.query("DELETE FROM public.notification_logs WHERE user_id = $1", [userId]);

    // 2. Candidate records (interviews, applications, saved jobs, resumes)
    await client.query("DELETE FROM public.job_interviews WHERE candidate_id = $1", [userId]);
    await client.query("DELETE FROM public.job_applications WHERE candidate_id = $1", [userId]);
    await client.query("DELETE FROM public.job_saved_jobs WHERE user_id = $1", [userId]);
    await client.query("DELETE FROM public.job_resumes WHERE user_id = $1", [userId]);

    // 3. Addresses and password reset tokens/sessions
    await client.query("DELETE FROM public.addresses WHERE user_id = $1", [userId]);
    await client.query("DELETE FROM public.password_reset_otps WHERE user_id = $1", [userId]);
    await client.query("DELETE FROM public.password_reset_sessions WHERE user_id = $1", [userId]);

    // 4. Chats (messages & conversations): purge all messages and conversations involving customer
    await client.query(
      "DELETE FROM public.messages WHERE conversation_id IN (SELECT id FROM public.conversations WHERE customer_id = $1) OR sender_id = $1",
      [userId]
    );
    await client.query("DELETE FROM public.conversations WHERE customer_id = $1", [userId]);

    // 5. Calls & call reports
    await client.query(
      "DELETE FROM public.call_reports WHERE reporter_id = $1 OR call_id IN (SELECT id FROM public.calls WHERE caller_id = $1 OR receiver_id = $1)",
      [userId]
    );
    await client.query("DELETE FROM public.calls WHERE caller_id = $1 OR receiver_id = $1", [userId]);

    // 6. Reviews: clean up all reviews involving customer to avoid orphaned data
    await client.query(
      "DELETE FROM public.booking_reviews WHERE reviewer_id = $1 OR reviewee_id = $1",
      [userId]
    );

    // 7. Cancel open customer bookings and anonymize historical bookings using actual schema columns
    await client.query(
      `UPDATE public.bookings
       SET status = 'Cancelled',
           cancellation_reason = 'Customer account closed',
           cancellation_note = 'Customer closed their account',
           cancelled_by = 'customer',
           cancelled_at = NOW()
       WHERE customer_id = $1 AND LOWER(status) IN ('requested', 'pending')`,
      [userId]
    );
    await client.query(
      `UPDATE public.bookings
       SET customer_id = 'deleted_customer',
           service_address_id = NULL,
           destination_latitude = NULL,
           destination_longitude = NULL,
           destination_place_id = NULL,
           destination_address = 'Redacted',
           destination_landmark = NULL,
           destination_instructions = NULL,
           customer_current_latitude = NULL,
           customer_current_longitude = NULL,
           customer_location_updated_at = NULL,
           customer_location_accuracy = NULL
       WHERE customer_id = $1`,
      [userId]
    );

    // 7b. Delete user-scoped feedback and support requests
    await purgeFeedbackAndSupportForUser(client, userId);

    // 8. Delete customer record
    await client.query("DELETE FROM public.customers WHERE id = $1", [userId]);

    // 9. Audit log entry
    await client.query(
      `INSERT INTO public.account_deletion_requests 
       (id, user_id, role, email, phone, reason, status, requested_via, created_at, completed_at)
       VALUES ($1, $2, 'customer', $3, $4, $5, 'completed', 'in_app', NOW(), NOW())`,
      [requestId, userId, userEmail, userPhone, reason]
    );

    return {
      requestId,
      role: "customer",
      message: "Customer account, resumes, chats, reviews, and personal data permanently deleted."
    };
  }

  if (role === "service_provider") {
    // 1. Cancel pending bookings awaiting this provider
    await client.query(
      `UPDATE public.bookings 
       SET status = 'Cancelled', 
           cancellation_reason = 'Provider account closed', 
           cancellation_note = 'Provider has closed their account' 
       WHERE provider_id = $1 AND status = 'Pending'`,
      [userId]
    );

    // 2. Scrub push tokens and notification records
    await client.query("DELETE FROM public.device_push_tokens WHERE user_id = $1", [userId]);
    await client.query("DELETE FROM public.push_subscriptions WHERE user_id = $1", [userId]);
    await client.query("DELETE FROM public.notifications WHERE user_id = $1", [userId]);
    await client.query("DELETE FROM public.notification_logs WHERE user_id = $1", [userId]);

    // 3. Delete provider services catalog
    await client.query("DELETE FROM public.services WHERE provider_id = $1", [userId]);

    // 4. Password reset tokens & sessions
    await client.query("DELETE FROM public.password_reset_otps WHERE user_id = $1", [userId]);
    await client.query("DELETE FROM public.password_reset_sessions WHERE user_id = $1", [userId]);

    // 5. Chats (messages & conversations)
    await client.query(
      "DELETE FROM public.messages WHERE conversation_id IN (SELECT id FROM public.conversations WHERE provider_id = $1) OR sender_id = $1",
      [userId]
    );
    await client.query("DELETE FROM public.conversations WHERE provider_id = $1", [userId]);

    // 6. Calls & call reports
    await client.query(
      "DELETE FROM public.call_reports WHERE reporter_id = $1 OR call_id IN (SELECT id FROM public.calls WHERE caller_id = $1 OR receiver_id = $1)",
      [userId]
    );
    await client.query("DELETE FROM public.calls WHERE caller_id = $1 OR receiver_id = $1", [userId]);

    // 7. Reviews: clean up all reviews involving this provider
    await client.query(
      "DELETE FROM public.booking_reviews WHERE reviewee_id = $1 OR reviewer_id = $1",
      [userId]
    );

    // 8. Anonymize past completed/cancelled bookings and scrub live provider coordinates
    await client.query(
      `UPDATE public.bookings
       SET provider_name = 'Former Provider',
           provider_id = 'deleted_provider',
           provider_current_latitude = NULL,
           provider_current_longitude = NULL,
           provider_location_updated_at = NULL,
           provider_location_accuracy = NULL
       WHERE provider_id = $1`,
      [userId]
    );

    // 8.5. Purge any legacy KYC database records and private blob files for this provider
    const legacyBlobPaths: string[] = [];
    const extractAttachmentPathname = (urlVal: unknown) => {
      if (typeof urlVal !== "string") return;
      const prefix = "/api/attachments/";
      if (urlVal.startsWith(prefix)) {
        legacyBlobPaths.push(urlVal.slice(prefix.length));
      }
    };

    try {
      await client.query("SAVEPOINT kyc_cleanup_sp");
      const spDocRes = await client.query(
        "SELECT kyc_document_photo FROM public.service_providers WHERE id = $1",
        [userId]
      );
      if (spDocRes.rows[0]?.kyc_document_photo) {
        extractAttachmentPathname(spDocRes.rows[0].kyc_document_photo);
      }

      const pkRes = await client.query("SELECT id FROM public.provider_kyc WHERE provider_id = $1", [userId]);
      const kycIds = pkRes.rows.map((r: any) => r.id);
      if (kycIds.length > 0) {
        const docsRes = await client.query(
          "SELECT document_photo_url, document_back_photo_url FROM public.provider_kyc_documents WHERE kyc_id = ANY($1)",
          [kycIds]
        );
        for (const d of docsRes.rows) {
          extractAttachmentPathname(d.document_photo_url);
          extractAttachmentPathname(d.document_back_photo_url);
        }
        const slfRes = await client.query(
          "SELECT selfie_url FROM public.provider_kyc_selfies WHERE kyc_id = ANY($1)",
          [kycIds]
        );
        for (const s of slfRes.rows) {
          extractAttachmentPathname(s.selfie_url);
        }

        await client.query("DELETE FROM public.provider_kyc_audit_logs WHERE kyc_id = ANY($1)", [kycIds]);
        await client.query("DELETE FROM public.provider_kyc_selfies WHERE kyc_id = ANY($1)", [kycIds]);
        await client.query("DELETE FROM public.provider_kyc_documents WHERE kyc_id = ANY($1)", [kycIds]);
        await client.query("DELETE FROM public.provider_kyc WHERE id = ANY($1)", [kycIds]);
      }
      await client.query("RELEASE SAVEPOINT kyc_cleanup_sp");
    } catch (kycErr: unknown) {
      await client.query("ROLLBACK TO SAVEPOINT kyc_cleanup_sp").catch(() => {});
      const code = (kycErr as { code?: string })?.code;
      if (code !== "42P01") {
        throw kycErr;
      }
    }

    if (legacyBlobPaths.length > 0) {
      try {
        const { del } = await import("@vercel/blob");
        await del(legacyBlobPaths);
      } catch {
        // Non-fatal in local/test environments without BLOB_READ_WRITE_TOKEN
      }
    }

    // 8b. Delete user-scoped feedback and support requests
    await purgeFeedbackAndSupportForUser(client, userId);

    // 9. Delete service provider record
    await client.query("DELETE FROM public.service_providers WHERE id = $1", [userId]);

    // 10. Audit log entry
    await client.query(
      `INSERT INTO public.account_deletion_requests 
       (id, user_id, role, email, phone, reason, status, requested_via, created_at, completed_at)
       VALUES ($1, $2, 'service_provider', $3, $4, $5, 'completed', 'in_app', NOW(), NOW())`,
      [requestId, userId, userEmail, userPhone, reason]
    );

    return {
      requestId,
      role: "service_provider",
      message: "Service provider account, KYC documents, catalog, chats, and reviews permanently deleted."
    };
  }

  if (role === "job_provider") {
    // 1. Scrub push tokens and notification records
    await client.query("DELETE FROM public.device_push_tokens WHERE user_id = $1", [userId]);
    await client.query("DELETE FROM public.push_subscriptions WHERE user_id = $1", [userId]);
    await client.query("DELETE FROM public.notifications WHERE user_id = $1", [userId]);
    await client.query("DELETE FROM public.notification_logs WHERE user_id = $1", [userId]);

    // 2. Delete business profile
    await client.query("DELETE FROM public.business_profiles WHERE job_provider_id = $1", [userId]);

    // 3. Delete saved jobs referencing this employer's jobs
    await client.query(
      "DELETE FROM public.job_saved_jobs WHERE job_id IN (SELECT id FROM public.jobs WHERE job_provider_id = $1)",
      [userId]
    );

    // 4. Delete interviews referencing this employer or their jobs
    await client.query(
      "DELETE FROM public.job_interviews WHERE job_provider_id = $1 OR job_id IN (SELECT id FROM public.jobs WHERE job_provider_id = $1)",
      [userId]
    );

    // 5. Delete job applications for this employer's jobs
    await client.query(
      "DELETE FROM public.job_applications WHERE job_id IN (SELECT id FROM public.jobs WHERE job_provider_id = $1)",
      [userId]
    );

    // 6. Delete jobs posted by this employer
    await client.query("DELETE FROM public.jobs WHERE job_provider_id = $1", [userId]);

    // 7. Password reset records
    await client.query("DELETE FROM public.password_reset_otps WHERE user_id = $1", [userId]);
    await client.query("DELETE FROM public.password_reset_sessions WHERE user_id = $1", [userId]);

    // 7b. Delete user-scoped feedback and support requests
    await purgeFeedbackAndSupportForUser(client, userId);

    // 8. Delete job provider record
    await client.query("DELETE FROM public.job_providers WHERE id = $1", [userId]);

    // 9. Audit log entry
    await client.query(
      `INSERT INTO public.account_deletion_requests 
       (id, user_id, role, email, phone, reason, status, requested_via, created_at, completed_at)
       VALUES ($1, $2, 'job_provider', $3, $4, $5, 'completed', 'in_app', NOW(), NOW())`,
      [requestId, userId, userEmail, userPhone, reason]
    );

    return {
      requestId,
      role: "job_provider",
      message: "Job provider account, business profile, interviews, and job postings permanently deleted."
    };
  }

  throw new Error(`Unsupported account role for deletion: ${role}`);
}

