import type { FnRegistry } from "@/server/functions/types";
import { seedLanguages } from "@/server/functions/admin/seedLanguages";
import { seedTaxonomyFromXlsx } from "@/server/functions/admin/seedTaxonomyFromXlsx";
import { seedCompetencies } from "@/server/functions/admin/seedCompetencies";
import {
  seedBotPackages,
  seedCreditPackages,
  seedEarningPackages,
  seedLeadPackages,
  seedListingPackages,
  seedPromotionPackages,
} from "@/server/functions/admin/seedEarningPackages";

export const adminFunctions: FnRegistry = {
  seedLanguages,
  seedTaxonomyFromXlsx,
  seedCompetencies,
  seedEarningPackages,
  seedCreditPackages,
  seedPromotionPackages,
  seedListingPackages,
  seedBotPackages,
  seedLeadPackages,
};
