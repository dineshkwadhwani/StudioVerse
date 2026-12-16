import type { FnRegistry } from "@/server/functions/types";
import { createAssessment, updateAssessment } from "./assessments";
import { createEvent, updateEvent } from "./events";
import { createProgram, updateProgram } from "./programs";

export const contentFunctions: FnRegistry = {
  createProgram,
  updateProgram,
  createEvent,
  updateEvent,
  createAssessment,
  updateAssessment,
};
