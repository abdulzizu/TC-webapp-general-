import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { clientIp, rateLimited } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/orders/track?orderId=TC-XXXXXX
// Lets a customer look up ONE order by its id (tracking + order-confirmation pages).
// Replaces direct browser access to the orders table: it returns only what those pages show —
// never the customer's phone number or email — and is rate-limited so ids can't be enumerated.

export async function GET(req: NextRequest) {
  if (rateLimited(`track:${clientIp(req)}`, 30, 5 * 60 * 1000)) {
    return NextResponse.json({ error: "Too many lookups. Please wait a few minutes and try again." }, { status: 429 });
  }

  const orderId = (new URL(req.url).searchParams.get("orderId") || "").trim().toUpperCase();
  if (!/^TC-[A-Z0-9]{4,10}$/.test(orderId)) {
    return NextResponse.json({ error: "Order not found" }, { status: 404 });
  }

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL || "https://cdxuppunppsgryvrieoz.supabase.co",
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );

  const { data: o } = await supabase
    .from("orders")
    .select("order_id, status, created_at, delivery_address, is_stockpile, stockpiled_until, guest_name, user_id, order_items(product_name, product_image, size, quantity, price)")
    .eq("order_id", orderId)
    .maybeSingle();
  if (!o) return NextResponse.json({ error: "Order not found" }, { status: 404 });

  return NextResponse.json({
    order: {
      order_id: o.order_id,
      status: o.status,
      created_at: o.created_at,
      delivery_address: o.delivery_address,
      is_stockpile: o.is_stockpile,
      stockpiled_until: o.stockpiled_until,
      guest_name: (o.guest_name || "").split(" ")[0], // first name only
      is_guest: !o.user_id,
      order_items: o.order_items ?? [],
    },
  });
}
