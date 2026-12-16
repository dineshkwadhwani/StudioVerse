/**
 * Firestore-compatible data access over Supabase Postgres.
 *
 * Services keep their document-style API (collection/doc/getDocs/query/...) while rows live in
 * typed Postgres columns plus a `data jsonb` overflow column. Field names are camelCase in code and
 * snake_case in SQL; fields without a matching column are stored inside `data`.
 * Trust boundaries are enforced by RLS, not by this layer.
 */
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { DB_SCHEMA, type ColumnKind } from "@/lib/db/schema.generated";

/* ---------------------------------- types --------------------------------- */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type DocumentData = { [field: string]: any };
export type WithFieldValue<T> = T | { [K in keyof T]?: unknown };
export type UpdateData<T> = { [field: string]: unknown } & Partial<T>;
export type Firestore = { readonly __db: true };
export type Unsubscribe = () => void;
export type WhereFilterOp = "==" | "!=" | "<" | "<=" | ">" | ">=" | "in" | "not-in" | "array-contains" | "array-contains-any";
export type OrderByDirection = "asc" | "desc";

export class Timestamp {
  constructor(public readonly seconds: number, public readonly nanoseconds: number = 0) {}
  static now(): Timestamp {
    return Timestamp.fromMillis(Date.now());
  }
  static fromDate(date: Date): Timestamp {
    return Timestamp.fromMillis(date.getTime());
  }
  static fromMillis(ms: number): Timestamp {
    return new Timestamp(Math.floor(ms / 1000), (ms % 1000) * 1_000_000);
  }
  toDate(): Date {
    return new Date(this.toMillis());
  }
  toMillis(): number {
    return this.seconds * 1000 + Math.floor(this.nanoseconds / 1_000_000);
  }
  toJSON(): string {
    return this.toDate().toISOString();
  }
  isEqual(other: Timestamp): boolean {
    return this.toMillis() === other.toMillis();
  }
  valueOf(): string {
    return String(this.toMillis());
  }
}

type FieldValueKind =
  | { kind: "serverTimestamp" }
  | { kind: "increment"; by: number }
  | { kind: "arrayUnion"; items: unknown[] }
  | { kind: "arrayRemove"; items: unknown[] }
  | { kind: "delete" };

export class FieldValue {
  constructor(readonly op: FieldValueKind) {}
}

export const serverTimestamp = (): FieldValue => new FieldValue({ kind: "serverTimestamp" });
export const increment = (by: number): FieldValue => new FieldValue({ kind: "increment", by });
export const arrayUnion = (...items: unknown[]): FieldValue => new FieldValue({ kind: "arrayUnion", items });
export const arrayRemove = (...items: unknown[]): FieldValue => new FieldValue({ kind: "arrayRemove", items });
export const deleteField = (): FieldValue => new FieldValue({ kind: "delete" });

/* --------------------------------- mapping -------------------------------- */

type Schema = Record<string, Record<string, ColumnKind>>;
const SCHEMA = DB_SCHEMA as unknown as Schema;

const PRIMARY_KEY_OVERRIDES: Record<string, string> = { earning_packages: "tenant_id" };
const FIELD_ALIASES: Record<string, Record<string, string>> = { users: { uid: "id" }, tenants: { tenantId: "id", tenantName: "name" } };
const DOC_COLLECTION_ALIASES: Record<string, string> = {
  assessmentReports: "assessment_reports",
  assessmentQuestions: "assessment_questions",
  assessmentAttempts: "assessment_attempts",
};

// Legacy owner id of tenant treasury wallets, which have no user account in Postgres.
export const TREASURY_OWNER_USER_ID = "9767676738";
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:?\d{2})$/;

const camelToSnake = (value: string): string => value.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
const snakeToCamel = (value: string): string => value.replace(/_([a-z0-9])/g, (_m, c: string) => c.toUpperCase());

function tableFor(collectionName: string): string {
  const table = DOC_COLLECTION_ALIASES[collectionName] ?? camelToSnake(collectionName);
  if (!SCHEMA[table]) {
    throw new Error(`Unknown collection "${collectionName}" (no matching Supabase table).`);
  }
  return table;
}

