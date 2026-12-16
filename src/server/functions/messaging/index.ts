import type { FnRegistry } from "@/server/functions/types";
import { unlockLead } from "./unlockLead";
import { unlockMessage } from "./unlockMessage";
import { sendIntroMessage } from "./sendIntroMessage";

export const messagingFunctions: FnRegistry = { unlockLead, unlockMessage, sendIntroMessage };
