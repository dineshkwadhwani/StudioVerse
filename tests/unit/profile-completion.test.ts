import { describe, expect, it } from "vitest";
import { computeProfileCompletion } from "@/lib/profile/completion";

const company = {
  fullName: "Owner", companyName: "Company", city: "Pune", phoneE164: "+919999999999", email: "owner@example.invalid",
  addressLine1: "Address", state: "State", country: "India", postalCode: "123456", companyLegalName: "Company Limited",
  companyDescription: "Description", industry: "Services", employeeCountRange: "1-10", primaryContactName: "Owner",
  websiteUrl: "https://example.invalid",
};
describe("shared profile completion", () => {
  it("ignores persisted completion flags and uses the selected studio membership role", () => {
    const profile = { ...company, profileCompletionPercent: 100, mandatoryProfileCompleted: true, userType: "individual" };
    expect(computeProfileCompletion(profile, "company").profileCompletionPercent).toBe(100);
    expect(computeProfileCompletion(profile, "professional").profileCompletionPercent).toBeLessThan(100);
    expect(computeProfileCompletion({ profileCompletionPercent: 100 }, "individual").profileCompletionPercent).toBeLessThan(100);
  });
  it("normalizes legacy shared fields and does not count blank array entries or non-array fields", () => {
    const legacy = { ...company, phoneE164: undefined, phone: company.phoneE164, addressLine1: undefined, address: "Address" };
    expect(computeProfileCompletion(legacy, "company").profileCompletionPercent).toBe(100);
    const blank = computeProfileCompletion({ ...company, expertiseAreas: [" "], languagesSpoken: "English" }, "professional");
    const valid = computeProfileCompletion({ ...company, expertiseAreas: ["Leadership"], languagesSpoken: ["English"] }, "professional");
    expect(valid.profileCompletionPercent).toBeGreaterThan(blank.profileCompletionPercent);
  });
});
