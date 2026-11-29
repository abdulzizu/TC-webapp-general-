import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { verifyAdmin } from "@/lib/admin-auth";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Admin changes to the products table. The dashboard used to write to products straight from the
// browser with the public key, which meant anyone could change prices. These routes do it on the
// server, behind the admin login, so the table can be closed to public writes.
// (Shoppers still READ products directly; that stays public.)
function db() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL || "https://cdxuppunppsgryvrieoz.supabase.co",
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}
const unauthorized = () => NextResponse.json({ error: "Unauthorized" }, { status: 401 });
// Fields an admin edit may never set directly.
function clean(fields: unknown): Record<string, unknown> | null {
  if (!fields || typeof fields !== "object" || Array.isArray(fields)) return null;
  const { id: _id, ...rest } = fields as Record<string, unknown>;
  return rest;
}
// POST { product }  -> creates a product, returns { id }
export async function POST(req: NextRequest) {
  if (!verifyAdmin(req)) return unauthorized();
  const body = await req.json().catch(() => null);
  const product = clean(body?.product);
  if (!product) return NextResponse.json({ error: "Missing product" }, { status: 400 });
  const { data, error } = await db().from("products").insert(product).select("id").single();
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ id: data.id });
}
// PATCH { id, fields }       -> edit one product
// PATCH { dropId, fields }   -> edit every product in a drop (release / unassign)
export async function PATCH(req: NextRequest) {
  if (!verifyAdmin(req)) return unauthorized();
  const body = await req.json().catch(() => null);
  const fields = clean(body?.fields);
  if (!fields || Object.keys(fields).length === 0) return NextResponse.json({ error: "Missing fields" }, { status: 400 });
  let q = db().from("products").update(fields);
  if (Number.isInteger(body?.id)) q = q.eq("id", body.id);
  else if (body?.dropId !== undefined && body?.dropId !== null) q = q.eq("drop_id", body.dropId);
  else return NextResponse.json({ error: "Missing id or dropId" }, { status: 400 });
  const { error } = await q;
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ success: true });
}
// DELETE { id }
export async function DELETE(req: NextRequest) {
  if (!verifyAdmin(req)) return unauthorized();
  const body = await req.json().catch(() => null);
  if (!Number.isInteger(body?.id)) return NextResponse.json({ error: "Missing id" }, { status: 400 });
  const { error } = await db().from("products").delete().eq("id", body.id);
  if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  return NextResponse.json({ success: true });
}
