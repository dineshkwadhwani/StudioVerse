import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const requestGroqChatCompletion = vi.hoisted(() => vi.fn());
vi.mock("@/lib/ai/groq", () => ({
  DEFAULT_GROQ_MODEL: "llama-3.3-70b-versatile",
  requestGroqChatCompletion,
}));

import { POST } from "@/app/api/bot/chat/route";

function request() {
  return new NextRequest("http://localhost/api/bot/chat", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      mode: "professional",
      messages: [{ role: "user", content: "Hello" }],
      personaName: "Assistant",
      tenantName: "Training Studio",
      professionalRole: "Trainer",
    }),
  });
}

describe("bot chat model configuration", () => {
  beforeEach(() => {
    vi.stubEnv("GROQ_API_KEY", "test-key");
    requestGroqChatCompletion.mockReset();
    requestGroqChatCompletion.mockResolvedValue({
      choices: [{ message: { content: "Hello" } }],
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("uses the configured model for chat", async () => {
    vi.stubEnv("GROQ_BOT_MODEL", " qwen/qwen3.8-27b ");
    expect((await POST(request())).status).toBe(200);
    expect(requestGroqChatCompletion).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ model: "qwen/qwen3.8-27b" }),
    );
  });

  it("preserves the default when no model is configured", async () => {
    vi.stubEnv("GROQ_BOT_MODEL", undefined);
    expect((await POST(request())).status).toBe(200);
    expect(requestGroqChatCompletion).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ model: "llama-3.3-70b-versatile" }),
    );
  });

  it("reports an explicitly empty model instead of silently falling back", async () => {
    vi.stubEnv("GROQ_BOT_MODEL", "  ");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await POST(request());
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "GROQ_BOT_MODEL must not be empty." });
    expect(requestGroqChatCompletion).not.toHaveBeenCalled();
  });
});
