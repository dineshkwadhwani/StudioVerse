import { NextRequest, NextResponse } from "next/server";
import { COMPETENCY_LEVEL_VALUES } from "@/types/competency";
import { doc, collection, query, where } from "@/lib/db/firestore";
import { MAX_PROGRAM_IMPORT_ROWS } from "@/lib/programs/program-import.constants";
import { adminDb } from "@/server/db";
import { AdminAuthError, requireActiveSuperadmin } from "@/server/admin-auth";
import { createProgram } from "@/server/functions/content/programs";
import { FnError } from "@/server/functions/types";
import {
  createProgramTemplate,
  parseProgramWorkbook,
  ProgramWorkbookError,
  type ProgramImportCompetencyLevel,
  type ProgramImportLanguage,
  type ProgramImportTaxonomy,
} from "@/server/programs/program-bulk-workbook";

export const runtime = "nodejs";
export const maxDuration = 60;

const MAX_WORKBOOK_SIZE = 5 * 1024 * 1024;
const IMPORT_BATCH_SIZE = 5;

class ProgramImportRouteError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readLanguageItems(value: unknown): ProgramImportLanguage[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const name = readString(row.name);
    const code = readString(row.code);
    return name && code ? [{ name, code }] : [];
  });
}

async function loadProgramImportLookups(tenantId: string) {
  const tenantSnapshot = await adminDb.getDoc(doc({}, "tenants", tenantId));
  if (!tenantSnapshot.exists()) {
    throw new ProgramImportRouteError("The selected tenant was not found.", 404);
  }

  const tenant = tenantSnapshot.data() ?? {};
  if (tenant.status !== "active") {
    throw new ProgramImportRouteError("The selected tenant is not active.", 400);
  }

  const [categorySnapshot, languageSnapshot, competencySnapshot] = await Promise.all([
    adminDb.getDocs(query(collection({}, "categories"), where("tenantId", "==", tenantId))),
    adminDb.getDocs(collection({}, "languages")),
    adminDb.getDocs(query(collection({}, "competency"), where("tenantId", "==", tenantId))),
  ]);

  const categories: ProgramImportTaxonomy = categorySnapshot.docs
    .map((categoryDoc) => {
      const data = categoryDoc.data() ?? {};
      const subCategories = Array.isArray(data.subCategories) ? data.subCategories : [];
      return {
        id: categoryDoc.id,
        name: readString(data.name),
        subCategories: subCategories.flatMap((subCategoryValue) => {
          if (!subCategoryValue || typeof subCategoryValue !== "object") return [];
          const subCategory = subCategoryValue as Record<string, unknown>;
          const subCategoryId = readString(subCategory.id);
          const subCategoryName = readString(subCategory.name);
          if (!subCategoryId || !subCategoryName) return [];
          const topics = Array.isArray(subCategory.topics) ? subCategory.topics : [];
          return [{
            id: subCategoryId,
            name: subCategoryName,
            topics: topics.flatMap((topicValue) => {
              if (!topicValue || typeof topicValue !== "object") return [];
              const topic = topicValue as Record<string, unknown>;
              const topicId = readString(topic.id);
              const topicName = readString(topic.name);
              return topicId && topicName ? [{ id: topicId, name: topicName }] : [];
            }),
          }];
        }),
      };
    })
    .filter((category) => category.name)
    .sort((left, right) => left.name.localeCompare(right.name));

  const tenantLanguages = languageSnapshot.docs.find((languageDoc) => languageDoc.id === tenantId);
  const globalLanguages = languageSnapshot.docs.find((languageDoc) => languageDoc.id === "items");
  let languages = tenantLanguages
    ? readLanguageItems(tenantLanguages.data()?.items)
    : globalLanguages
      ? readLanguageItems(globalLanguages.data()?.items)
      : languageSnapshot.docs.flatMap((languageDoc) =>
          readLanguageItems(languageDoc.data()?.items),
        );
  languages = [...new Map(languages.map((language) => [language.code, language])).values()]
    .sort((left, right) => left.name.localeCompare(right.name));

  const tenantData = tenant.competencyFramework;
  const selectedCompetencyId = tenantData && typeof tenantData === "object"
    ? readString((tenantData as Record<string, unknown>).competencyId)
    : "";
  const selectedCompetency = competencySnapshot.docs.find((item) => item.id === selectedCompetencyId);
  const rawLevels = selectedCompetency?.data()?.levels;
  const competencyLevels: ProgramImportCompetencyLevel[] = Array.isArray(rawLevels)
    ? rawLevels.flatMap((levelValue) => {
        if (!levelValue || typeof levelValue !== "object") return [];
        const level = levelValue as Record<string, unknown>;
        const value = Number(level.level);
        if (!COMPETENCY_LEVEL_VALUES.includes(value as (typeof COMPETENCY_LEVEL_VALUES)[number])) return [];
        return [{
          value,
          label: readString(level.label) || `Level ${value}`,
        }];
      })
    : [];
  const levels = competencyLevels.length > 0
    ? competencyLevels.sort((left, right) => left.value - right.value)
    : COMPETENCY_LEVEL_VALUES.map((value) => ({ value, label: `Level ${value}` }));

  return {
    tenantId,
    tenantName: readString(tenant.tenantName) || readString(tenant.name) || tenantId,
    categories,
    languages,
    competencyLevels: levels,
  };
}

