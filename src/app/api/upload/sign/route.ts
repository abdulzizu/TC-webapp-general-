import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { verifyAdmin } from "@/lib/admin-auth";
import { clientIp, rateLimited } from "@/lib/rate-limit";
export const runtime = "nodejs";
// POST /api/upload/sign   Body: { kind: "review" | "products" | "featured", contentType }
// Gives the browser a one-time permission to upload ONE image to a path the server chose.
// The storage bucket itself no longer accepts uploads from the public key, so uploads can't be
// made without asking here first. Customers can only get "review" permissions (rate-limited);
// "products" and "featured" need the admin login. The bucket enforces image types and file size.
const EXT: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const kind = String(body?.kind || "");
  const ext = EXT[String(body?.contentType || "")];
  if (!ext) return NextResponse.json({ error: "Please choose a JPG, PNG or WebP image." }, { status: 400 });
  if (kind === "review") {
    if (rateLimited(`upload:${clientIp(req)}`, 6, 10 * 60 * 1000)) {
      return NextResponse.json({ error: "Too many uploads. Please try again in a few minutes." }, { status: 429 });
    }
  } else if (kind === "products" || kind === "featured") {
    if (!verifyAdmin(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  } else {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://cdxuppunppsgryvrieoz.supabase.co";
  const supabase = createClient(base, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { autoRefreshToken: false, persistSession: false } });
  const folder = kind === "review" ? "reviews" : kind;
  const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
  const { data, error } = await supabase.storage.from("product-images").createSignedUploadUrl(path);
  if (error || !data) return NextResponse.json({ error: "Couldn't start the upload" }, { status: 500 });
  return NextResponse.json({
    path,
    token: data.token,
    publicUrl: `${base}/storage/v1/object/public/product-images/${path}`,
  });
}
