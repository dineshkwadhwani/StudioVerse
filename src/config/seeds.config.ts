// Static config for available seed scripts per tenant

export type SeedScriptConfig = {
  id: string;
  displayName: string;
  description: string;
  tenants: string[]; // e.g. ["coaching-studio", "training-studio"]
};

export const SEED_SCRIPTS: SeedScriptConfig[] = [
  {
    id: "languages",
    displayName: "Languages",
    description: "Seed 30 major languages for dropdowns.",
    tenants: ["coaching-studio", "training-studio", "recruitment-studio"],
  },
  {
    id: "taxonomy",
    displayName: "Taxonomy",
    description: "Import tenant-specific categories, subcategories, and topics from an Excel workbook.",
    tenants: ["coaching-studio", "training-studio", "recruitment-studio"],
  },
  {
    id: "competencies",
    displayName: "Competencies",
    description: "Seed 5 competency tables into the competency collection.",
    tenants: ["coaching-studio", "training-studio", "recruitment-studio"],
  },
  {
    id: "earningPackages",
    displayName: "Credit Packages",
    description: "Seed credit packages (coins) for the tenant.",
    tenants: ["coaching-studio", "training-studio", "recruitment-studio"],
  },
  {
    id: "listingPackages",
    displayName: "Listing Packages",
    description: "Seed free listing packages for program, assessment, and event.",
    tenants: ["coaching-studio", "training-studio", "recruitment-studio"],
  },
  {
    id: "promotionPackages",
    displayName: "Promotion Packages",
    description: "Seed free promotion packages for program, assessment, and event.",
    tenants: ["coaching-studio", "training-studio", "recruitment-studio"],
  },
  {
    id: "botPackages",
    displayName: "Bot Hero Packages",
    description: "Seed free bot hero packages for the tenant.",
    tenants: ["coaching-studio", "training-studio", "recruitment-studio"],
  },
  {
    id: "leadPackages",
    displayName: "Lead Packages",
    description: "Seed lead packages (company, coach, individual) for the tenant.",
    tenants: ["coaching-studio", "training-studio", "recruitment-studio"],
  },
];

export const SEED_TENANTS = [
  { id: "coaching-studio", label: "Coaching Studio" },
  { id: "training-studio", label: "Training Studio" },
  { id: "recruitment-studio", label: "Recruitment Studio" },
];
