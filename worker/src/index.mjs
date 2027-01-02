// Cloudflare Worker: Telegram webhook. Tugma bosish, tahrir va rasm/video darhol qayta ishlanadi.
//   POST /telegram        — Telegram update'lari (X-Telegram-Bot-Api-Secret-Token tekshiriladi)
//   GET  /setup?key=...   — Telegram'ni shu Worker'ga ulaydi (setWebhook)
//   GET  /status?key=...  — webhook holati (getWebhookInfo)
import { processUpdate, safe } from "../../scripts/bot.mjs";
import { tg } from "../../scripts/lib.mjs";

const KEYS = ["TELEGRAM_BOT_TOKEN", "GEMINI_API_KEY", "GEMINI_MODEL", "GEMINI_THINKING", "GEMINI_TIMEOUT_MS", "ADMIN_CHAT_ID", "CHANNEL_ID"];

// lib.mjs sozlamalarni process.env dan o'qiydi: Worker bindinglarini o'sha yerga qo'yamiz.
function loadEnv(env) {
  globalThis.process ??= { env: {} };
  process.env ??= {};
  for (const k of KEYS) if (env[k] != null) process.env[k] = String(env[k]);
  // Qayta urinishlar 30 soniyalik fon chegarasiga sig'ishi uchun kutishlarni qisqartiramiz.
  process.env.RETRY_DELAY_SCALE ??= "0.3";
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data, null, 2), { status, headers: { "content-type": "application/json" } });

// Ish so'rov ichida bajariladi (fon vazifalari 30 soniyada to'xtatiladi). Telegram ~60 soniya kutadi,
// shuning uchun Worker tezkor Gemini modelidan foydalanadi (wrangler.toml).
export async function handleUpdate(update, env) {
  const ctx = { admin: String(env.ADMIN_CHAT_ID).trim(), channel: String(env.CHANNEL_ID).trim(), handled: new Set(), albums: new Set() };
  try {
    const result = await processUpdate(update, ctx);
    const from = update.message?.from?.id ?? update.callback_query?.from?.id;
    const kind = update.callback_query ? `callback:${update.callback_query.data}` : update.message?.text?.slice(0, 20) ?? (update.message ? "media" : "other");
    console.log(`update ${update.update_id}: ${kind} from_admin=${String(from) === ctx.admin} → ${result}`);
    return result;
  } catch (e) {
    console.error(`update ${update.update_id}: ${e.message}`);
    const hint = e.transient ? "\n\nXizmat hozir band. Bir necha daqiqadan keyin qayta yuboring yoki tugmani qayta bosing." : "";
    await safe(tg("sendMessage", { chat_id: ctx.admin, text: `⚠️ Xatolik: ${e.message}${hint}` }));
    return "error";
  }
}

export default {
  async fetch(request, env) {
    loadEnv(env);
    const url = new URL(request.url);
    const keyOk = env.WEBHOOK_SECRET && url.searchParams.get("key") === env.WEBHOOK_SECRET;

    if (url.pathname === "/telegram" && request.method === "POST") {
      if (!env.WEBHOOK_SECRET || request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.WEBHOOK_SECRET) {
        return new Response("forbidden", { status: 403 });
      }
      await handleUpdate(await request.json(), env);
      return new Response("ok");
    }
    if (url.pathname === "/setup") {
      if (!keyOk) return new Response("forbidden", { status: 403 });
      const ok = await tg("setWebhook", {
        url: `${url.origin}/telegram`,
        secret_token: env.WEBHOOK_SECRET,
        allowed_updates: ["message", "callback_query"],
        max_connections: 5,
      });
      return json({ setWebhook: ok, info: await tg("getWebhookInfo") });
    }
    if (url.pathname === "/status") {
      if (!keyOk) return new Response("forbidden", { status: 403 });
      return json(await tg("getWebhookInfo"));
    }
    return new Response("Jalal news bot ishlayapti");
  },
};
