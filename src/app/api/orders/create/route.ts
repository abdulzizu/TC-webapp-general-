import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { randomBytes } from "crypto";
import { matchZone, computeShipping, type ShippingZone } from "@/lib/shipping";
import { discountAmount, subtotalOf, type DiscountRule, type PriceLine } from "@/lib/pricing";

export const runtime = "nodejs";

// POST /api/orders/create
// Body: {
//   items: [{ productId }],
//   customer: { name, phone, email?, address, city, state },
//   deliveryChoice: "ship" | "stockpile",
//   discountCode?: string,
//   expectedTotal?: number   // what the customer saw; we refuse to charge MORE than this without telling them
// }
//
// The server is the single source of truth for money. It ignores any price/total the browser
// might send: prices come from the products table, the discount from the discount_codes table,
// and shipping from the delivery address + shipping_zones table. It then places the 5-minute
// hold, creates the order, and starts the Paystack payment.

const HOLD_MINUTES = 5;
const PAID_STATUSES = ["processing", "stockpiled", "shipped", "delivered"];
const ID_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function newOrderId() {
  const bytes = randomBytes(6);
  return "TC-" + Array.from(bytes, (b) => ID_ALPHABET[b % ID_ALPHABET.length]).join("");
}

const clean = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const bad = (message: string, status = 400, error = "invalid") =>
  NextResponse.json({ error, message }, { status });

