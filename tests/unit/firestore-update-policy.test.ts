import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  insert: vi.fn(),
  update: vi.fn(),
  updated: vi.fn(),
}));

vi.mock("@/lib/supabase/client", () => ({
  createSupabaseBrowserClient: () => ({
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: mocks.read }) }),
      insert: mocks.insert,
      update: (row: unknown) => {
        mocks.update(row);
        return { eq: () => ({ select: () => ({ maybeSingle: mocks.updated }) }) };
      },
    }),
  }),
}));

import { doc, setDoc, updateDoc } from "@/lib/db/firestore";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.read.mockResolvedValue({
    data: { id: "assignment", tenant_id: "training-studio", status: "pending", data: {} },
    error: null,
  });
  mocks.updated.mockResolvedValue({ data: { id: "assignment" }, error: null });
  mocks.insert.mockResolvedValue({ error: null });
});

describe("document writes under RLS", () => {
  it("uses UPDATE for an existing document, without requiring INSERT permission", async () => {
    await updateDoc(doc({}, "assignments", "assignment"), { status: "completed" });
    expect(mocks.update).toHaveBeenCalledWith(expect.objectContaining({ status: "completed" }));
    expect(mocks.insert).not.toHaveBeenCalled();
  });

  it("updates existing set operations and inserts new ones", async () => {
    await setDoc(doc({}, "assignments", "assignment"), { status: "completed" }, { merge: true });
    expect(mocks.update).toHaveBeenCalledOnce();
    mocks.read.mockResolvedValue({ data: null, error: null });
    await setDoc(doc({}, "assignments", "new"), { tenantId: "training-studio", status: "pending" });
    expect(mocks.insert).toHaveBeenCalledOnce();
  });

  it("reports an update denied or removed after the initial read", async () => {
    mocks.updated.mockResolvedValue({ data: null, error: null });
    await expect(updateDoc(doc({}, "assignments", "assignment"), { status: "completed" }))
      .rejects.toThrow("document could not be updated");
  });
});
