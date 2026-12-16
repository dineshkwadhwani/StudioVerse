import * as XLSX from "xlsx";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { MAX_PROGRAM_IMPORT_ROWS } from "@/lib/programs/program-import.constants";
import {
  createProgramFormValues,
  normalizeProgramForm,
} from "@/lib/validation/program.schema";
import {
  PROGRAM_DELIVERY_TYPE_LABELS,
  PROGRAM_DELIVERY_TYPES,
  PROGRAM_DURATION_UNIT_LABELS,
  PROGRAM_DURATION_UNITS,
  PROGRAM_VISIBILITY_LABELS,
  PROGRAM_VISIBILITIES,
  type ProgramWriteInput,
} from "@/types/program";

export const PROGRAM_TEMPLATE_HEADERS = [
  "Program Name *",
  "Short Description",
  "Long Description",
  "Details",
  "Visibility",
  "Category *",
  "Sub Category *",
  "Topics (separate multiple topics with semicolons)",
  "Language",
  "Competency Level",
  "Video URL",
  "Credits Required",
  "Available From (YYYY-MM-DD)",
  "Expire Date (YYYY-MM-DD)",
  "Facilitator Name",
  "Delivery Type *",
  "Duration Value *",
  "Duration Unit *",
] as const;

export type ProgramImportTaxonomy = {
  id: string;
  name: string;
  subCategories: {
    id: string;
    name: string;
    topics: { id: string; name: string }[];
  }[];
}[];

export type ProgramImportLanguage = {
  name: string;
  code: string;
};

export type ProgramImportCompetencyLevel = {
  value: number;
  label: string;
};

export type ProgramImportLookups = {
  tenantId: string;
  tenantName: string;
  categories: ProgramImportTaxonomy;
  languages: ProgramImportLanguage[];
  competencyLevels: ProgramImportCompetencyLevel[];
};

export type ParsedProgramImportRow = {
  rowNumber: number;
  name: string;
  input: ProgramWriteInput;
};

export type ProgramImportRowError = {
  rowNumber: number;
  name?: string;
  message: string;
};

export type ParsedProgramWorkbook = {
  rows: ParsedProgramImportRow[];
  errors: ProgramImportRowError[];
};

export class ProgramWorkbookError extends Error {}

type ColumnKey =
  | "name"
  | "shortDescription"
  | "longDescription"
  | "details"
  | "visibility"
  | "category"
  | "subCategory"
  | "topics"
  | "language"
  | "competencyLevel"
  | "videoUrl"
  | "creditsRequired"
  | "availableFrom"
  | "expiresAt"
  | "facilitatorName"
  | "deliveryType"
  | "durationValue"
  | "durationUnit";

const COLUMN_KEYS: ColumnKey[] = [
  "name",
  "shortDescription",
  "longDescription",
  "details",
  "visibility",
  "category",
  "subCategory",
  "topics",
  "language",
  "competencyLevel",
  "videoUrl",
  "creditsRequired",
  "availableFrom",
  "expiresAt",
  "facilitatorName",
  "deliveryType",
  "durationValue",
  "durationUnit",
];

const COLUMN_WIDTHS = [28, 36, 48, 42, 18, 24, 24, 36, 24, 24, 36, 18, 24, 24, 24, 22, 18, 18];
const LOOKUP_COLUMNS = {
  categories: "A",
  subCategories: "B",
  topics: "C",
  languages: "D",
  deliveryTypes: "E",
  durationUnits: "F",
  visibilities: "G",
  competencyLevels: "H",
} as const;

function normalizeText(value: string): string {
  return value.trim().toLocaleLowerCase();
}

function normalizeHeader(value: string): string {
  return normalizeText(value).replace(/\s+\*$/, "");
}

function languageLabel(language: ProgramImportLanguage, languages: ProgramImportLanguage[]): string {
  const matchingNames = languages.filter(
    (candidate) => normalizeText(candidate.name) === normalizeText(language.name),
  );
  return matchingNames.length > 1 ? `${language.name} (${language.code})` : language.name;
}

