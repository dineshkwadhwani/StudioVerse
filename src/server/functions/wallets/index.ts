import type { FnRegistry } from "@/server/functions/types";
import { createMemberAssignment, createMemberCohortAssignment } from "./assignments";
import { manageResourcePlacement, submitMemberBotHero, decideMemberBotHero } from "./placements";
import { createMemberDevelopmentPlan, updateMemberDevelopmentPlan } from "./development";
import {
  backfillTenantTreasuryWallets,
  issueProfileCompletionReward,
  issueRegistrationBonus,
  processReferralJoinWithTreasury,
} from "./handlers";
import {
  allocateMemberCoins,
  debitMemberCredits,
  decideMemberCashout,
  decideMemberCoinRequest,
  initializeMemberWallet,
  submitMemberCashout,
  submitMemberCoinRequest,
} from "./mutations";

export const walletFunctions: FnRegistry = {
  createMemberDevelopmentPlan,
  updateMemberDevelopmentPlan,
  createMemberAssignment,
  createMemberCohortAssignment,
  manageResourcePlacement,
  submitMemberBotHero,
  decideMemberBotHero,
  issueRegistrationBonus,
  issueProfileCompletionReward,
  backfillTenantTreasuryWallets,
  processReferralJoinWithTreasury,
  initializeMemberWallet,
  allocateMemberCoins,
  debitMemberCredits,
  submitMemberCoinRequest,
  decideMemberCoinRequest,
  submitMemberCashout,
  decideMemberCashout,
};
