import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  uploadBytes: vi.fn(),
  getDownloadURL: vi.fn(),
}));

vi.mock("@/lib/db/firestore", () => ({}));
vi.mock("@/lib/db/functions", () => ({ httpsCallable: () => vi.fn() }));
vi.mock("@/services/firebase", () => ({ db: {}, functions: {}, storage: {} }));
vi.mock("@/lib/db/storage", () => ({
  ref: (_storage: unknown, path: string) => ({ fullPath: path }),
  uploadBytes: mocks.uploadBytes,
  getDownloadURL: mocks.getDownloadURL,
}));

import { uploadProgramThumbnail } from "@/services/programs.service";

beforeEach(() => {
  mocks.uploadBytes.mockReset().mockResolvedValue({});
  mocks.getDownloadURL.mockReset().mockImplementation(
    async (storageRef: { fullPath: string }) => `https://example.test/${storageRef.fullPath}`,
  );
});

describe("program thumbnail uploads", () => {
  it("uses a fresh tenant-scoped URL when replacing a thumbnail with the same file type", async () => {
    const file = new File(["image"], "photo.png", { type: "image/png" });
    const args = { tenantId: "training-studio", programId: "program-1", file };

    const first = await uploadProgramThumbnail(args);
    const second = await uploadProgramThumbnail(args);

    expect(first.thumbnailPath).toMatch(/^programs\/training-studio\/program-1\/thumbnail-[\w-]+\.png$/);
    expect(second.thumbnailPath).not.toBe(first.thumbnailPath);
    expect(second.thumbnailUrl).not.toBe(first.thumbnailUrl);
    expect(mocks.uploadBytes).toHaveBeenNthCalledWith(
      2, { fullPath: second.thumbnailPath }, file, { contentType: "image/png" },
    );
  });

  it("reports upload failures without returning a thumbnail URL", async () => {
    mocks.uploadBytes.mockRejectedValueOnce(new Error("Upload failed"));
    await expect(uploadProgramThumbnail({
      tenantId: "training-studio",
      programId: "program-1",
      file: new File(["image"], "photo.jpg", { type: "image/jpeg" }),
    })).rejects.toThrow("Upload failed");
    expect(mocks.getDownloadURL).not.toHaveBeenCalled();
  });
});
