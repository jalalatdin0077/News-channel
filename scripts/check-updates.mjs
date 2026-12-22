// Botga kelgan tugma bosishlari va tahrirlarni qayta ishlaydi.
//   node scripts/check-updates.mjs                  — bir marta tekshiradi
//   node scripts/check-updates.mjs --wait-minutes 20 — qaror (✅/❌) kelguncha yoki 20 daqiqa kutadi
//   node scripts/check-updates.mjs --setup          — chat ID va kanal ID ni ko'rsatadi (hech narsani o'zgartirmaydi)
import { pathToFileURL } from "node:url";
import { tg, env, DRAFT_KEYBOARD, TELEGRAM_LIMIT } from "./lib.mjs";

const ALLOWED = ["message", "callback_query"];

async function safe(promise) {
  try {
    return await promise;
  } catch (e) {
    console.warn(e.message);
    return undefined;
  }
}

// Bitta update'ni qayta ishlaydi. Qaytaradi: "published" | "cancelled" | "edited" | "ignored".
export async function processUpdate(update, { admin, channel, handled }) {
  const cq = update.callback_query;
  if (cq) {
    if (String(cq.from?.id) !== admin) return "ignored";
    const msg = cq.message;
    const key = `${msg.chat.id}:${msg.message_id}`;
    if (handled.has(key) || !msg.reply_markup) {
      await safe(tg("answerCallbackQuery", { callback_query_id: cq.id, text: "Bu qoralama allaqachon hal qilingan" }));
      return "ignored";
    }
    if (cq.data === "publish") {
      const sent = await tg("copyMessage", { chat_id: channel, from_chat_id: msg.chat.id, message_id: msg.message_id });
      handled.add(key);
      await safe(tg("editMessageReplyMarkup", { chat_id: msg.chat.id, message_id: msg.message_id, reply_markup: { inline_keyboard: [] } }));
      await safe(tg("answerCallbackQuery", { callback_query_id: cq.id, text: "Kanalga chiqarildi" }));
      await safe(tg("sendMessage", { chat_id: msg.chat.id, reply_parameters: { message_id: msg.message_id }, text: `✅ Kanalga chiqarildi (post #${sent.message_id}).` }));
      return "published";
    }
    if (cq.data === "cancel") {
      handled.add(key);
      await safe(tg("editMessageReplyMarkup", { chat_id: msg.chat.id, message_id: msg.message_id, reply_markup: { inline_keyboard: [] } }));
      await safe(tg("answerCallbackQuery", { callback_query_id: cq.id, text: "Bekor qilindi" }));
      await safe(tg("sendMessage", { chat_id: msg.chat.id, reply_parameters: { message_id: msg.message_id }, text: "❌ Bekor qilindi, kanalga chiqmaydi." }));
      return "cancelled";
    }
    await safe(tg("answerCallbackQuery", { callback_query_id: cq.id }));
    return "ignored";
  }

  const m = update.message;
  if (!m || String(m.from?.id) !== admin || m.chat?.type !== "private") return "ignored";

  const target = m.reply_to_message;
  if (target && target.from?.is_bot && m.text) {
    const key = `${target.chat.id}:${target.message_id}`;
    if (handled.has(key) || !target.reply_markup?.inline_keyboard?.length) {
      await tg("sendMessage", { chat_id: m.chat.id, reply_parameters: { message_id: m.message_id }, text: "Bu xabar tasdiqlash kutayotgan qoralama emas. Tugmali qoralamaga Reply qiling." });
      return "ignored";
    }
    if (m.text.length > TELEGRAM_LIMIT) {
      await tg("sendMessage", { chat_id: m.chat.id, text: `Matn juda uzun (${m.text.length} belgi, chegara ${TELEGRAM_LIMIT}).` });
      return "ignored";
    }
    await tg("editMessageText", {
      chat_id: target.chat.id,
      message_id: target.message_id,
      text: m.text,
      ...(m.entities ? { entities: m.entities } : {}),
      reply_markup: DRAFT_KEYBOARD,
    });
    await tg("sendMessage", { chat_id: m.chat.id, reply_parameters: { message_id: target.message_id }, text: "✏️ Qoralama yangilandi. Tekshirib, ✅ Chiqarish ni bosing." });
    return "edited";
  }

  if (m.text?.startsWith("/start")) {
    await tg("sendMessage", { chat_id: m.chat.id, text: "Bot ishlayapti ✅ Har kuni ertalab qoralama shu yerga keladi." });
  }
  return "ignored";
}

async function setup() {
  const updates = await tg("getUpdates", {
    timeout: 0,
    allowed_updates: ["message", "callback_query", "my_chat_member", "channel_post"],
  });
  const chats = new Map();
  for (const u of updates) {
    for (const obj of [u.message, u.channel_post, u.my_chat_member, u.callback_query?.message]) {
      if (obj?.chat) chats.set(obj.chat.id, obj.chat);
    }
  }
  if (!chats.size) {
    console.log("Hech qanday chat topilmadi. Botga shaxsiy /start yozing va kanalda biror post qiling, keyin qayta ishga tushiring.");
  }
  for (const c of chats.values()) {
    if (c.type === "private") console.log(`SHAXSIY CHAT → ADMIN_CHAT_ID = ${c.id}  (${[c.first_name, c.last_name].filter(Boolean).join(" ")})`);
    else console.log(`${c.type.toUpperCase()} → CHANNEL_ID = ${c.username ? "@" + c.username : c.id}  (${c.title ?? ""}, id ${c.id})`);
  }
  // Update'lar ataylab tasdiqlanmaydi: oddiy tekshiruv ularni keyin qayta ishlaydi.
}

async function run(waitMinutes) {
  const ctx = { admin: env("ADMIN_CHAT_ID"), channel: env("CHANNEL_ID"), handled: new Set() };
  const deadline = Date.now() + waitMinutes * 60_000;
  let offset;
  let decided = false;
  do {
    const remaining = Math.max(0, Math.floor((deadline - Date.now()) / 1000));
    const updates = await tg("getUpdates", { offset, timeout: Math.min(50, remaining), allowed_updates: ALLOWED });
    for (const u of updates) {
      offset = u.update_id + 1;
      try {
        const result = await processUpdate(u, ctx);
        if (result !== "ignored") console.log(`update ${u.update_id}: ${result}`);
        if (result === "published" || result === "cancelled") {
          decided = true;
          // Darhol tasdiqlaymiz: keyingi ishga tushishda post ikki marta chiqmasin.
          await safe(tg("getUpdates", { offset, timeout: 0, limit: 1, allowed_updates: ALLOWED }));
        }
      } catch (e) {
        console.error(`update ${u.update_id}: ${e.message}`);
        await safe(tg("sendMessage", { chat_id: ctx.admin, text: `⚠️ Xatolik: ${e.message}` }));
      }
    }
  } while (!decided && Date.now() < deadline);
  // Oxirgi offset'ni tasdiqlaymiz, shunda bir update ikki marta ishlanmaydi.
  if (offset !== undefined) await tg("getUpdates", { offset, timeout: 0, limit: 1, allowed_updates: ALLOWED });
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--setup")) return setup();
  const i = args.indexOf("--wait-minutes");
  const wait = i >= 0 ? Number(args[i + 1]) || 0 : 0;
  await run(wait);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
