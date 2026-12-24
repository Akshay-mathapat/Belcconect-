import { assertCsrfOrigin } from "@/lib/csrf";
import { NextResponse } from "next/server";
import crypto from "crypto";
import { put } from "@vercel/blob";
import { getAuthenticatedUser } from "@/lib/jwt";
import { checkRateLimit } from "@/lib/rateLimit";

export async function POST(req: Request) {
  const csrfError = await assertCsrfOrigin(req);
  if (csrfError) return csrfError;

  // 1. Rate Limiting Check (Max 10 upload attempts per 15 minutes)
  const rateLimit = await checkRateLimit(req, 10, 15 * 60 * 1000);
  if (!rateLimit.isAllowed && rateLimit.response) {
    return rateLimit.response;
  }

  // 2. Authentication Check: Reject unauthenticated requests
  const authUser = await getAuthenticatedUser(req);
  if (!authUser || !authUser.userId) {
    return NextResponse.json({ error: "Unauthorized: Missing authentication session" }, { status: 401 });
  }

  try {
    const formData = await req.formData();
    const file = formData.get("file") as File | null;

    if (!file) {
      return NextResponse.json({ error: "No file uploaded" }, { status: 400 });
    }

    // Validate size (limit to 4MB so multipart requests stay under Vercel's ~4.5MB body limit)
    const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
    if (file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        { error: "File size exceeds 4MB limit. Please compress the image or upload a smaller file." },
        { status: 400 }
      );
    }

    // Validate mime type (allow images and PDFs)
    const allowedTypes = ["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"];
    if (!allowedTypes.includes(file.type)) {
      return NextResponse.json({ error: "File type not supported. Upload image or PDF." }, { status: 400 });
    }

    const userId = authUser.userId.replace(/[^a-zA-Z0-9_-]/g, "_");
    const sanitizeFilename = file.name.replace(/[^a-zA-Z0-9.-]/g, "_");
    const randomSuffix = crypto.randomBytes(6).toString("hex");
    const uploadCategory = (formData.get("category") as string) || (formData.get("type") as string) || "chat";
    const prefix = uploadCategory === "kyc" ? "kyc-documents" : (uploadCategory === "selfie" ? "kyc-selfies" : "chat-attachments");
    const blobPathname = `${prefix}/${userId}/${Date.now()}-${randomSuffix}-${sanitizeFilename}`;

    const bytes = await file.arrayBuffer();
    const buffer = Buffer.from(bytes);

    const blob = await put(blobPathname, buffer, {
      access: "private",
      contentType: file.type
    });

    const applicationUrl = `/api/attachments/${blob.pathname}`;
    return NextResponse.json({
      url: applicationUrl,
      fileName: file.name,
      fileType: file.type,
      size: file.size
    });
  } catch (error: unknown) {
    console.error("Upload error:", error instanceof Error ? error.message : "Storage error");
    return NextResponse.json({ error: "Failed to upload file" }, { status: 500 });
  }
}
