/**
 * Firebase-Storage-shaped helpers over Supabase Storage.
 * The first path segment selects the bucket (camelCase folders map to kebab-case buckets).
 */
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export type FirebaseStorage = { readonly __storage: true };
export type StorageReference = { readonly bucket: string; readonly objectPath: string; readonly fullPath: string };

const PRIVATE_URL_TTL_SECONDS = 60 * 60 * 24 * 365 * 10;

const toBucket = (segment: string): string => segment.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();

export function ref(_storage: FirebaseStorage | unknown, path: string): StorageReference {
  const [bucketSegment, ...rest] = path.replace(/^\/+/, "").split("/");
  return { bucket: toBucket(bucketSegment), objectPath: rest.join("/"), fullPath: path };
}

export async function uploadBytes(
  target: StorageReference,
  data: Blob | File | ArrayBuffer,
  metadata?: { contentType?: string },
): Promise<{ ref: StorageReference }> {
  const { error } = await createSupabaseBrowserClient()
    .storage.from(target.bucket)
    .upload(target.objectPath, data, { upsert: true, contentType: metadata?.contentType });
  if (error) throw new Error(`Upload failed: ${error.message}`);
  return { ref: target };
}

export async function getDownloadURL(target: StorageReference): Promise<string> {
  const bucket = createSupabaseBrowserClient().storage.from(target.bucket);
  const publicUrl = bucket.getPublicUrl(target.objectPath).data.publicUrl;
  const probe = await fetch(publicUrl, { method: "HEAD" }).catch(() => null);
  if (probe?.ok) return publicUrl;

  const signed = await bucket.createSignedUrl(target.objectPath, PRIVATE_URL_TTL_SECONDS);
  if (signed.error || !signed.data) throw new Error(`Could not resolve file URL: ${signed.error?.message ?? "unknown error"}`);
  return signed.data.signedUrl;
}
