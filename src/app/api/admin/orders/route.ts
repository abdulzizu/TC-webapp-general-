import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { verifyAdmin } from "@/lib/admin-auth";
import { internalToken } from "@/lib/internal-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Admin access to orders. The dashboard used to read and write the orders table straight from the
// browser with the public key, which meant the table had to be open to everyone. These routes
// do it on the server instead, behind the admin login.

const STATUSES = ["pending", "processing", "stockpiled", "shipped", "delivered", "unsuccessful"];
// Don't send a customer another review-request email within this many days of the last one.
const REVIEW_EMAIL_WINDOW_DAYS = 21;

// Which columns each admin page needs (keeps the response small).
const VIEWS: Record<string, string> = {
  orders: "*, order_items(*)",                                                                     // Orders page
  overview: "*",                                                                                    // Overview
  customers: "id, order_id, total, status, created_at, user_id",                                   // Customers page
  analytics: "id, user_id, guest_phone, guest_email, status, created_at, order_items(product_id)", // Analytics
};

function db() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL || "https://cdxuppunppsgryvrieoz.supabase.co",
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

// GET /api/admin/orders?view=orders|overview|customers|analytics  → every order (newest first)
export async function GET(req: NextRequest) {
  if (!verifyAdmin(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const view = new URL(req.url).searchParams.get("view") || "overview";
  const columns = VIEWS[view];
  if (!columns) return NextResponse.json({ error: "Unknown view" }, { status: 400 });

  const supabase = db();
  const orders: any[] = [];
  // The database returns at most 1000 rows per request, so page through all of them.
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from("orders")
      .select(columns)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + 999);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    if (!data || data.length === 0) break;
    orders.push(...data);
    if (data.length < 1000) break;
  }
  return NextResponse.json({ orders });
}

// PATCH /api/admin/orders   Body: { id, status }
// Changes an order's status. Marking an order "delivered" also hides its products from the shop
// and (once per customer per 21 days) emails them a review request.
export async function PATCH(req: NextRequest) {
  if (!verifyAdmin(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const { id, status } = await req.json().catch(() => ({}));
  if (typeof id !== "string" || !id) return NextResponse.json({ error: "Order id required" }, { status: 400 });
  if (!STATUSES.includes(status)) return NextResponse.json({ error: "Invalid status" }, { status: 400 });

  const supabase = db();
  const { data: order, error: findErr } = await supabase
    .from("orders")
    .select("id, order_id, user_id, guest_email, guest_name, order_items(product_id)")
    .eq("id", id)
    .maybeSingle();
  if (findErr || !order) return NextResponse.json({ error: "Order not found" }, { status: 404 });

  const { error: updErr } = await supabase.from("orders").update({ status }).eq("id", id);
  if (updErr) return NextResponse.json({ error: updErr.message }, { status: 500 });

  let reviewEmailSentAt: string | null = null;

  if (status === "delivered") {
    // One-of-one items are finished once delivered: hide them from the shop.
    const productIds = (order.order_items ?? []).map((i: any) => i.product_id).filter(Boolean);
    if (productIds.length > 0) {
      await supabase.from("products").update({ available: false }).in("id", productIds);
    }

    // Review request email — skipped if this customer was emailed within the window.
    if (order.guest_email) {
      const windowStart = new Date(Date.now() - REVIEW_EMAIL_WINDOW_DAYS * 24 * 60 * 60 * 1000).toISOString();
      let recent = supabase
        .from("orders")
        .select("id", { count: "exact", head: true })
        .neq("id", id)
        .gte("review_email_sent_at", windowStart);
      // Signed-in customers match on account; guests match on the email we're about to use.
      recent = order.user_id ? recent.eq("user_id", order.user_id) : recent.eq("guest_email", order.guest_email);
      const { count } = await recent;

      if (!count) {
        try {
          const site = process.env.NEXT_PUBLIC_SITE_URL || "https://www.thriftcollision.com";
          const res = await fetch(`${site}/api/reviews/request`, {
            method: "POST",
            headers: { "Content-Type": "application/json", "x-internal-token": internalToken() },
            body: JSON.stringify({ email: order.guest_email, name: order.guest_name || "there", orderId: order.order_id }),
          });
          if (res.ok) {
            reviewEmailSentAt = new Date().toISOString();
            await supabase.from("orders").update({ review_email_sent_at: reviewEmailSentAt }).eq("id", id);
          }
        } catch (err) {
          console.error("Failed to send review request email:", err);
        }
      }
    }
  }

  return NextResponse.json({ success: true, review_email_sent_at: reviewEmailSentAt });
}