export async function POST(req: NextRequest) {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL || "https://cdxuppunppsgryvrieoz.supabase.co",
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );

  let orderId = "";
  let orderRowId: string | null = null;
  const releaseHolds = async () => {
    if (orderId) await supabase.from("products").update({ held_until: null, held_by_order: null }).eq("held_by_order", orderId);
  };

  try {
    const body = await req.json().catch(() => null);
    if (!body) return bad("Invalid request.");

    // ── 1. Validate the customer's details ────────────────────────────────
    const c = body.customer || {};
    const name = clean(c.name, 100);
    const phone = clean(c.phone, 20);
    const emailInput = clean(c.email, 120).toLowerCase();
    const address = clean(c.address, 200);
    const city = clean(c.city, 100);
    const state = clean(c.state, 100);

    if (name.length < 2) return bad("Please enter your full name.");
    if (!/^[\d\s+\-()+]{10,15}$/.test(phone)) return bad("Enter a valid phone number.");
    if (emailInput && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailInput)) return bad("Enter a valid email.");
    if (address.length < 5) return bad("Enter your delivery address.");
    if (city.length < 2) return bad("Enter your area or neighbourhood.");
    if (state.length < 2) return bad("Enter your state.");

    const stockpile = body.deliveryChoice === "stockpile";

    // Who is this? Only trust identity proven by a valid Supabase session token.
    let userId: string | null = null;
    let authEmail = "";
    const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    if (token) {
      const { data } = await supabase.auth.getUser(token);
      if (data?.user) { userId = data.user.id; authEmail = (data.user.email || "").toLowerCase(); }
    }
    const guestEmail = (userId ? authEmail || emailInput : emailInput) || null;

    // ── 2. Items: always priced from the database ─────────────────────────
    const rawIds: number[] = Array.isArray(body.items) ? body.items.map((i: any) => Number(i?.productId)) : [];
    const ids = [...new Set(rawIds.filter((n) => Number.isInteger(n) && n > 0))];
    if (ids.length === 0 || ids.length > 25) return bad("Your cart is empty or too large.");

    const { data: products, error: pErr } = await supabase
      .from("products")
      .select("id, name, image, price, size, tag, available")
      .in("id", ids);
    if (pErr || !products) return bad("We couldn't load your items. Please try again.", 500, "server");

    const byId = new Map(products.map((p: any) => [p.id, p]));
    const unavailable: string[] = [];
    for (const id of ids) {
      const p: any = byId.get(id);
      if (!p || p.tag === "SOLD" || !p.available) unavailable.push(p?.name || "An item");
    }
    if (unavailable.length > 0) {
      return NextResponse.json({ error: "item_sold", soldItems: unavailable, message: "Some items are no longer available." }, { status: 409 });
    }

    const lines: PriceLine[] = ids.map((id) => ({ productId: id, price: (byId.get(id) as any).price, quantity: 1 }));
    const subtotal = subtotalOf(lines);

    // ── 3. Discount code: validated here, never trusted from the browser ──
    let rule: (DiscountRule & { code: string }) | null = null;
    const codeInput = clean(body.discountCode, 40).toUpperCase();
    if (codeInput) {
      const { data: d } = await supabase.from("discount_codes").select("*").eq("code", codeInput).eq("active", true).maybeSingle();
      const now = new Date();
      let problem = "";
      if (!d) problem = "That discount code isn't valid.";
      else if (d.start_date && new Date(d.start_date) > now) problem = "That discount code isn't active yet.";
      else if (d.end_date && new Date(d.end_date) < now) problem = "That discount code has expired.";
      else if (d.max_uses && d.uses_count >= d.max_uses) problem = "That discount code has been fully redeemed.";
      else if (d.min_purchase > 0 && subtotal < d.min_purchase) problem = `That code needs a minimum purchase of ₦${d.min_purchase.toLocaleString()}.`;
      else if (d.product_scope === "specific" && d.product_ids?.length > 0 && !ids.some((id) => d.product_ids.includes(id))) {
        problem = "That code doesn't apply to the items in your order.";
      }
      if (!problem && d) {
        // Per-customer limit: count this person's PAID orders that already used the code.
        const limit = d.max_uses_per_user || 1;
        const count = async (col: string, val: string) => {
          const { count: n } = await supabase.from("orders").select("id", { count: "exact", head: true })
            .eq("discount_code", d.code).in("status", PAID_STATUSES).eq(col, val);
          return n ?? 0;
        };
        const used = await Promise.all([
          userId ? count("user_id", userId) : Promise.resolve(0),
          guestEmail ? count("guest_email", guestEmail) : Promise.resolve(0),
          count("guest_phone", phone),
        ]);
        if (Math.max(...used) >= limit) problem = "You've already used that discount code.";
      }
      if (problem) return bad(problem, 400, "invalid_discount");
      rule = { code: d!.code, discount_type: d!.discount_type, discount_value: d!.discount_value, product_scope: d!.product_scope, product_ids: d!.product_ids };
    }
    const discount = discountAmount(rule, lines);

    // ── 4. Shipping: from the address, using the same logic the checkout shows ──
    const { data: zones } = await supabase.from("shipping_zones").select("*").eq("active", true).order("id");
    const { data: thr } = await supabase.from("store_settings").select("value").eq("key", "free_shipping_threshold").maybeSingle();
    const freeThreshold = Number(thr?.value) || 65000;
    const zone = matchZone((zones ?? []) as ShippingZone[], address, city, state);
    const shipping = computeShipping({
      zone, subtotal, freeThreshold, stockpile, freeShippingCode: rule?.discount_type === "free_shipping",
    });

    const total = subtotal - discount + shipping;
    if (total < 100) return bad("This order total is too low to process.");

    // Never charge more than the customer was shown without telling them first.
    const expected = Number(body.expectedTotal);
    if (Number.isFinite(expected) && expected > 0 && total > expected) {
      return NextResponse.json({
        error: "price_changed", total,
        message: `Prices have been updated. Your total is now ₦${total.toLocaleString()} (it was ₦${expected.toLocaleString()}). Please review and place your order again.`,
      }, { status: 409 });
    }

    // ── 5. Order id + 5-minute hold on each item (race-safe, as before) ───
    for (let attempt = 0; attempt < 5 && !orderId; attempt++) {
      const candidate = newOrderId();
      const { data: clash } = await supabase.from("orders").select("id").eq("order_id", candidate).maybeSingle();
      if (!clash) orderId = candidate;
    }
    if (!orderId) return bad("Couldn't create your order. Please try again.", 500, "server");

    const nowIso = new Date().toISOString();
    const holdUntilIso = new Date(Date.now() + HOLD_MINUTES * 60 * 1000).toISOString();
    const conflicts: string[] = [];
    for (const id of ids) {
      const p: any = byId.get(id);
      const { data: claimed } = await supabase
        .from("products")
        .update({ held_until: holdUntilIso, held_by_order: orderId })
        .eq("id", id)
        .neq("tag", "SOLD")
        .or(`held_until.is.null,held_until.lt.${nowIso},held_by_order.eq.${orderId}`)
        .select("id");
      if (!claimed || claimed.length === 0) conflicts.push(p.name || "an item");
    }
    if (conflicts.length > 0) {
      await releaseHolds();
      const names = conflicts.join(", ");
      const multiple = conflicts.length > 1;
      return NextResponse.json({
        error: "item_held",
        heldItems: conflicts,
        message: `Someone's currently checking out ${names}. Since ${multiple ? "these are" : "it's"} one-of-one, we've paused ${multiple ? "them" : "it"} for a few minutes. If they don't complete payment, ${multiple ? "they'll" : "it'll"} free up — check back shortly, or remove ${multiple ? "them" : "it"} and check out the rest of your cart now so you don't miss those too.`,
      }, { status: 409 });
    }

    // ── 6. Stockpile deadline (reuse an existing active stockpile's date) ─
    let stockpiledUntil: string | null = null;
    if (stockpile) {
      const d = new Date(); d.setMonth(d.getMonth() + 1);
      stockpiledUntil = d.toISOString();
      if (userId) {
        const { data: existing } = await supabase.from("orders").select("stockpiled_until")
          .eq("user_id", userId).eq("status", "stockpiled").gt("stockpiled_until", nowIso)
          .order("stockpiled_until", { ascending: false }).limit(1).maybeSingle();
        if (existing?.stockpiled_until) stockpiledUntil = existing.stockpiled_until;
      }
    }

    // ── 7. Create the order + its items ──────────────────────────────────
    const fullAddress = [address, city, state].filter(Boolean).join(", ");
    const { data: orderRow, error: oErr } = await supabase.from("orders").insert({
      order_id: orderId,
      user_id: userId,
      guest_phone: phone,
      guest_name: name,
      guest_email: guestEmail,
      status: "pending",
      subtotal,
      shipping_cost: shipping,
      discount_amount: discount,
      discount_code: rule?.code ?? null,
      total,
      delivery_address: fullAddress,
      pay_method: "paystack",
      is_stockpile: stockpile,
      stockpiled_until: stockpiledUntil,
    }).select("id").single();
    if (oErr || !orderRow) {
      console.error("Order create error:", oErr);
      await releaseHolds();
      return bad("We couldn't create your order. Please try again.", 500, "server");
    }
    orderRowId = orderRow.id;

    const { error: iErr } = await supabase.from("order_items").insert(
      ids.map((id) => {
        const p: any = byId.get(id);
        return { order_id: orderRow.id, product_id: id, product_name: p.name, product_image: p.image, size: p.size, quantity: 1, price: p.price };
      })
    );
    if (iErr) {
      console.error("Order items error:", iErr);
      await supabase.from("orders").delete().eq("id", orderRow.id);
      await releaseHolds();
      return bad("We couldn't create your order. Please try again.", 500, "server");
    }

    // ── 8. Start the Paystack payment for exactly the server-computed total ─
    const site = process.env.NEXT_PUBLIC_SITE_URL || "https://www.thriftcollision.com";
    const res = await fetch("https://api.paystack.co/transaction/initialize", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.PAYSTACK_SECRET_KEY}` },
      body: JSON.stringify({
        email: guestEmail || `guest_${Date.now()}@thriftcollision.com`,
        amount: total * 100, // kobo
        reference: orderId,
        callback_url: `${site}/payment/verify?reference=${orderId}`,
        metadata: { order_id: orderId, customer_name: name, phone, delivery_address: fullAddress, is_stockpile: stockpile },
      }),
    });
    const pay = await res.json().catch(() => ({}));
    if (!pay?.status || !pay?.data?.authorization_url) {
      console.error("Paystack init failed:", pay);
      await supabase.from("order_items").delete().eq("order_id", orderRow.id);
      await supabase.from("orders").delete().eq("id", orderRow.id);
      await releaseHolds();
      return bad("Payment couldn't be started. Please try again.", 502, "payment");
    }

    return NextResponse.json({
      orderId,
      authorization_url: pay.data.authorization_url,
      total, subtotal, shipping, discount,
    });
  } catch (err: any) {
    console.error("Order create error:", err);
    if (orderRowId) {
      await supabase.from("order_items").delete().eq("order_id", orderRowId);
      await supabase.from("orders").delete().eq("id", orderRowId);
    }
    await releaseHolds();
    return bad("Something went wrong placing your order. Please try again.", 500, "server");
  }
}