const primaryKey = (table: string): string => PRIMARY_KEY_OVERRIDES[table] ?? "id";

function columnFor(table: string, field: string): string | null {
  const alias = FIELD_ALIASES[table]?.[field];
  const column = alias ?? camelToSnake(field);
  return SCHEMA[table][column] ? column : null;
}

function toTimestampIfDate(value: unknown): unknown {
  if (typeof value === "string" && ISO_DATE.test(value)) {
    const ms = Date.parse(value);
    if (!Number.isNaN(ms)) return Timestamp.fromMillis(ms);
  }
  return value;
}

function reviveData(value: unknown, key = ""): unknown {
  if (Array.isArray(value)) return value.map((item) => reviveData(item, key));
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, reviveData(v, k)]));
  }
  return /(At|Timestamp)$/.test(key) ? toTimestampIfDate(value) : value;
}

function serialize(value: unknown): unknown {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(serialize);
  if (value && typeof value === "object" && !(value instanceof FieldValue)) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [k, serialize(v)]),
    );
  }
  return value;
}

function rowToDoc(table: string, row: Record<string, unknown>): DocumentData {
  const doc: DocumentData = {};
  const data = (row.data && typeof row.data === "object" ? row.data : {}) as DocumentData;
  Object.assign(doc, reviveData(data) as DocumentData);

  for (const [column, kind] of Object.entries(SCHEMA[table])) {
    if (column === "data") continue;
    const value = row[column];
    if (value === undefined || value === null) {
      if (value === null && !(snakeToCamel(column) in doc)) doc[snakeToCamel(column)] = null;
      continue;
    }
    doc[snakeToCamel(column)] = kind === "timestamp" ? toTimestampIfDate(value) : value;
  }

  const pk = primaryKey(table);
  if (table === "users") doc.uid = row.id;
  if (table === "tenants") {
    doc.tenantId = row.id;
    doc.tenantName = row.name;
  }
  if ((table === "wallets" || table === "wallet_transactions") && row.user_id == null) doc.userId = TREASURY_OWNER_USER_ID;
  if (pk === "tenant_id") doc.id = row.tenant_id;
  return doc;
}

function applyFieldValues(existing: DocumentData | null, incoming: DocumentData): DocumentData {
  const out: DocumentData = {};
  for (const [key, value] of Object.entries(incoming)) {
    if (value === undefined) continue;
    if (value instanceof FieldValue) {
      const current = existing?.[key];
      const op = value.op;
      if (op.kind === "serverTimestamp") out[key] = Timestamp.now();
      else if (op.kind === "increment") out[key] = (typeof current === "number" ? current : 0) + op.by;
      else if (op.kind === "arrayUnion") {
        const base = Array.isArray(current) ? current : [];
        out[key] = [...base, ...op.items.filter((i) => !base.some((b) => JSON.stringify(b) === JSON.stringify(i)))];
      } else if (op.kind === "arrayRemove") {
        const base = Array.isArray(current) ? current : [];
        out[key] = base.filter((b) => !op.items.some((i) => JSON.stringify(b) === JSON.stringify(i)));
      } else if (op.kind === "delete") out[key] = null;
    } else {
      out[key] = value;
    }
  }
  return out;
}

function docToRow(table: string, doc: DocumentData, id: string | null): Record<string, unknown> {
  const columns = SCHEMA[table];
  const row: Record<string, unknown> = {};
  const overflow: DocumentData = {};

  for (const [field, raw] of Object.entries(doc)) {
    if (raw === undefined) continue;
    const column = columnFor(table, field);
    if (column && column !== "data") {
      if (column === primaryKey(table)) continue;
      const isUuidColumn = (table === "wallets" || table === "wallet_transactions") && /user_id$/.test(column);
      if (isUuidColumn && typeof raw === "string" && !UUID_PATTERN.test(raw)) {
        row[column] = null;
        continue;
      }
      row[column] = serialize(raw);
    } else if (columns.data) {
      overflow[field] = serialize(raw);
    }
  }

  if (columns.data && Object.keys(overflow).length > 0) row.data = overflow;
  if (id !== null) row[primaryKey(table)] = id;
  return row;
}

