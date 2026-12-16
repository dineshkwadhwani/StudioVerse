import "server-only";
import type { FnRegistry } from "@/server/functions/types";
import { walletFunctions } from "@/server/functions/wallets";
import { messagingFunctions } from "@/server/functions/messaging";
import { contentFunctions } from "@/server/functions/content";
import { adminFunctions } from "@/server/functions/admin";

export const functionRegistry: FnRegistry = {
  ...walletFunctions,
  ...messagingFunctions,
  ...contentFunctions,
  ...adminFunctions,
};
