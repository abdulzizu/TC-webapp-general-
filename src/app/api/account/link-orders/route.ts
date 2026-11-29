import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

export const runtime = "nodejs";

// POST /api/account/link-orders      (needs the customer's login token)
// When someone signs in, attach any earlier GUEST orders that belong to them to their account,
// so they appear in their profile. Matches on the account's verified email (always safe) and on the
// phone number saved in their profile (kept for guests who gave no email at checkout).
//
// This used to run in the browser, which needed the orders table to be writable by everyone.

export async function POST(req: NextRequest) {
  const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL || "https://cdxuppunppsgryvrieoz.supabase.co",
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );

  const { data } = await supabase.auth.getUser(token);
  const user = data?.user;
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { data: profile } = await supabase.from("profiles").select("phone").eq("id", user.id).maybeSingle();
  const email = (user.email || "").trim().toLowerCase();
  const phone = (profile?.phone || "").trim();

  let linked = 0;

  if (email) {
    // Case-insensitive exact match (escape LIKE wildcards so "_" in an email isn't treated as "any character")
    const safe = email.replace(/[\\%_]/g, "\\$&");
    const { data: rows } = await supabase.from("orders").update({ user_id: user.id }).is("user_id", null).ilike("guest_email", safe).select("id");
    linked += rows?.length ?? 0;
  }
  if (phone) {
    const { data: rows } = await supabase.from("orders").update({ user_id: user.id }).is("user_id", null).eq("guest_phone", phone).select("id");
    linked += rows?.length ?? 0;
  }

  return NextResponse.json({ linked });
}