/* ------------------------------ refs & queries ----------------------------- */

export class CollectionReference {
  readonly type = "collection" as const;
  constructor(readonly table: string, readonly path: string) {}
  get id(): string {
    return this.path;
  }
}

export class DocumentReference {
  readonly type = "document" as const;
  constructor(readonly table: string, readonly id: string, readonly collectionPath: string) {}
  get path(): string {
    return `${this.collectionPath}/${this.id}`;
  }
  get parent(): CollectionReference {
    return new CollectionReference(this.table, this.collectionPath);
  }
}

export type QueryConstraint = Constraint;
type Constraint =
  | { type: "where"; field: string; op: WhereFilterOp; value: unknown }
  | { type: "orderBy"; field: string; direction: OrderByDirection }
  | { type: "limit"; count: number };

export class Query {
  readonly type = "query" as const;
  constructor(readonly table: string, readonly collectionPath: string, readonly constraints: Constraint[] = []) {}
}

type QueryLike = CollectionReference | Query;

export function collection(_db: Firestore | unknown, path: string): CollectionReference {
  return new CollectionReference(tableFor(path), path);
}

export function doc(first: Firestore | CollectionReference | unknown, pathOrId?: string, id?: string): DocumentReference {
  if (first instanceof CollectionReference) {
    return new DocumentReference(first.table, pathOrId ?? crypto.randomUUID(), first.path);
  }
  if (!pathOrId) throw new Error("doc() requires a collection path.");
  return new DocumentReference(tableFor(pathOrId), id ?? crypto.randomUUID(), pathOrId);
}

export const where = (field: string, op: WhereFilterOp, value: unknown): Constraint => ({ type: "where", field, op, value });
export const orderBy = (field: string, direction: OrderByDirection = "asc"): Constraint => ({ type: "orderBy", field, direction });
export const limit = (count: number): Constraint => ({ type: "limit", count });

export function query(base: QueryLike, ...constraints: Constraint[]): Query {
  const existing = base instanceof Query ? base.constraints : [];
  const path = base instanceof Query ? base.collectionPath : base.path;
  return new Query(base.table, path, [...existing, ...constraints]);
}

/* -------------------------------- snapshots -------------------------------- */

export class DocumentSnapshot {
  constructor(readonly ref: DocumentReference, protected readonly payload: DocumentData | null) {}
  get id(): string {
    return this.ref.id;
  }
  exists(): this is QueryDocumentSnapshot {
    return this.payload !== null;
  }
  data(): DocumentData | undefined {
    return this.payload ?? undefined;
  }
  get(field: string): unknown {
    return this.payload?.[field];
  }
}
export class QueryDocumentSnapshot extends DocumentSnapshot {
  override data(): DocumentData {
    return super.data() ?? {};
  }
}

export class QuerySnapshot {
  constructor(readonly docs: QueryDocumentSnapshot[]) {}
  get empty(): boolean {
    return this.docs.length === 0;
  }
  get size(): number {
    return this.docs.length;
  }
  forEach(callback: (snapshot: QueryDocumentSnapshot) => void): void {
    this.docs.forEach(callback);
  }
}

/* ------------------------------- execution -------------------------------- */

export type DbClient = ReturnType<typeof createSupabaseBrowserClient>;

function fail(error: { message: string; code?: string } | null, action: string): void {
  if (error) throw new Error(`${action} failed: ${error.message}`);
}

function filterColumn(table: string, field: string): { ref: string; kind: ColumnKind | "data" } {
  const column = columnFor(table, field);
  if (column) return { ref: column, kind: SCHEMA[table][column] };
  if (!SCHEMA[table].data) throw new Error(`Field "${field}" is not queryable on ${table}.`);
  return { ref: `data->>${field}`, kind: "data" };
}

function filterValue(kind: ColumnKind | "data", value: unknown): unknown {
  const v = serialize(value);
  if (kind === "data") return v === null ? null : String(v);
  return v;
}

