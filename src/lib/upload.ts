import { createClient } from "@/lib/supabase/client";
// Uploads one image through a server-issued, one-time upload permission (see api/upload/sign).
// Returns the public URL. Throws an Error with a readable message on failure.
export async function uploadImage(kind: "review" | "products" | "featured", file: Blob): Promise<string> {
  const contentType = file.type || "image/jpeg";
  const res = await fetch("/api/upload/sign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, contentType }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || "Couldn't start the upload");
  const { error } = await createClient().storage.from("product-images").uploadToSignedUrl(json.path, json.token, file, { contentType });
  if (error) throw new Error(error.message);
  return json.publicUrl as string;
}
