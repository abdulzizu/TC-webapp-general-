import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { verifyAdmin } from "@/lib/admin-auth";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Admin changes to the store's settings tables (shipping zones, discount codes, drops, featured
// items, store settings, leads). The dashboard used to write to these straight from the browser
// with the public key, so anyone could, for example, set shipping to ₦0 or create a 100% discount
// code. Now the writes go through here, behind the admin login, and the tables can be closed.
// Only the tables and operations listed below are allowed.
type Op = "insert" | "update" | "delete" | "upsert";
const ALLOWED: Record<string, { ops: Op[]; key: string }> = {
  store_settings:    { ops: ["upsert"],                     key: "key" },
  drops:             { ops: ["insert", "update", "delete"], key: "id" },
  upcoming_drops:    { ops: ["insert", "update", "delete"], key: "id" },
  featured_products: { ops: ["update"],                     key: "id" },
  shipping_zones:    { ops: ["insert", "update", "delete"], key: "id" },
  discount_codes:    { ops: ["insert", "update", "delete"], key: "id" },
  temp_leads:        { ops: ["delete"],                     key: "id" },
};
function db() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL || "https://cdxuppunppsgryvrieoz.supabase.co",
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}
// Tables the admin dashboard may READ through here (these are closed to the public key).
const READABLE = ["discount_codes", "temp_leads", "profiles", "keywords", "reviews"];
// GET ?table=profiles[&select=email,name][&notnull=email][&count=1]
export async function GET(req: NextRequest) {
  if (!verifyAdmin(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const sp = new URL(req.url).searchParams;
  const table = sp.get("table") || "";
  if (!READABLE.includes(table)) return NextResponse.json({ error: "Not allowed" }, { status: 400 });
  const select = sp.get("select") || "*";
  if (!/^[a-z_*, ]+$/.test(select)) return NextResponse.json({ error: "Bad select" }, { status: 400 });
  const notnull = sp.get("notnull");
  if (notnull && !/^[a-z_]+$/.test(notnull)) return NextResponse.json({ error: "Bad filter" }, { status: 400 });
  const supabase = db();
  if (sp.get("count")) {
    const { count, error } = await supabase.from(table).select("id", { count: "exact", head: true });
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ count });
  }
  // Supabase returns at most 1000 rows per request, so page through them.
  const rows: unknown[] = [];
  for (let from = 0; ; from += 1000) {
    let q = supabase.from(table).select(select).order("created_at", { ascending: false }).range(from, from + 999);
    if (notnull) q = q.not(notnull, "is", null);
    const { data, error } = await q;
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return NextResponse.json({ rows });
}
// POST { table, op, values?, id?, onConflict? }
export async function POST(req: NextRequest) {
  if (!verifyAdmin(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json().catch(() => null);
  const table = String(body?.table || "");
  const op = body?.op as Op;
  const rule = ALLOWED[table];
  if (!rule || !rule.ops.includes(op)) return NextResponse.json({ error: "Not allowed" }, { status: 400 });
  const values = body?.values && typeof body.values === "object" && !Array.isArray(body.values) ? body.values : null;
  const id = body?.id;
  if ((op === "update" || op === "delete") && (id === undefined || id === null || id === "")) {
    return NextResponse.json({ error: "Missing id" }, { status: 400 });
  }
  if ((op === "insert" || op === "update" || op === "upsert") && !values) {
    return NextResponse.json({ error: "Missing values" }, { status: 400 });
  }
  const t = db().from(table);
  if (op === "insert") {
    const { data, error } = await t.insert(values).select("id").single();
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ data });
  }
  if (op === "update") {
    const { error } = await t.update(values).eq(rule.key, id);
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  } else if (op === "delete") {
    const { error } = await t.delete().eq(rule.key, id);
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  } else {
    const { error } = await t.upsert(values, { onConflict: rule.key });
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
  }
  return NextResponse.json({ success: true });
}
