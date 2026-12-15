const TELEGRAM_API_BASE = "https://api.telegram.org";

export type TelegramSendMessageResult = {
  ok: boolean;
  messageId: number;
};

function getTelegramConfig(): { token: string; chatId: string } {
  const token = process.env.TELEGRAM_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;

  if (!token) throw new Error("Missing TELEGRAM_TOKEN in environment.");
  if (!chatId) throw new Error("Missing TELEGRAM_CHAT_ID in environment.");

  return {token, chatId};
}

export async function sendTelegramMessage(
  text: string,
  overrideChatId?: string
): Promise<TelegramSendMessageResult> {
  if (!text.trim()) {
    throw new Error("Message text cannot be empty.");
  }

  const {token, chatId} = getTelegramConfig();
  const targetChatId = overrideChatId ?? chatId;

  const url = `${TELEGRAM_API_BASE}/bot${token}/sendMessage`;

  const response = await fetch(url, {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({
      chat_id: targetChatId,
      text: text.trim(),
      parse_mode: "HTML",
    }),
  });

  const data = (await response.json()) as {
    ok: boolean;
    result?: {message_id: number};
    description?: string;
  };

  if (!response.ok || !data.ok) {
    throw new Error(`Telegram API error (${response.status}): ${data.description ?? "Unknown error"}`);
  }

  return {
    ok: true,
    messageId: data.result?.message_id ?? 0,
  };
}
