import crypto from "node:crypto";

export function buildFeedbackFingerprint(
  userId: string,
  category: string,
  moduleName: string,
  message: string
): string {
  return crypto
    .createHash("sha256")
    .update(`${userId}::${category}::${moduleName}::${message.trim().toLowerCase()}`)
    .digest("hex");
}
