/**
 * Canonical internal secret resolver shared across Next.js server routes.
 * Matches backend/src/server.js precedence: INTERNAL_API_SECRET first, then SIGNALING_INTERNAL_SECRET.
 */
export function getInternalApiSecret(): string {
  const raw = process.env.INTERNAL_API_SECRET || process.env.SIGNALING_INTERNAL_SECRET || "";
  return raw.trim().replace(/^["']|["']$/g, "");
}
