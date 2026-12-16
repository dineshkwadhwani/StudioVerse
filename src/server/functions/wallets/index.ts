import type { FnRegistry } from "@/server/functions/types";
import {
  backfillTenantTreasuryWallets,
  issueProfileCompletionReward,
  issueRegistrationBonus,
  processReferralJoinWithTreasury,
} from "./handlers";

export const walletFunctions: FnRegistry = {
  issueRegistrationBonus,
  issueProfileCompletionReward,
  backfillTenantTreasuryWallets,
  processReferralJoinWithTreasury,
};
