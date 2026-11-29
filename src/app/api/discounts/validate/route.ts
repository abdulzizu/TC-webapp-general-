import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { clientIp, rateLimited } from "@/lib/rate-limit";
export const runtime = "nodejs";
// POST /api/discounts/validate   Body: { code, productIds: number[], subtotal: number }
// Lets the cart check a discount code. The browser can no longer read the discount_codes table
// (that would let anyone list every code), so it asks here and gets back only the rule for the
// ONE code it typed. Rate-limited so codes can't be guessed. The order route re-checks everything
// at checkout, so this is for showing the customer the price, not for security of the money.
export async function POST(req: NextRequest) {
  if (rateLimited(`discount:${clientIp(req)}`, 15, 5 * 60 * 1000)) {
    return NextResponse.json({ error: "Too many attempts. Please wait a few minutes." }, { status: 429 });
  }
  const body = await req.json().catch(() => null);
  const code = String(body?.code || "").trim().toUpperCase().slice(0, 40);
  const productIds: number[] = Array.isArray(body?.productIds) ? body.productIds.map(Number).filter(Number.isFinite) : [];
  const subtotal = Number(body?.subtotal) || 0;
  if (!code) return NextResponse.json({ error: "Invalid discount code" }, { status: 400 });
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL || "https://cdxuppunppsgryvrieoz.supabase.co",
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
  const { data } = await supabase.from("discount_codes").select("*").eq("code", code).eq("active", true).maybeSingle();
  if (!data) return NextResponse.json({ error: "Invalid discount code" }, { status: 404 });
  const now = new Date();
  const fail = (m: string) => NextResponse.json({ error: m }, { status: 400 });
  if (data.start_date && new Date(data.start_date) > now) return fail("This code isn't active yet");
  if (data.end_date && new Date(data.end_date) < now) return fail("This code has expired");
  if (data.max_uses && data.uses_count >= data.max_uses) return fail("This code has been fully redeemed");
  if (data.min_purchase > 0 && subtotal < data.min_purchase) return fail(`Minimum purchase of ₦${Number(data.min_purchase).toLocaleString()} required`);
  if (data.product_scope === "specific" && data.product_ids?.length > 0) {
    if (!productIds.some((id) => data.product_ids.includes(id))) return fail("This code doesn't apply to items in your cart");
  }
  return NextResponse.json({
    rule: {
      code: data.code,
      discount_type: data.discount_type,
      discount_value: data.discount_value,
      product_scope: data.product_scope,
      product_ids: data.product_ids ?? [],
    },
  });
}
