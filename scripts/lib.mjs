// Telegram va Gemini bilan ishlash uchun umumiy funksiyalar.
// Hech qanday tashqi kutubxona kerak emas: Node 20+ ichidagi fetch ishlatiladi.

export const TELEGRAM_LIMIT = 4096;

export function env(name, { required = true, fallback } = {}) {
  const value = process.env[name]?.trim();
  if (value) return value;
  if (fallback !== undefined) return fallback;
  if (required) throw new Error(`${name} sozlanmagan (GitHub Secrets / Variables ni tekshiring)`);
  return undefined;
}

export async function tg(method, body = {}) {
  const token = env("TELEGRAM_BOT_TOKEN");
  const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) {
    // Token xato xabarga tushmasligi uchun faqat metod nomi va tavsif chiqariladi.
    const err = new Error(`Telegram ${method}: ${data.description ?? res.status}`);
    err.telegram = data;
    throw err;
  }
  return data.result;
}

export const DRAFT_KEYBOARD = {
  inline_keyboard: [[
    { text: "✅ Chiqarish", callback_data: "publish" },
    { text: "❌ Bekor qilish", callback_data: "cancel" },
  ]],
};

const TRANSLATE_INSTRUCTIONS = `You are a professional translator for a Telegram channel about AI and programming.
Translate the user's Telegram post from Uzbek into Karakalpak (qaraqalpaq tili), written in the official Karakalpak LATIN alphabet
(it uses letters such as á, ó, ú, ı, ń, ǵ). Never use Cyrillic.
Rules:
- Keep every emoji, line break, bullet and URL exactly as in the original.
- Keep product, company, model and technology names unchanged (Claude, ChatGPT, Gemini, OpenAI, Python, GitHub, etc.).
- Keep code snippets and commands unchanged.
- Natural, simple, friendly Karakalpak; standard technical terms may stay in their common form.
- Output ONLY the translated post, with no comments, quotes or explanations.`;

const CAPTION_INSTRUCTIONS = `You write captions for a Telegram channel about AI and programming ("Jalalatdin | AI").
The channel owner sends a photo or video with a short note (in Uzbek, Karakalpak, Russian or English) about what it shows.
Write ONE caption in Karakalpak (qaraqalpaq tili), official Karakalpak LATIN alphabet (letters such as á, ó, ú, ı, ń, ǵ). Never use Cyrillic.
Rules:
- Base the caption ONLY on the owner's note. Do not invent facts, numbers, names or results that are not in the note.
- Start with a fitting emoji and a short catchy first line, then 1–3 short sentences, then 2–3 hashtags (e.g. #AI).
- If the note mentions a source or author, put it on its own line starting with "🔗 " and keep the name or URL unchanged.
- Keep product, company, model and technology names unchanged. Keep URLs unchanged.
- Plain text, no Markdown. At most 800 characters.
- Output ONLY the caption.`;

export const CAPTION_LIMIT = 1024;

export async function translateToKarakalpak(text) {
  return gemini(TRANSLATE_INSTRUCTIONS, text);
}

export async function captionFromNote(note) {
  return gemini(CAPTION_INSTRUCTIONS, note);
}

async function gemini(instructions, text) {
  const key = env("GEMINI_API_KEY");
  const model = env("GEMINI_MODEL", { fallback: "gemini-4-hydrogen" });
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: instructions }] },
        contents: [{ role: "user", parts: [{ text }] }],
      }),
    },
  );
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Gemini (${model}) xatosi: ${data.error?.message ?? res.status}`);
  }
  const parts = data.candidates?.[0]?.content?.parts ?? [];
  const out = parts.filter((p) => !p.thought && typeof p.text === "string").map((p) => p.text).join("").trim();
  if (!out) {
    const reason = data.candidates?.[0]?.finishReason ?? data.promptFeedback?.blockReason ?? "noma'lum";
    throw new Error(`Gemini bo'sh javob qaytardi (sabab: ${reason})`);
  }
  return out;
}

// Xabardagi rasm/video/GIF/faylni aniqlaydi. Yo'q bo'lsa null.
export function mediaOf(msg) {
  if (!msg) return null;
  if (msg.photo?.length) return { type: "photo", fileId: msg.photo.at(-1).file_id };
  if (msg.video) return { type: "video", fileId: msg.video.file_id };
  if (msg.animation) return { type: "animation", fileId: msg.animation.file_id };
  if (msg.document) return { type: "document", fileId: msg.document.file_id };
  return null;
}

const SEND_METHOD = { photo: "sendPhoto", video: "sendVideo", animation: "sendAnimation", document: "sendDocument" };

// Media'ni file_id orqali qayta yuboradi (yuklab olish shart emas, hajm cheklovi yo'q).
export function sendMedia(chatId, media, { caption, captionEntities, replyMarkup } = {}) {
  return tg(SEND_METHOD[media.type], {
    chat_id: chatId,
    [media.type]: media.fileId,
    ...(caption ? { caption } : {}),
    ...(captionEntities ? { caption_entities: captionEntities } : {}),
    ...(media.type === "video" ? { supports_streaming: true } : {}),
    ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
  });
}

export function clip(text, limit = TELEGRAM_LIMIT) {
  return text.length <= limit ? text : text.slice(0, limit - 1) + "…";
}
