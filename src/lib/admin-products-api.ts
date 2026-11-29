// Browser-side helpers for changing products through the admin API (see api/admin/products).
type Result = { error: { message: string } | null; id?: number };
async function call(method: string, body: unknown): Promise<Result & { id?: number }> {
  try {
    const res = await fetch("/api/admin/products", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return { error: { message: json.error || `Request failed (${res.status})` } };
    return { error: null, id: json.id };
  } catch (e) {
    return { error: { message: e instanceof Error ? e.message : "Network error" } };
  }
}
export const createProduct = (product: Record<string, unknown>) => call("POST", { product });
export const updateProduct = (id: number, fields: Record<string, unknown>) => call("PATCH", { id, fields });
export const updateDropProducts = (dropId: string | number, fields: Record<string, unknown>) => call("PATCH", { dropId, fields });
export const deleteProduct = (id: number) => call("DELETE", { id });