function definedNameValues(lookups: ProgramImportLookups): Record<keyof typeof LOOKUP_COLUMNS, string[]> {
  const subCategories = lookups.categories.flatMap((category) => category.subCategories);
  const topics = subCategories.flatMap((subCategory) => subCategory.topics);
  return {
    categories: lookups.categories.map((category) => category.name),
    subCategories: subCategories.map((subCategory) => subCategory.name),
    topics: topics.map((topic) => topic.name),
    languages: lookups.languages.map((language) => languageLabel(language, lookups.languages)),
    deliveryTypes: PROGRAM_DELIVERY_TYPES.map((type) => PROGRAM_DELIVERY_TYPE_LABELS[type]),
    durationUnits: PROGRAM_DURATION_UNITS.map((unit) => PROGRAM_DURATION_UNIT_LABELS[unit]),
    visibilities: PROGRAM_VISIBILITIES.map((visibility) => PROGRAM_VISIBILITY_LABELS[visibility]),
    competencyLevels: lookups.competencyLevels.map(
      (level) => `${level.label} (Level ${level.value})`,
    ),
  };
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function validationXml(args: {
  range: string;
  listName: string;
  prompt: string;
  allowBlank?: boolean;
}): string {
  return [
    `<dataValidation type="list" allowBlank="${args.allowBlank === false ? "0" : "1"}"`,
    ` showErrorMessage="0" showInputMessage="1" promptTitle="Choose a value"`,
    ` prompt="${escapeXml(args.prompt)}" sqref="${args.range}">`,
    `<formula1>${args.listName}</formula1></dataValidation>`,
  ].join("");
}

function addDataValidations(xlsxBytes: Uint8Array): ArrayBuffer {
  const files = unzipSync(xlsxBytes);
  const sheetPath = "xl/worksheets/sheet1.xml";
  const sheetBytes = files[sheetPath];
  if (!sheetBytes) {
    throw new ProgramWorkbookError("The generated template is missing its Programs worksheet.");
  }

  const validations = [
    { column: "E", name: "visibilitiesList", prompt: "Select Public or Private." },
    { column: "F", name: "categoriesList", prompt: "Choose a category for the selected tenant.", allowBlank: false },
    { column: "G", name: "subCategoriesList", prompt: "Choose a sub-category that belongs to the selected category.", allowBlank: false },
    { column: "H", name: "topicsList", prompt: "Select a topic; separate multiple topic names with semicolons." },
    { column: "I", name: "languagesList", prompt: "Choose a language for the selected tenant." },
    { column: "J", name: "competencyLevelsList", prompt: "Choose a competency level." },
    { column: "P", name: "deliveryTypesList", prompt: "Choose a delivery type.", allowBlank: false },
    { column: "R", name: "durationUnitsList", prompt: "Choose a duration unit.", allowBlank: false },
  ] as const;
  const validationNodes = validations.map((validation) =>
    validationXml({
      range: `${validation.column}2:${validation.column}${MAX_PROGRAM_IMPORT_ROWS + 1}`,
      listName: validation.name,
      prompt: validation.prompt,
      allowBlank: "allowBlank" in validation ? validation.allowBlank : true,
    }),
  );
  const block = `<dataValidations count="${validationNodes.length}">${validationNodes.join("")}</dataValidations>`;
  const sheetXml = strFromU8(sheetBytes);
  const insertionPoint = sheetXml.search(
    /<(?:hyperlinks|printOptions|pageMargins|pageSetup|headerFooter|rowBreaks|colBreaks|customProperties|cellWatches|ignoredErrors|smartTags|drawing|legacyDrawing|legacyDrawingHF|picture|oleObjects|controls|webPublishItems|tableParts|extLst)\b/,
  );
  const closeTag = sheetXml.lastIndexOf("</worksheet>");
  const position = insertionPoint >= 0 ? insertionPoint : closeTag;
  if (position < 0) {
    throw new ProgramWorkbookError("The generated template worksheet is malformed.");
  }

  files[sheetPath] = strToU8(`${sheetXml.slice(0, position)}${block}${sheetXml.slice(position)}`);
  const patchedWorkbook = zipSync(files);
  const arrayBuffer = new ArrayBuffer(patchedWorkbook.byteLength);
  new Uint8Array(arrayBuffer).set(patchedWorkbook);
  return arrayBuffer;
}

function workbookLookupRows(lookups: ProgramImportLookups): unknown[][] {
  const lists = definedNameValues(lookups);
  const rows: unknown[][] = [Object.keys(LOOKUP_COLUMNS)];
  const columns = Object.keys(LOOKUP_COLUMNS) as (keyof typeof LOOKUP_COLUMNS)[];
  const longestList = Math.max(0, ...columns.map((column) => lists[column].length));
  for (let row = 0; row < longestList; row += 1) {
    rows.push(columns.map((column) => lists[column][row] ?? ""));
  }
  return rows;
}

function exampleValues(lookups: ProgramImportLookups): unknown[] {
  const category = lookups.categories[0];
  const subCategory = category?.subCategories[0];
  const topic = subCategory?.topics[0];
  const language = lookups.languages[0];
  const competency = lookups.competencyLevels[0];
  return [
    "Sample Program",
    "A brief program summary.",
    "A longer overview of the sample program.",
    "Program details and what participants will learn.",
    PROGRAM_VISIBILITY_LABELS.public,
    category?.name ?? "",
    subCategory?.name ?? "",
    topic?.name ?? "",
    language ? languageLabel(language, lookups.languages) : "",
    competency ? `${competency.label} (Level ${competency.value})` : "Level 1 (Level 1)",
    "",
    0,
    "",
    "",
    "Sample Facilitator",
    PROGRAM_DELIVERY_TYPE_LABELS.course,
    4,
    PROGRAM_DURATION_UNIT_LABELS.weeks,
  ];
}

function workbookBufferToBytes(buffer: unknown): Uint8Array {
  if (buffer instanceof ArrayBuffer) return new Uint8Array(buffer);
  if (ArrayBuffer.isView(buffer)) {
    return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  }
  throw new ProgramWorkbookError("The generated template could not be encoded.");
}

export function createProgramTemplate(lookups: ProgramImportLookups): ArrayBuffer {
  const workbook = XLSX.utils.book_new();
  const programRows = [
    [...PROGRAM_TEMPLATE_HEADERS],
    ...Array.from({ length: MAX_PROGRAM_IMPORT_ROWS }, () =>
      new Array(PROGRAM_TEMPLATE_HEADERS.length).fill(null),
    ),
  ];
  const programs = XLSX.utils.aoa_to_sheet(programRows);
  programs["!cols"] = COLUMN_WIDTHS.map((wch) => ({ wch }));
  programs["!autofilter"] = { ref: `A1:R${MAX_PROGRAM_IMPORT_ROWS + 1}` };
  programs["!ref"] = `A1:R${MAX_PROGRAM_IMPORT_ROWS + 1}`;
  XLSX.utils.book_append_sheet(workbook, programs, "Programs");

  const example = XLSX.utils.aoa_to_sheet([
    [...PROGRAM_TEMPLATE_HEADERS],
    exampleValues(lookups),
  ]);
  example["!cols"] = COLUMN_WIDTHS.map((wch) => ({ wch }));
  XLSX.utils.book_append_sheet(workbook, example, "Example");

  const lookupRows = workbookLookupRows(lookups);
  const lookupSheet = XLSX.utils.aoa_to_sheet(lookupRows);
  XLSX.utils.book_append_sheet(workbook, lookupSheet, "Lookups");

  const lists = definedNameValues(lookups);
  const names: XLSX.DefinedName[] = [];
  for (const [key, column] of Object.entries(LOOKUP_COLUMNS) as [keyof typeof LOOKUP_COLUMNS, string][]) {
    const values = lists[key];
    const lastRow = Math.max(2, values.length + 1);
    if (values.length === 0) lookupSheet[`${column}2`] = { t: "s", v: "" };
    names.push({
      Name: `${key}List`,
      Ref: `'Lookups'!$${column}$2:$${column}$${lastRow}`,
    });
  }
  workbook.Workbook = {
    ...workbook.Workbook,
    Sheets: workbook.SheetNames.map((name) => ({
      name,
      Hidden: name === "Lookups" ? 2 : 0,
    })),
    Names: names,
  };

  const xlsxBytes = workbookBufferToBytes(
    XLSX.write(workbook, { bookType: "xlsx", type: "array" }),
  );
  return addDataValidations(xlsxBytes);
}

function cellValue(sheet: XLSX.WorkSheet, row: number, column: number): string {
  const address = XLSX.utils.encode_cell({ r: row, c: column });
  const cell = sheet[address] as XLSX.CellObject | undefined;
  if (!cell || cell.v === null || cell.v === undefined) return "";
  if (cell.f) throw new Error("Formulas are not supported.");
  if (cell.v instanceof Date) return cell.v.toISOString().slice(0, 10);
  return String(cell.v).trim();
}

function findUniqueByName<T extends { name: string }>(items: T[], name: string): T | null {
  const normalized = name.trim().toLocaleLowerCase();
  const matches = items.filter((item) => item.name.trim().toLocaleLowerCase() === normalized);
  return matches.length === 1 ? matches[0] : null;
}

function parseDate(value: string): string {
  if (!value) return "";
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(`${value}T00:00:00Z`)
    : null;
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new Error("Use a valid date in YYYY-MM-DD format.");
  }
  return value;
}

