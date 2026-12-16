import { readFileSync } from "node:fs";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { requireAuthUser } from "@/lib/auth/server";
import { doc } from "@/lib/db/firestore";
import { adminDb } from "@/server/db";
import {
  inspectTenantTaxonomyReset,
  importTenantTaxonomyWorkbook,
  TaxonomyImportError,
  type TaxonomyImportMode,
} from "@/server/functions/admin/taxonomy-import";
import { TaxonomyWorkbookError } from "@/lib/taxonomy/workbook";

export const runtime = "nodejs";
export const maxDuration = 60;

const TEMPLATE_PATH = path.join(
  process.cwd(),
  "src",
  "server",
  "seed-data",
  "StudioVerse_CoachingStudio_Master_Taxonomy.xlsx",
);
const MAX_WORKBOOK_SIZE = 5 * 1024 * 1024;

class TaxonomyRouteError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function requireActiveSuperadmin(request: NextRequest): Promise<void> {
  const authUser = await requireAuthUser(request);
  if (!authUser) {
    throw new TaxonomyRouteError("Authentication is required.", 401);
  }

  const profileSnapshot = await adminDb.getDoc(doc({}, "users", authUser.id));
  const profile = profileSnapshot.exists()
    ? (profileSnapshot.data() as { userType?: string; status?: string })
    : null;
  if (profile?.userType !== "superadmin" || profile.status !== "active") {
    throw new TaxonomyRouteError("Only active superadmins can manage taxonomy imports.", 403);
  }
}

function errorResponse(error: unknown): NextResponse {
  if (error instanceof TaxonomyRouteError || error instanceof TaxonomyImportError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof TaxonomyWorkbookError) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  console.error("[admin:taxonomy]", error);
  return NextResponse.json({ error: "Taxonomy import failed. Please try again." }, { status: 500 });
}

export async function GET(request: NextRequest) {
  try {
    await requireActiveSuperadmin(request);

    if (request.nextUrl.searchParams.get("template") === "1") {
      const template = readFileSync(TEMPLATE_PATH);
      return new Response(new Uint8Array(template), {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": 'attachment; filename="StudioVerse_Taxonomy_Template.xlsx"',
          "Cache-Control": "private, no-store",
        },
      });
    }

    const tenantId = request.nextUrl.searchParams.get("tenantId")?.trim() ?? "";
    if (!tenantId || tenantId === "all") {
      throw new TaxonomyRouteError("Select exactly one tenant to check reset eligibility.", 400);
    }

    const tenantSnapshot = await adminDb.getDoc(doc({}, "tenants", tenantId));
    if (!tenantSnapshot.exists()) {
      throw new TaxonomyRouteError("The selected tenant was not found.", 404);
    }

    const result = await inspectTenantTaxonomyReset(tenantId);
    return NextResponse.json(result);
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    await requireActiveSuperadmin(request);

    const formData = await request.formData();
    const tenantId = String(formData.get("tenantId") ?? "").trim();
    const modeValue = formData.get("mode");
    if (modeValue !== "seed" && modeValue !== "reset") {
      throw new TaxonomyRouteError("Choose whether to seed or reset the taxonomy.", 400);
    }
    const mode: TaxonomyImportMode = modeValue;
    const file = formData.get("file");
    if (!(file instanceof File)) {
      throw new TaxonomyRouteError("Choose an Excel workbook to upload.", 400);
    }
    if (!file.name.toLocaleLowerCase().endsWith(".xlsx")) {
      throw new TaxonomyRouteError("Upload an .xlsx workbook using the provided template.", 400);
    }
    if (file.size === 0 || file.size > MAX_WORKBOOK_SIZE) {
      throw new TaxonomyRouteError("The workbook must be non-empty and no larger than 5 MB.", 400);
    }

    const counts = await importTenantTaxonomyWorkbook({
      tenantId,
      mode,
      workbook: new Uint8Array(await file.arrayBuffer()),
    });
    return NextResponse.json({ counts });
  } catch (error) {
    return errorResponse(error);
  }
}
