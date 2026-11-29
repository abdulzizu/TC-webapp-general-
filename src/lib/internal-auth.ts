import { createHmac, timingSafeEqual } from "crypto";
import type { NextRequest } from "next/server";

// Server-to-server authentication for routes that must NEVER be callable by the public
// (e.g. the ones that send emails from our domain). A caller on our own server attaches
// this token; anyone else gets a 403. The token is derived from the service-role key, so it
// can't be guessed or read from the browser, and needs no extra environment variable.

export function internalToken(): string {
  return createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY || "missing-key")
    .update("tc-internal-email-v1")
    .digest("hex");
}

export function verifyInternal(req: NextRequest): boolean {
  const got = Buffer.from(req.headers.get("x-internal-token") || "");
  const want = Buffer.from(internalToken());
  return got.length === want.length && timingSafeEqual(got, want);
}
