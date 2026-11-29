import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { clientIp, rateLimited } from "@/lib/rate-limit";
export const runtime = "nodejs";
// POST /api/unsubscribe   Body: { email }
// Removes an email from the drop-notification list (the link in our emails goes to /unsubscribe,
// which calls this). Replaces a direct browser delete on temp_leads, so that table can be closed.
export async function POST(req: NextRequest) {
  if (rateLimited(`unsub:${clientIp(req)}`, 10, 10 * 60 * 1000)) {
    return NextResponse.json({ error: "Too many requests" }, { status: 429 });
  }
  const body = await req.json().catch(() => null);
  const email = String(body?.email || "").trim().slice(0, 200);
  if (!email.includes("@")) return NextResponse.json({ error: "Invalid email" }, { status: 400 });
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL || "https://cdxuppunppsgryvrieoz.supabase.co",
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
  const { error } = await supabase.from("temp_leads").delete().eq("email", email);
  if (error) return NextResponse.json({ error: "Failed" }, { status: 500 });
  return NextResponse.json({ success: true });
}