function parseNumber(value: string, label: string, fallback?: number): number {
  if (!value && fallback !== undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`${label} must be a number.`);
  return parsed;
}

function parseEnum<T extends string>(
  value: string,
  options: readonly T[],
  labels: Record<T, string>,
  fieldName: string,
): T {
  const normalized = value.trim().toLocaleLowerCase();
  const match = options.find(
    (option) =>
      option.toLocaleLowerCase() === normalized ||
      labels[option].trim().toLocaleLowerCase() === normalized,
  );
  if (!match) throw new Error(`Choose a valid ${fieldName} from the dropdown.`);
  return match;
}

function parseLanguage(value: string, languages: ProgramImportLanguage[]): string {
  if (!value) return "en";
  const normalized = value.trim().toLocaleLowerCase();
  const matches = languages.filter((language) =>
    normalized === languageLabel(language, languages).toLocaleLowerCase() ||
    normalized === language.name.trim().toLocaleLowerCase() ||
    normalized === language.code.trim().toLocaleLowerCase(),
  );
  if (matches.length !== 1) throw new Error("Choose a valid language from the dropdown.");
  return matches[0].code;
}

function parseCompetencyLevel(value: string, levels: ProgramImportCompetencyLevel[]): string {
  if (!value) return "1";
  const normalized = value.trim().toLocaleLowerCase();
  const match = levels.find(
    (level) =>
      normalized === String(level.value) ||
      normalized === level.label.trim().toLocaleLowerCase() ||
      normalized === `${level.label} (Level ${level.value})`.toLocaleLowerCase(),
  );
  if (!match) throw new Error("Choose a valid competency level from the dropdown.");
  return String(match.value);
}

