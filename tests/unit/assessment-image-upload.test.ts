import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  uploadBytes: vi.fn(),
  getDownloadURL: vi.fn(),
}));

vi.mock("@/lib/db/functions", () => ({ httpsCallable: () => vi.fn() }));
vi.mock("@/services/firebase", () => ({ functions: {}, storage: {} }));
vi.mock("@/lib/db/storage", () => ({
  ref: (_storage: unknown, path: string) => ({ fullPath: path }),
  uploadBytes: mocks.uploadBytes,
  getDownloadURL: mocks.getDownloadURL,
}));

import { uploadAssessmentImage } from "@/services/assessments.service";

beforeEach(() => {
  mocks.uploadBytes.mockReset().mockResolvedValue({});
  mocks.getDownloadURL.mockReset().mockImplementation(
    async (storageRef: { fullPath: string }) => `https://example.test/${storageRef.fullPath}`,
  );
});

describe("assessment image uploads", () => {
  it("uses a fresh tenant-scoped URL when replacing an image with the same file type", async () => {
    const file = new File(["image"], "photo.png", { type: "image/png" });
    const args = { tenantId: "training-studio", assessmentId: "assessment-1", file };
    const first = await uploadAssessmentImage(args);
    const second = await uploadAssessmentImage(args);

    expect(first.assessmentImagePath).toMatch(/^assessments\/training-studio\/assessment-1\/cover-[\w-]+\.png$/);
    expect(second.assessmentImagePath).not.toBe(first.assessmentImagePath);
    expect(second.assessmentImageUrl).not.toBe(first.assessmentImageUrl);
    expect(mocks.uploadBytes).toHaveBeenNthCalledWith(
      2, { fullPath: second.assessmentImagePath }, file, { contentType: "image/png" },
    );
  });

  it("reports upload failures without returning an image URL", async () => {
    mocks.uploadBytes.mockRejectedValueOnce(new Error("Upload failed"));
    await expect(uploadAssessmentImage({
      tenantId: "training-studio",
      assessmentId: "assessment-1",
      file: new File(["image"], "photo.jpg", { type: "image/jpeg" }),
    })).rejects.toThrow("Upload failed");
    expect(mocks.getDownloadURL).not.toHaveBeenCalled();
  });
});