function toRecord(value: object): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    result[key] = entry;
  }
  return result;
}

function errorResponse(error: unknown): NextResponse {
  if (error instanceof AdminAuthError || error instanceof ProgramImportRouteError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof ProgramWorkbookError) {
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  if (error instanceof FnError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }

  console.error("[admin:program-bulk]", error);
  return NextResponse.json(
    { error: "Program import failed. Please try again." },
    { status: 500 },
  );
}

export async function GET(request: NextRequest) {
  try {
    await requireActiveSuperadmin(request);
    const tenantId = request.nextUrl.searchParams.get("tenantId")?.trim() ?? "";
    if (!tenantId || tenantId === "all") {
      throw new ProgramImportRouteError("Select exactly one tenant to download a program template.", 400);
    }

    const lookups = await loadProgramImportLookups(tenantId);
    const workbook = await createProgramTemplate(lookups);
    const filenameTenant = tenantId.replace(/[^A-Za-z0-9_-]+/g, "_");
    return new Response(workbook, {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="StudioVerse_Program_Template_${filenameTenant}.xlsx"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const caller = await requireActiveSuperadmin(request);
    const formData = await request.formData();
    const tenantId = String(formData.get("tenantId") ?? "").trim();
    if (!tenantId || tenantId === "all") {
      throw new ProgramImportRouteError("Select exactly one tenant before uploading programs.", 400);
    }

    const file = formData.get("file");
    if (!(file instanceof File)) {
      throw new ProgramImportRouteError("Choose an Excel workbook to upload.", 400);
    }
    if (!file.name.toLocaleLowerCase().endsWith(".xlsx")) {
      throw new ProgramImportRouteError("Upload an .xlsx workbook using the provided template.", 400);
    }
    if (file.size === 0 || file.size > MAX_WORKBOOK_SIZE) {
      throw new ProgramImportRouteError("The workbook must be non-empty and no larger than 5 MB.", 400);
    }

    const lookups = await loadProgramImportLookups(tenantId);
    const parsed = await parseProgramWorkbook(await file.arrayBuffer(), lookups);
    const skippedRows = [...parsed.errors];
    let createdCount = 0;

    for (let index = 0; index < parsed.rows.length; index += IMPORT_BATCH_SIZE) {
      const batch = parsed.rows.slice(index, index + IMPORT_BATCH_SIZE);
      const outcomes = await Promise.all(batch.map(async (row) => {
        try {
          await createProgram(toRecord(row.input), caller);
          return { created: true as const };
        } catch (error) {
          if (error instanceof FnError) {
            return {
              created: false as const,
              error: {
                rowNumber: row.rowNumber,
                name: row.name,
                message: error.message,
              },
            };
          }
          console.error(`[admin:program-bulk] Failed to create row ${row.rowNumber}`, error);
          return {
            created: false as const,
            error: {
              rowNumber: row.rowNumber,
              name: row.name,
              message: "Could not create this program due to a server error.",
            },
          };
        }
      }));

      for (const outcome of outcomes) {
        if (outcome.created) {
          createdCount += 1;
        } else {
          skippedRows.push(outcome.error);
        }
      }
    }

    return NextResponse.json({
      createdCount,
      skippedRows,
      maxRows: MAX_PROGRAM_IMPORT_ROWS,
    });
  } catch (error) {
    return errorResponse(error);
  }
}