function versionOf(table: string, row: Record<string, unknown>): string | null {
  const stamp = SCHEMA[table].updated_at ? row.updated_at : row.created_at;
  return typeof stamp === "string" ? stamp : null;
}

function setNested(target: DocumentData, dotted: string, value: unknown): void {
  const parts = dotted.split(".");
  let cursor: DocumentData = target;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const next = cursor[parts[i]];
    cursor[parts[i]] = next && typeof next === "object" && !Array.isArray(next) ? { ...(next as DocumentData) } : {};
    cursor = cursor[parts[i]] as DocumentData;
  }
  cursor[parts[parts.length - 1]] = value;
}

function mergeUpdate(existing: DocumentData, data: DocumentData): DocumentData {
  const next = { ...existing };
  for (const [field, value] of Object.entries(applyFieldValues(existing, data))) {
    if (field.includes(".")) setNested(next, field, value);
    else next[field] = value;
  }
  return next;
}

type QueuedWrite =
  | { kind: "set"; ref: DocumentReference; data: DocumentData; merge: boolean }
  | { kind: "update"; ref: DocumentReference; data: DocumentData }
  | { kind: "delete"; ref: DocumentReference };

const refKey = (ref: DocumentReference): string => `${ref.table}/${ref.id}`;
const MAX_TX_ATTEMPTS = 6;

