// Browser-side helpers for admin changes to settings tables (see api/admin/data).
type R<T = unknown> = { data?: T; error: { message: string } | null };
async function call<T>(body: unknown): Promise<R<T>> {
  try {
    const res = await fetch("/api/admin/data", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return { error: { message: json.error || `Request failed (${res.status})` } };
    return { data: json.data, error: null };
  } catch (e) {
    return { error: { message: e instanceof Error ? e.message : "Network error" } };
  }
}
export const adminInsert = (table: string, values: Record<string, unknown>) => call<{ id: number | string }>({ table, op: "insert", values });
export const adminUpdate = (table: string, id: number | string, values: Record<string, unknown>) => call({ table, op: "update", id, values });
export const adminDelete = (table: string, id: number | string) => call({ table, op: "delete", id });
export const adminSetting = (key: string, value: unknown) =>
  call({ table: "store_settings", op: "upsert", values: { key, value, updated_at: new Date().toISOString() } });