function emptyImportValues(): Record<ColumnKey, string> {
  return {
    name: "",
    shortDescription: "",
    longDescription: "",
    details: "",
    visibility: "",
    category: "",
    subCategory: "",
    topics: "",
    language: "",
    competencyLevel: "",
    videoUrl: "",
    creditsRequired: "",
    availableFrom: "",
    expiresAt: "",
    facilitatorName: "",
    deliveryType: "",
    durationValue: "",
    durationUnit: "",
  };
}

function inputForRow(
  values: Record<ColumnKey, string>,
  lookups: ProgramImportLookups,
): ProgramWriteInput {
  if (!values.name) throw new Error("Program Name is required.");
  const category = findUniqueByName(lookups.categories, values.category);
  if (!category) throw new Error("Choose a valid Category from the selected tenant's dropdown.");
  const subCategory = findUniqueByName(category.subCategories, values.subCategory);
  if (!subCategory) throw new Error("Choose a Sub Category that belongs to the selected Category.");

  const selectedTopics = values.topics
    ? values.topics.split(";").map((topic) => topic.trim()).filter(Boolean)
    : [];
  const topicIds: string[] = [];
  for (const topicName of selectedTopics) {
    const topic = findUniqueByName(subCategory.topics, topicName);
    if (!topic) throw new Error(`Topic "${topicName}" is not valid for this Sub Category.`);
    topicIds.push(topic.id);
  }

  const durationValue = parseNumber(values.durationValue, "Duration Value");
  if (durationValue <= 0) throw new Error("Duration Value must be greater than zero.");
  const creditsRequired = parseNumber(values.creditsRequired, "Credits Required", 0);
  if (creditsRequired < 0) throw new Error("Credits Required cannot be negative.");

  const competencyLevel = parseCompetencyLevel(values.competencyLevel, lookups.competencyLevels);
  const visibility = parseEnum(
    values.visibility || "public",
    PROGRAM_VISIBILITIES,
    PROGRAM_VISIBILITY_LABELS,
    "Visibility",
  );
  const deliveryType = parseEnum(
    values.deliveryType,
    PROGRAM_DELIVERY_TYPES,
    PROGRAM_DELIVERY_TYPE_LABELS,
    "Delivery Type",
  );
  const durationUnit = parseEnum(
    values.durationUnit,
    PROGRAM_DURATION_UNITS,
    PROGRAM_DURATION_UNIT_LABELS,
    "Duration Unit",
  );
  const language = parseLanguage(values.language, lookups.languages);

  return {
    ...normalizeProgramForm(
      createProgramFormValues({
        tenantId: lookups.tenantId,
        tenantIds: [lookups.tenantId],
        name: values.name,
        shortDescription: values.shortDescription,
        longDescription: values.longDescription,
        details: values.details,
        visibility,
        categoryId: category.id,
        subCategoryId: subCategory.id,
        topicIds,
        language,
        competencyLevel,
        videoUrl: values.videoUrl,
        creditsRequired: String(creditsRequired),
        availableFrom: parseDate(values.availableFrom),
        expiresAt: parseDate(values.expiresAt),
        facilitatorName: values.facilitatorName,
        deliveryType,
        durationValue: String(durationValue),
        durationUnit,
        published: false,
        promoted: false,
        promotionStatus: "none",
        promotionPackageId: "",
        listingPackageId: "",
        listingStatus: "none",
      }),
      "draft",
      true,
    ),
    categoryName: category.name,
    subCategoryName: subCategory.name,
    topicIds,
    promoted: false,
    promotionPackageId: null,
    promotionStatus: "none",
    listingPackageId: null,
    listingStatus: "none",
    status: "draft",
    publicationState: "draft",
  };
}

