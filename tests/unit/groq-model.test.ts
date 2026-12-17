import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { requestGroqChatCompletion } from "@/lib/ai/groq";
import { POST as chat } from "@/app/api/bot/chat/route";
import { POST as generateQuestions } from "@/app/api/assessments/generate-questions/route";
import { POST as analyzeAttempt } from "@/app/api/assessments/analyze-attempt/route";
import { POST as diagnostic } from "@/app/api/test/groq/route";

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
const messages = [{ role: "user" as const, content: "Hello" }];

function completion(content: string, model = "qwen/qwen3.8-27b") {
  return Response.json({ model, choices: [{ message: { content } }] });
}

function request(path: string, body: object) {
  return new NextRequest(`http://localhost${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("shared Groq model configuration", () => {
  beforeEach(() => {
    vi.stubEnv("GROQ_API_KEY", "test-key");
    vi.stubEnv("GROQ_MODEL", undefined);
    vi.stubEnv("GROQ_BOT_MODEL", undefined);
    vi.stubEnv("GROQ_CA_CERT_PATH", undefined);
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("uses the shared setting for bot, assessment generation and repair, reports, and diagnostics", async () => {
    vi.stubEnv("GROQ_MODEL", " qwen/qwen3.8-27b ");
    vi.stubEnv("GROQ_BOT_MODEL", "old-model");
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchMock
      .mockResolvedValueOnce(completion("Hello"))
      .mockResolvedValueOnce(completion("not json"))
      .mockResolvedValueOnce(completion(JSON.stringify({ questions: [{
        questionText: "What helps learning?",
        options: [{ label: "Practice", value: "A" }],
        correctAnswer: "A",
      }] })))
      .mockResolvedValueOnce(completion(JSON.stringify({ summary: "Keep practicing.", sections: [] })))
      .mockResolvedValueOnce(completion("Hello"));

    expect((await chat(request("/api/bot/chat", {
      mode: "professional", messages, personaName: "Assistant",
      tenantName: "Training Studio", professionalRole: "Trainer",
    }))).status).toBe(200);
    const questionsResponse = await generateQuestions(request("/api/assessments/generate-questions", {
      assessmentName: "Learning", assessmentContext: "", assessmentBenefit: "",
      renderStyle: "single-choice", questionGenerationPrompt: "Ask about learning", questionCount: 1,
    }));
    expect(questionsResponse.status).toBe(200);
    expect((await questionsResponse.json()).questions).toHaveLength(1);
    const reportResponse = await analyzeAttempt(request("/api/assessments/analyze-attempt", {
      assessmentName: "Learning", analysisPrompt: "Summarize",
      answers: [{ questionText: "What helps learning?", selectedLabel: "Practice", selectedValue: "A" }],
    }));
    expect(reportResponse.status).toBe(200);
    expect((await reportResponse.json()).model).toBe("qwen/qwen3.8-27b");
    expect((await diagnostic(request("/api/test/groq", { prompt: "Hello" }))).status).toBe(200);

    expect(fetchMock).toHaveBeenCalledTimes(5);
    for (const [, init] of fetchMock.mock.calls) {
      expect(JSON.parse(String(init.body)).model).toBe("qwen/qwen3.8-27b");
    }
    expect(JSON.parse(String(fetchMock.mock.calls[2][1].body)).response_format).toEqual({ type: "json_object" });
  });

  it("uses the old bot setting when the shared setting is absent", async () => {
    vi.stubEnv("GROQ_BOT_MODEL", "legacy-model");
    fetchMock.mockResolvedValueOnce(completion("Hello"));
    await requestGroqChatCompletion(messages);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body)).model).toBe("legacy-model");
  });

  it("preserves the previous default when neither setting exists", async () => {
    fetchMock.mockResolvedValueOnce(completion("Hello"));
    await requestGroqChatCompletion(messages);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body)).model).toBe("llama-3.3-70b-versatile");
  });

  it("rejects an explicitly empty shared setting", async () => {
    vi.stubEnv("GROQ_MODEL", " ");
    await expect(requestGroqChatCompletion(messages)).rejects.toThrow("GROQ_MODEL must not be empty.");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
