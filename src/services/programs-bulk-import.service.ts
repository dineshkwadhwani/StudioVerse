import { auth } from "@/lib/auth/client";

export type ProgramBulkImportRowError = {
  rowNumber: number;
  name?: string;
  message: string;
};

export type ProgramBulkImportResult = {
  createdCount: number;
  skippedRows: ProgramBulkImportRowError[];
  maxRows: number;
};

async function authHeaders(): Promise<Record<string, string>> {
  const token = await auth.currentUser?.getIdToken().catch(() => null);
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function readErrorMessage(response: Response, fallback: string): Promise<string> {
  const payload = (await response.json().catch(() => ({}))) as { error?: string };
  return payload.error || fallback;
}

export async function downloadProgramImportTemplate(tenantId: string): Promise<void> {
  const search = new URLSearchParams({ tenantId });
  const response = await fetch(`/api/admin/programs/bulk?${search.toString()}`, {
    headers: await authHeaders(),
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Failed to download the program template."));
  }

  const objectUrl = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = `StudioVerse_Program_Template_${tenantId}.xlsx`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export async function uploadProgramImportWorkbook(args: {
  tenantId: string;
  file: File;
}): Promise<ProgramBulkImportResult> {
  const body = new FormData();
  body.set("tenantId", args.tenantId);
  body.set("file", args.file);

  const response = await fetch("/api/admin/programs/bulk", {
    method: "POST",
    headers: await authHeaders(),
    body,
  });
  if (!response.ok) {
    throw new Error(await readErrorMessage(response, "Program import failed."));
  }
  return response.json() as Promise<ProgramBulkImportResult>;
}
