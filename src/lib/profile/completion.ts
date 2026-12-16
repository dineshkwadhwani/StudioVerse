import type { ProfileUserType } from "@/types/profile";

const COMMON = ["fullName", "userType", "city", "phoneE164", "email"] as const;
const PERSONAL = [
  ...COMMON, "companyName", "addressLine1", "highestDegreeHeld", "fieldOfStudy", "yearsOfExperience",
  "currentRole", "bio", "linkedinUrl", "instagramHandle", "youtubeChannel", "websiteUrl",
] as const;
const FIELDS = {
  company: [
    "fullName", "userType", "companyName", "companyType", "city", "phoneE164", "email", "addressLine1",
    "state", "country", "postalCode", "companyLegalName", "companyDisplayName", "companyDescription",
    "industry", "employeeCountRange", "primaryContactName", "websiteUrl",
  ],
  professional: [
    ...PERSONAL, "professionalHeadline", "expertiseAreas", "certifications", "coachingExperienceYears",
    "trainingExperienceYears", "industryFocus", "languagesSpoken", "coachExperienceSummary",
    "coachIndustryExperience", "coachMethods", "coachTargetAudience", "coachSessionFormats",
    "coachCredentials", "coachOutcomeFocus", "coachAvailability",
  ],
  individual: [
    ...PERSONAL, "individualPortalPurpose", "individualExperienceLevel", "individualExpertiseLevel",
    "industryFocus", "expertiseAreas", "languagesSpoken", "individualDevelopmentAreas",
    "individualLearningPreferences", "individualTargetAudience", "individualGoals",
    "individualTimeCommitment", "individualPreferredSessionFormat", "individualTargetOutcomes", "individualCurrentChallenges",
  ],
} as const;
const ARRAY_FIELDS = new Set([
  "expertiseAreas", "certifications", "languagesSpoken", "coachMethods", "coachTargetAudience",
  "coachSessionFormats", "coachCredentials", "individualDevelopmentAreas", "individualLearningPreferences",
  "individualTargetAudience", "individualTargetOutcomes",
]);
const text = (value: unknown) => String(value ?? "").trim();

/** Recompute eligibility from shared fields using the selected studio's role, never stored completion flags. */
export function computeProfileCompletion(profile: Record<string, unknown>, role: ProfileUserType) {
  const companyName = profile.companyName ?? profile.companyDisplayName ?? profile.companyLegalName;
  const values: Record<string, unknown> = {
    ...profile, userType: role, companyName,
    companyDisplayName: profile.companyDisplayName ?? companyName,
    companyType: profile.companyType ?? role, phoneE164: profile.phoneE164 ?? profile.phone,
    addressLine1: profile.addressLine1 ?? profile.address,
    expertiseAreas: Array.isArray(profile.expertiseAreas) && profile.expertiseAreas.some((value) => text(value))
      ? profile.expertiseAreas : profile.coachExpertiseAreas,
  };
  const complete = (field: string) => {
    const value = values[field];
    return ARRAY_FIELDS.has(field)
      ? Array.isArray(value) && value.some((entry) => text(entry).length > 0)
      : text(value).length > 0;
  };
  const fields = FIELDS[role];
  const mandatory = role === "company" ? [...COMMON, "companyName"] : COMMON;
  const mandatoryProfileCompleted = mandatory.every(complete);
  return {
    mandatoryProfileCompleted,
    profileCompletionPercent: Math.round(fields.filter(complete).length / fields.length * 100),
    assignmentEligible: mandatoryProfileCompleted,
  };
}