/** Builds the document API bound to a Supabase client (browser session, or service role on the server). */
export function createDocumentStore(getClient: () => DbClient) {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  function buildSelect(source: QueryLike): any {
    const table = source.table;
    let builder: any = getClient().from(table).select("*");
    const constraints = source instanceof Query ? source.constraints : [];

    for (const c of constraints) {
      if (c.type === "where") {
        const { ref, kind } = filterColumn(table, c.field);
        const value = filterValue(kind, c.value);
        if (c.op === "==") builder = value === null ? builder.is(ref, null) : builder.eq(ref, value);
        else if (c.op === "!=") builder = value === null ? builder.not(ref, "is", null) : builder.neq(ref, value);
        else if (c.op === "<") builder = builder.lt(ref, value);
        else if (c.op === "<=") builder = builder.lte(ref, value);
        else if (c.op === ">") builder = builder.gt(ref, value);
        else if (c.op === ">=") builder = builder.gte(ref, value);
        else if (c.op === "in") builder = builder.in(ref, (c.value as unknown[]).map((v) => filterValue(kind, v)));
        else if (c.op === "not-in") builder = builder.not(ref, "in", `(${(c.value as unknown[]).map((v) => String(serialize(v))).join(",")})`);
        else if (c.op === "array-contains") {
          builder = kind === "array" ? builder.contains(ref, [value]) : builder.contains("data", { [c.field]: [value] });
        } else if (c.op === "array-contains-any") builder = builder.overlaps(ref, c.value as unknown[]);
      } else if (c.type === "orderBy") {
        builder = builder.order(filterColumn(table, c.field).ref, { ascending: c.direction !== "desc" });
      } else if (c.type === "limit") {
        builder = builder.limit(c.count);
      }
    }
    return builder;
  }

  const versions = new WeakMap<DocumentSnapshot, string | null>();

  async function getDocs(source: QueryLike): Promise<QuerySnapshot> {
    const { data, error } = await buildSelect(source);
    fail(error, `Reading ${source.table}`);
    const pk = primaryKey(source.table);
    const path = source instanceof Query ? source.collectionPath : source.path;
    const docs = ((data ?? []) as Record<string, unknown>[]).map((row) => {
      const snapshot = new QueryDocumentSnapshot(new DocumentReference(source.table, String(row[pk]), path), rowToDoc(source.table, row));
      versions.set(snapshot, versionOf(source.table, row));
      return snapshot;
    });
    return new QuerySnapshot(docs);
  }

  async function getDoc(ref: DocumentReference): Promise<DocumentSnapshot> {
    const { data, error } = await getClient().from(ref.table).select("*").eq(primaryKey(ref.table), ref.id).maybeSingle();
    fail(error, `Reading ${ref.path}`);
    const row = data as Record<string, unknown> | null;
    const snapshot = new DocumentSnapshot(ref, row ? rowToDoc(ref.table, row) : null);
    versions.set(snapshot, row ? versionOf(ref.table, row) : null);
    return snapshot;
  }

  async function getCountFromServer(source: QueryLike): Promise<{ data: () => { count: number } }> {
    const snapshot = await getDocs(source);
    return { data: () => ({ count: snapshot.size }) };
  }

  async function writeDoc(ref: DocumentReference, merged: DocumentData, exists: boolean): Promise<void> {
    const row = docToRow(ref.table, merged, ref.id);
    const table = getClient().from(ref.table);
    if (exists) {
      const { data, error } = await table.update(row).eq(primaryKey(ref.table), ref.id)
        .select(primaryKey(ref.table)).maybeSingle();
      fail(error, `Writing ${ref.path}`);
      if (!data) throw new Error(`Writing ${ref.path}: document could not be updated.`);
      return;
    }
    const { error } = await table.insert(row);
    fail(error, `Writing ${ref.path}`);
  }

  async function setDoc(ref: DocumentReference, data: DocumentData, options?: { merge?: boolean }): Promise<void> {
    const snapshot = await getDoc(ref);
    const existing = options?.merge ? snapshot.data() ?? null : null;
    const resolved = applyFieldValues(existing, data);
    await writeDoc(ref, options?.merge ? { ...(existing ?? {}), ...resolved } : resolved, snapshot.exists());
  }

  async function updateDoc(ref: DocumentReference, data: DocumentData): Promise<void> {
    const snapshot = await getDoc(ref);
    if (!snapshot.exists()) throw new Error(`Cannot update ${ref.path}: document does not exist.`);
    await writeDoc(ref, mergeUpdate({ ...snapshot.data() }, data), true);
  }

  async function addDoc(source: CollectionReference, data: DocumentData): Promise<DocumentReference> {
    const ref = new DocumentReference(source.table, crypto.randomUUID(), source.path);
    await writeDoc(ref, applyFieldValues(null, data), false);
    return ref;
  }

  async function deleteDoc(ref: DocumentReference): Promise<void> {
    const { error } = await getClient().from(ref.table).delete().eq(primaryKey(ref.table), ref.id);
    fail(error, `Deleting ${ref.path}`);
  }

  function onSnapshot(source: QueryLike | DocumentReference, next: (snapshot: any) => void, onError?: (error: Error) => void): Unsubscribe {
    let active = true;
    const run = async () => {
      try {
        const snapshot = source instanceof DocumentReference ? await getDoc(source) : await getDocs(source);
        if (active) next(snapshot);
      } catch (error) {
        onError?.(error as Error);
      }
    };
    void run();
    const timer = setInterval(run, 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }

  /**
   * Applies queued writes in one database transaction. Rows read first are version-checked so concurrent
   * changes force a retry (`reads` maps ref key -> version observed). Returns false on conflict.
   */
  async function commitWrites(writes: QueuedWrite[], reads: Map<string, { ref: DocumentReference; version: string | null }>): Promise<boolean> {
    const working = new Map<string, { ref: DocumentReference; doc: DocumentData | null; deleted: boolean }>();
    const expected = new Map<string, { ref: DocumentReference; version: string | null }>(reads);

    for (const write of writes) {
      const key = refKey(write.ref);
      let entry = working.get(key);
      if (!entry) {
        const known = reads.get(key);
        const snapshot = await getDoc(write.ref);
        const version = versions.get(snapshot) ?? null;
        if (known && known.version !== version) return false;
        if (!known) expected.set(key, { ref: write.ref, version });
        entry = { ref: write.ref, doc: snapshot.exists() ? { ...snapshot.data() } : null, deleted: false };
        working.set(key, entry);
      }
      if (write.kind === "delete") {
        entry.deleted = true;
        entry.doc = null;
      } else if (write.kind === "set") {
        const resolved = applyFieldValues(entry.doc, write.data);
        entry.doc = write.merge ? { ...(entry.doc ?? {}), ...resolved } : resolved;
        entry.deleted = false;
      } else {
        if (!entry.doc) throw new Error(`Cannot update ${write.ref.path}: document does not exist.`);
        entry.doc = mergeUpdate(entry.doc, write.data);
      }
    }

    const payload = [...working.values()].map((entry) => ({
      table: entry.ref.table,
      pk: primaryKey(entry.ref.table),
      id: entry.ref.id,
      ...(entry.deleted ? { op: "delete" } : { op: "upsert", row: docToRow(entry.ref.table, entry.doc as DocumentData, entry.ref.id) }),
    }));
    const guard = [...expected.values()].map((entry) => ({
      table: entry.ref.table,
      pk: primaryKey(entry.ref.table),
      id: entry.ref.id,
      version: entry.version,
    }));

    const { data, error } = await getClient().rpc("apply_writes", { p_writes: payload, p_expected: guard });
    fail(error, "Committing writes");
    return Boolean((data as { ok?: boolean } | null)?.ok);
  }

  class WriteBatch {
    protected readonly queue: QueuedWrite[] = [];
    set(ref: DocumentReference, data: DocumentData, options?: { merge?: boolean }): this {
      this.queue.push({ kind: "set", ref, data, merge: Boolean(options?.merge) });
      return this;
    }
    update(ref: DocumentReference, data: DocumentData): this {
      this.queue.push({ kind: "update", ref, data });
      return this;
    }
    delete(ref: DocumentReference): this {
      this.queue.push({ kind: "delete", ref });
      return this;
    }
    async commit(): Promise<void> {
      for (let attempt = 0; attempt < MAX_TX_ATTEMPTS; attempt += 1) {
        if (await commitWrites(this.queue, new Map())) return;
      }
      throw new Error("Write conflict: please retry.");
    }
  }

  class Transaction extends WriteBatch {
    readonly reads = new Map<string, { ref: DocumentReference; version: string | null }>();
    async get(ref: DocumentReference): Promise<DocumentSnapshot> {
      const snapshot = await getDoc(ref);
      this.reads.set(refKey(ref), { ref, version: versions.get(snapshot) ?? null });
      return snapshot;
    }
    async attempt(): Promise<boolean> {
      return commitWrites(this.queue, this.reads);
    }
  }

  /** Atomic with optimistic retry: the callback re-runs when a document it read changed before commit. */
  async function runTransaction<T>(_db: Firestore | unknown, update: (tx: Transaction) => Promise<T>): Promise<T> {
    for (let attempt = 0; attempt < MAX_TX_ATTEMPTS; attempt += 1) {
      const tx = new Transaction();
      const result = await update(tx);
      if (await tx.attempt()) return result;
    }
    throw new Error("Transaction failed after repeated conflicts. Please try again.");
  }

  const writeBatch = (_db?: Firestore | unknown): WriteBatch => new WriteBatch();

  return { getDocs, getDoc, getCountFromServer, setDoc, updateDoc, addDoc, deleteDoc, onSnapshot, runTransaction, writeBatch };
}

/* ------------------------------ browser instance --------------------------- */

let clientOverride: DbClient | null = null;

/** Lets integration scripts run the layer with an explicit (e.g. signed-in) Supabase client. */
export function setDbClientForTesting(override: DbClient | null): void {
  clientOverride = override;
}

const browserStore = createDocumentStore(() => clientOverride ?? createSupabaseBrowserClient());

export const getDocs = browserStore.getDocs;
export const getDoc = browserStore.getDoc;
export const getCountFromServer = browserStore.getCountFromServer;
export const setDoc = browserStore.setDoc;
export const updateDoc = browserStore.updateDoc;
export const addDoc = browserStore.addDoc;
export const deleteDoc = browserStore.deleteDoc;
export const onSnapshot = browserStore.onSnapshot;
export const runTransaction = browserStore.runTransaction;
export const writeBatch = browserStore.writeBatch;
export type Transaction = Parameters<Parameters<typeof runTransaction>[1]>[0];
export type WriteBatch = ReturnType<typeof writeBatch>;