export function parseProgramWorkbook(
  data: ArrayBuffer,
  lookups: ProgramImportLookups,
): ParsedProgramWorkbook {
  let workbook: XLSX.WorkBook;
  try {
    workbook = XLSX.read(data, { type: "array", cellDates: true });
  } catch {
    throw new ProgramWorkbookError("The uploaded file could not be read as an Excel workbook.");
  }

  const worksheet = workbook.Sheets.Programs;
  if (!worksheet) {
    throw new ProgramWorkbookError('The workbook must contain a "Programs" worksheet.');
  }
  const range = XLSX.utils.decode_range(worksheet["!ref"] ?? "A1");
  if (
    range.e.r - range.s.r > MAX_PROGRAM_IMPORT_ROWS ||
    range.e.c - range.s.c >= 100
  ) {
    throw new ProgramWorkbookError(`A maximum of ${MAX_PROGRAM_IMPORT_ROWS} program rows can be uploaded at a time.`);
  }
  const headers = new Map<string, number>();
  for (let column = range.s.c; column <= range.e.c; column += 1) {
    let header: string;
    try {
      header = normalizeHeader(cellValue(worksheet, range.s.r, column));
    } catch {
      throw new ProgramWorkbookError("The Programs worksheet has an invalid header row.");
    }
    if (!header) continue;
    if (headers.has(header)) {
      throw new ProgramWorkbookError(`The workbook contains a duplicate column: ${header}.`);
    }
    headers.set(header, column);
  }
  const missingHeaders = PROGRAM_TEMPLATE_HEADERS.filter(
    (header) => !headers.has(normalizeHeader(header)),
  );
  if (missingHeaders.length > 0) {
    throw new ProgramWorkbookError(`The Programs worksheet is missing columns: ${missingHeaders.join(", ")}.`);
  }

  const rows: ParsedProgramImportRow[] = [];
  const errors: ProgramImportRowError[] = [];
  let populatedRows = 0;
  for (let rowIndex = range.s.r + 1; rowIndex <= range.e.r; rowIndex += 1) {
    const hasContent = [...headers.values()].some((column) => {
      const cell = worksheet[XLSX.utils.encode_cell({ r: rowIndex, c: column })] as XLSX.CellObject | undefined;
      return Boolean(cell && (cell.v !== undefined || cell.f));
    });
    if (!hasContent) continue;
    populatedRows += 1;
    const rowNumber = rowIndex + 1;
    if (populatedRows > MAX_PROGRAM_IMPORT_ROWS) {
      throw new ProgramWorkbookError(`A maximum of ${MAX_PROGRAM_IMPORT_ROWS} program rows can be uploaded at a time.`);
    }

    const values = emptyImportValues();
    try {
      COLUMN_KEYS.forEach((key, index) => {
        const header = normalizeHeader(PROGRAM_TEMPLATE_HEADERS[index]);
        const column = headers.get(header);
        values[key] = column === undefined ? "" : cellValue(worksheet, rowIndex, column);
      });
      rows.push({
        rowNumber,
        name: values.name,
        input: inputForRow(values, lookups),
      });
    } catch (error) {
      errors.push({
        rowNumber,
        name: values.name || undefined,
        message: error instanceof Error ? error.message : "The row contains invalid program data.",
      });
    }
  }

  if (populatedRows === 0) {
    throw new ProgramWorkbookError('The "Programs" worksheet does not contain any program rows.');
  }

  return { rows, errors };
}
