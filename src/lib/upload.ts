import { createClient } from "@/lib/supabase/client";
// Browser helper for image uploads. Shrinks the picture first (phone photos are often 3-5 MB),
// then uploads it through a server-issued one-time permission (see api/upload/sign).
// Smaller files mean faster uploads, less storage and far less download bandwidth later.
const LIMITS = {
  products: { maxWidth: 1200, quality: 0.8 },
  featured: { maxWidth: 1600, quality: 0.85 }, // shown large on the homepage
  review: { maxWidth: 1000, quality: 0.8 },
} as const;
function shrink(file: Blob, maxWidth: number, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new window.Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      let w = img.width, h = img.height;
      if (w > maxWidth) { h = (h * maxWidth) / w; w = maxWidth; }
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) { reject(new Error("No canvas context")); return; }
      ctx.fillStyle = "#ffffff"; // PNGs with transparency would otherwise turn black as JPEG
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Compression failed"))), "image/jpeg", quality);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("Couldn't read that image")); };
    img.src = url;
  });
}
// Returns the public URL. Throws an Error with a readable message on failure.
export async function uploadImage(kind: "review" | "products" | "featured", file: Blob): Promise<string> {
  let body: Blob = file;
  try {
    const { maxWidth, quality } = LIMITS[kind];
    const small = await shrink(file, maxWidth, quality);
    if (small.size < file.size || !["image/jpeg", "image/png", "image/webp"].includes(file.type)) body = small;
  } catch {
    // Couldn't shrink (e.g. unsupported format): fall through with the original; the server will reject bad types.
  }
  const contentType = body.type || "image/jpeg";
  const res = await fetch("/api/upload/sign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, contentType }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(json.error || "Couldn't start the upload");
  const { error } = await createClient().storage.from("product-images").uploadToSignedUrl(json.path, json.token, body, { contentType });
  if (error) throw new Error(error.message);
  return json.publicUrl as string;
}
