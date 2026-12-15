import {onCall, HttpsError} from "firebase-functions/v2/https";
import * as logger from "firebase-functions/logger";
import {getGroqTextResponse} from "../shared/groq";

type TestGroqPromptRequest = {
  prompt?: string;
};

export const testGroqPrompt = onCall({region: "asia-south1"}, async (request) => {
  const payload = (request.data ?? {}) as TestGroqPromptRequest;
  const prompt = payload.prompt?.trim();

  if (!prompt) {
    throw new HttpsError("invalid-argument", "Prompt is required.");
  }

  if (prompt.length > 8000) {
    throw new HttpsError("invalid-argument", "Prompt is too long.");
  }

  try {
    const response = await getGroqTextResponse(prompt, {
      systemPrompt: "You are a concise assistant for product and engineering validation.",
      temperature: 0.2,
    });

    return {response};
  } catch (error) {
    logger.error("testGroqPrompt failed", error);
    throw new HttpsError("internal", "Groq request failed.");
  }
});
