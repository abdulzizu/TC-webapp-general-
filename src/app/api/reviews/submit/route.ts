import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { clientIp, rateLimited } from "@/lib/rate-limit";

export const runtime = "nodejs";

// POST /api/reviews/submit   Body: { orderId, firstName, comment, photo? }
// Saves a customer review (as "pending" — you approve it in the admin before it goes public).
// The server checks the order exists, so the browser never needs to read the orders table.

export async function POST(req: NextRequest) {
  if (rateLimited(`review:${clientIp(req)}`, 5, 10 * 60 * 1000)) {
    return NextResponse.json({ error: "Too many submissions. Please try again later." }, { status: 429 });
  }

  const body = await req.json().catch(() => null);
  const orderId = String(body?.orderId || "").trim().toUpperCase();
  const firstName = String(body?.firstName || "").trim().slice(0, 60);
  const comment = String(body?.comment || "").trim().slice(0, 1500);
  const photo = typeof body?.photo === "string" ? body.photo.trim() : "";

  if (!/^TC-[A-Z0-9]{4,10}$/.test(orderId)) return NextResponse.json({ error: "We couldn't find that order ID. Please check and try again." }, { status: 404 });
  if (!firstName) return NextResponse.json({ error: "Please enter your first name" }, { status: 400 });
  if (comment.length < 10) return NextResponse.json({ error: "Please write a bit more about your experience" }, { status: 400 });

  const baseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://cdxuppunppsgryvrieoz.supabase.co";
  // Only accept photos that were uploaded to OUR storage, not arbitrary links.
  if (photo && !photo.startsWith(`${baseUrl}/storage/v1/object/public/product-images/reviews/`)) {
    return NextResponse.json({ error: "That photo couldn't be used. Please upload it again." }, { status: 400 });
  }

  const supabase = createClient(baseUrl, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { autoRefreshToken: false, persistSession: false } });

  const { data: order } = await supabase.from("orders").select("id").eq("order_id", orderId).maybeSingle();
  if (!order) return NextResponse.json({ error: "We couldn't find that order ID. Please check and try again." }, { status: 404 });

  const { error } = await supabase.from("reviews").insert({
    order_id: orderId,
    first_name: firstName,
    comment,
    photo: photo || null,
    status: "pending",
    featured: false,
  });
  if (error) {
    console.error("Review insert error:", error);
    return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
  return NextResponse.json({ success: true });
}
