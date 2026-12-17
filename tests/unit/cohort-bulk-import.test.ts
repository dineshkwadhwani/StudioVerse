import { beforeEach, describe, expect, it, vi } from "vitest";
import * as XLSX from "xlsx";

const mocks = vi.hoisted(() => ({ list: vi.fn(), save: vi.fn() }));
vi.mock("@/services/cohorts.service", () => ({
  listIndividualsForCohortScope: mocks.list,
  saveCohort: mocks.save,
}));

import {
  createCohortImportTemplate,
  createCohortNotAddedWorkbook,
  MAX_COHORT_IMPORT_ROWS,
  parseCohortImportWorkbook,
} from "@/lib/cohorts/cohort-import-workbook";
import { importCohortMembers, type CohortBulkImportInput } from "@/services/cohorts-bulk-import.service";

function bytes(emails: string[]): ArrayBuffer {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook,
    XLSX.utils.aoa_to_sheet([["Email Address"], ...emails.map((email) => [email])]), "Members");
  return XLSX.write(workbook, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
}

function file(emails: string[]) {
  return new File([bytes(emails)], "members.xlsx");
}

const input: CohortBulkImportInput = {
  tenantId: "training-studio", creatorUserId: "company", creatorRole: "company", name: "Team",
};

function user(id: string, extra: Record<string, unknown> = {}) {
  return {
    id, email: `${id}@example.test`, tenantId: "training-studio", userType: "individual",
    status: "active", associatedCompanyId: "company", ...extra,
  };
}

beforeEach(() => {
  mocks.list.mockReset().mockResolvedValue([user("one"), user("two")]);
  mocks.save.mockReset().mockResolvedValue({ id: "cohort" });
});

describe("cohort email import", () => {
  it("creates an email-only template and a downloadable report with literal email cells", () => {
    const template = XLSX.read(createCohortImportTemplate(), { type: "array" });
    expect(XLSX.utils.sheet_to_json(template.Sheets.Members, { header: 1 }))
      .toEqual([["Email Address"]]);
    const report = XLSX.read(createCohortNotAddedWorkbook([
      { rowNumber: 2, email: "=example", reason: "Invalid email address." },
    ]), { type: "array" });
    expect(report.Sheets["Not Added"].A2).toMatchObject({ t: "s", v: "=example" });
    expect(report.Sheets["Not Added"].A2.f).toBeUndefined();
  });

  it("creates one cohort with eligible users only and reports unknown/duplicate/invalid rows", async () => {
    const result = await importCohortMembers(input, file([
      " ONE@EXAMPLE.TEST ", "two@example.test", "missing@example.test", "one@example.test", "invalid",
    ]));
    expect(result).toMatchObject({
      addedCount: 2, cohortCreated: true, missingEmails: ["missing@example.test"],
    });
    expect(result.notAdded).toHaveLength(3);
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(mocks.save).toHaveBeenCalledWith({
      ...input, existingIndividualIds: ["one", "two"], newIndividuals: [],
    });
    expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({
      tenantId: "training-studio", role: "company", companyId: "company",
    }));
  });

  it("excludes pending, inactive, other-tenant and incompatible professional users", async () => {
    mocks.list.mockResolvedValue([
      user("one"), user("two"), user("pending", { isPending: true }),
      user("inactive", { status: "inactive" }), user("other", { tenantId: "other-studio" }),
      user("assigned", { associatedProfessionalId: "other-professional" }),
    ]);
    const result = await importCohortMembers({ ...input, professionalId: "professional" },
      file(["one", "two", "pending", "inactive", "other", "assigned"].map((id) => `${id}@example.test`)));
    expect(result.addedCount).toBe(2);
    expect(result.notAdded).toHaveLength(4);
    expect(mocks.save.mock.calls[0][0].existingIndividualIds).toEqual(["one", "two"]);
  });

  it("does not save or count anyone as added below the two-member minimum", async () => {
    const result = await importCohortMembers(input, file(["one@example.test", "missing@example.test"]));
    expect(result).toMatchObject({ addedCount: 0, cohortCreated: false });
    expect(result.notAdded).toHaveLength(2);
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it("uses professional scope and surfaces a save failure rather than reporting success", async () => {
    mocks.save.mockRejectedValue(new Error("Could not save this cohort."));
    await expect(importCohortMembers({
      ...input, creatorRole: "professional", creatorUserId: "professional", creatorCompanyId: "company",
    }, file(["one@example.test", "two@example.test"]))).rejects.toThrow("Could not save");
    expect(mocks.list).toHaveBeenCalledWith({
      role: "professional", tenantId: "training-studio", companyId: "company", professionalId: "professional",
    });
  });

  it("rejects empty and oversized worksheets before saving", () => {
    expect(() => parseCohortImportWorkbook(createCohortImportTemplate())).toThrow("at least one");
    expect(() => parseCohortImportWorkbook(bytes(
      Array.from({ length: MAX_COHORT_IMPORT_ROWS + 1 }, (_, index) => `user${index}@example.test`),
    ))).toThrow("no more than");
    expect(mocks.save).not.toHaveBeenCalled();
  });
});
