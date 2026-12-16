import { auth } from "@/lib/auth/client";

export type TaxonomyImportMode = "seed" | "reset";

export type TaxonomyImportCounts = {
  categories: number;
  subCategories: number;
  topics: number;
};

export type TaxonomyResetCheck = {
  canReset: boolean;
  message: string;
};

async function readJsonResponse<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => ({}))) as {
    error?: string;
  } & T;
  if (!response.ok) {
    throw new Error(payload.error || "Taxonomy request failed.");
  }
  return payload;
}

async function authHeaders(): Promise<Record<string, string>> {
  const token = await auth.currentUser?.getIdToken().catch(() => null);
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export async function downloadTaxonomyTemplate(): Promise<void> {
  const response = await fetch("/api/admin/taxonomy?template=1", {
    headers: await authHeaders(),
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(payload.error || "Failed to download the taxonomy template.");
  }

  const objectUrl = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = "StudioVerse_Taxonomy_Template.xlsx";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export async function checkTaxonomyReset(tenantId: string): Promise<TaxonomyResetCheck> {
  const search = new URLSearchParams({ tenantId });
  const response = await fetch(`/api/admin/taxonomy?${search.toString()}`, {
    method: "GET",
    cache: "no-store",
    headers: await authHeaders(),
  });
  return readJsonResponse<TaxonomyResetCheck>(response);
}

export async function uploadTaxonomyWorkbook(args: {
  tenantId: string;
  mode: TaxonomyImportMode;
  file: File;
}): Promise<TaxonomyImportCounts> {
  const body = new FormData();
  body.set("tenantId", args.tenantId);
  body.set("mode", args.mode);
  body.set("file", args.file);

  const response = await fetch("/api/admin/taxonomy", {
    method: "POST",
    headers: await authHeaders(),
    body,
  });
  const payload = await readJsonResponse<{ counts: TaxonomyImportCounts }>(response);
  return payload.counts;
}

