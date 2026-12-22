// Botga kelgan tugma bosishlari va tahrirlarni qayta ishlaydi.
//   node scripts/check-updates.mjs                  — bir marta tekshiradi
//   node scripts/check-updates.mjs --wait-minutes 20 — qaror (✅/❌) kelguncha yoki 20 daqiqa kutadi
//   node scripts/check-updates.mjs --setup          — chat ID va kanal ID ni ko'rsatadi (hech narsani o'zgartirmaydi)
import { pathToFileURL } from "node:url";
import { tg, env, clip, mediaOf, sendMedia, captionFromNote, DRAFT_KEYBOARD, TELEGRAM_LIMIT, CAPTION_LIMIT } from "./lib.mjs";

const ALLOWED = ["message", "callback_query"];
// Vaqtinchalik xatoda xabar shu muddat ichida har tekshiruvda qayta uriniladi.
const RETRY_WINDOW_MS = 30 * 60_000;

async function safe(promise) {
  try {
    return await promise;
  } catch (e) {
    console.warn(e.message);
    return undefined;
  }
}

// Bitta update'ni qayta ishlaydi. Qaytaradi: "published" | "cancelled" | "edited" | "ignored".
export async function processUpdate(update, { admin, channel, handled, albums = new Set() }) {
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

  const reply = (text, toId = m.message_id) =>
    tg("sendMessage", { chat_id: m.chat.id, reply_parameters: { message_id: toId }, text });
  const target = m.reply_to_message;
  const media = mediaOf(m);

  const draftFromMedia = async (fileMedia, note) => {
    const caption = clip(await captionFromNote(note), CAPTION_LIMIT);
    const draft = await sendMedia(m.chat.id, fileMedia, { caption, replyMarkup: DRAFT_KEYBOARD });
    await reply("📝 Qoralama tayyor. Izohni tahrirlash uchun unga Reply qilib yangi matn yuboring.", draft.message_id);
    return "drafted";
  };

  // 0) O'zingiz yuborgan rasm/videoga Reply qilib yozilgan matn: shu media uchun izoh.
  if (target && !target.from?.is_bot && mediaOf(target) && m.text && !m.text.startsWith("/")) {
    return draftFromMedia(mediaOf(target), m.text.trim());
  }

  // 1) Qoralamaga Reply: matnni tahrirlash yoki rasm/video biriktirish.
  if (target && target.from?.is_bot) {
    const key = `${target.chat.id}:${target.message_id}`;
    if (handled.has(key) || !target.reply_markup?.inline_keyboard?.length) {
      await reply("Bu xabar tasdiqlash kutayotgan qoralama emas. Tugmali qoralamaga Reply qiling.");
      return "ignored";
    }
    const targetMedia = mediaOf(target);

    if (media) {
      // Izoh: siz yozgan caption, bo'lmasa qoralamaning hozirgi matni.
      const own = m.caption?.trim();
      const text = own ? m.caption : (target.text ?? target.caption ?? "");
      const entities = own ? m.caption_entities : (target.entities ?? target.caption_entities);
      if (text.length > CAPTION_LIMIT) {
        await reply(
          `Matn ${text.length} belgi, rasm/video izohi esa ko'pi bilan ${CAPTION_LIMIT} belgi bo'ladi.\n` +
            `Avval qoralamaga Reply qilib qisqaroq matn yuboring, keyin rasm/videoni qayta biriktiring.`,
        );
        return "ignored";
      }
      const draft = await sendMedia(m.chat.id, media, { caption: text, captionEntities: entities, replyMarkup: DRAFT_KEYBOARD });
      handled.add(key);
      await safe(tg("editMessageReplyMarkup", { chat_id: target.chat.id, message_id: target.message_id, reply_markup: { inline_keyboard: [] } }));
      await reply("🖼 Media qo'shildi. Yangi qoralama shu, eskisi bekor bo'ldi. Tekshirib, ✅ Chiqarish ni bosing.", draft.message_id);
      return "edited";
    }

    if (m.text) {
      const limit = targetMedia ? CAPTION_LIMIT : TELEGRAM_LIMIT;
      if (m.text.length > limit) {
        await reply(`Matn juda uzun (${m.text.length} belgi, chegara ${limit}).`);
        return "ignored";
      }
      if (targetMedia) {
        await tg("editMessageCaption", {
          chat_id: target.chat.id,
          message_id: target.message_id,
          caption: m.text,
          ...(m.entities ? { caption_entities: m.entities } : {}),
          reply_markup: DRAFT_KEYBOARD,
        });
      } else {
        await tg("editMessageText", {
          chat_id: target.chat.id,
          message_id: target.message_id,
          text: m.text,
          ...(m.entities ? { entities: m.entities } : {}),
          reply_markup: DRAFT_KEYBOARD,
        });
      }
      await reply("✏️ Qoralama yangilandi. Tekshirib, ✅ Chiqarish ni bosing.", target.message_id);
      return "edited";
    }
    return "ignored";
  }

  // 2) Alohida yuborilgan rasm/video: izohdan qoraqalpoqcha post tayyorlanadi.
  if (media) {
    if (m.media_group_id) {
      if (!albums.has(m.media_group_id)) {
        albums.add(m.media_group_id);
        await reply("Albom (bir nechta fayl birga) hozircha qo'llanmaydi. Har bir rasm yoki videoni alohida yuboring.");
      }
      return "ignored";
    }
    const note = m.caption?.trim();
    if (!note) {
      await reply("Bu nima haqida? Shu xabarga Reply qilib, 1–2 gap izoh yozing. Manbasi bo'lsa, uni ham qo'shing.");
      return "ignored";
    }
    return draftFromMedia(media, note);
  }

  if (m.text && isLooseText(m)) {
    await reply(
      "Bu matnni nima qilishni bilmadim 🤔\n" +
        "• Qoralamani tahrirlash uchun: qoralamaga Reply qiling.\n" +
        "• Rasm yoki video uchun izoh bo'lsa: o'sha rasm yoki videoga Reply qiling.",
    );
    return "ignored";
  }

  if (m.text?.startsWith("/start")) {
    await tg("sendMessage", {
      chat_id: m.chat.id,
      text:
        "Bot ishlayapti ✅\n\n" +
        "• Har kuni ertalab shu yerga qoralama keladi.\n" +
        "• Qoralamaga Reply qilib matn yuborsangiz, matn tahrirlanadi.\n" +
        "• Qoralamaga Reply qilib rasm yoki video yuborsangiz, u postga qo'shiladi.\n" +
        "• Rasm yoki video yuborib, izohini caption'da yoki keyingi xabarda (3 daqiqa ichida) yozsangiz, undan yangi post tayyorlanadi.\n" +
        "• Manbani ham yozing, masalan: manba https://...",
    });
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

// Izohsiz rasm/videodan keyin shu muddat ichida alohida yuborilgan matnlar uning izohi hisoblanadi.
const NOTE_WINDOW_S = 180;
// Izohsiz media kelgandan keyin matn kelishini shuncha kutamiz.
const NOTE_WAIT_S = 90;

const isAdminPm = (m, admin) => m && String(m.from?.id) === admin && m.chat?.type === "private";
const isLooseText = (m) => m.text && !m.text.startsWith("/") && !m.reply_to_message && !mediaOf(m);

// Update'larni ishlash uchun guruhlaydi: izohsiz media + undan keyingi oddiy matnlar = bitta element.
// Qaytaradi: items — [{ update, lastId }], waitFrom — matn kutilayotgan media update_id (yoki null).
export function groupUpdates(updates, admin, nowSec = Date.now() / 1000) {
  const items = [];
  for (let i = 0; i < updates.length; i++) {
    const u = updates[i];
    const m = u.message;
    const captionless = isAdminPm(m, admin) && mediaOf(m) && !m.caption?.trim() && !m.reply_to_message && !m.media_group_id;
    if (!captionless) {
      items.push({ update: u, lastId: u.update_id });
      continue;
    }
    const notes = [];
    let j = i + 1;
    while (j < updates.length) {
      const n = updates[j].message;
      if (!isAdminPm(n, admin) || !isLooseText(n) || n.date - m.date > NOTE_WINDOW_S) break;
      notes.push(n.text.trim());
      j++;
    }
    if (!notes.length && nowSec - m.date < NOTE_WAIT_S) return { items, waitFrom: u.update_id };
    const merged = notes.length ? { ...u, message: { ...m, caption: notes.join("\n") } } : u;
    items.push({ update: merged, lastId: updates[j - 1].update_id });
    i = j - 1;
  }
  return { items, waitFrom: null };
}

async function run(waitMinutes) {
  const ctx = { admin: env("ADMIN_CHAT_ID"), channel: env("CHANNEL_ID"), handled: new Set(), albums: new Set() };
  const deadline = Date.now() + waitMinutes * 60_000;
  let offset;
  let decided = false;
  let postponed = false;
  do {
    const remaining = Math.max(0, Math.floor((deadline - Date.now()) / 1000));
    const updates = await tg("getUpdates", { offset, timeout: Math.min(50, remaining), allowed_updates: ALLOWED });
    const { items, waitFrom } = groupUpdates(updates, ctx.admin);
    for (const { update: u, lastId } of items) {
      try {
        const result = await processUpdate(u, ctx);
        offset = lastId + 1;
        if (result !== "ignored") console.log(`update ${u.update_id}: ${result}`);
        if (result === "published" || result === "cancelled") {
          decided = true;
          // Darhol tasdiqlaymiz: keyingi ishga tushishda post ikki marta chiqmasin.
          await safe(tg("getUpdates", { offset, timeout: 0, limit: 1, allowed_updates: ALLOWED }));
        }
      } catch (e) {
        console.error(`update ${u.update_id}: ${e.message}`);
        const sentAt = u.message?.date ? u.message.date * 1000 : Date.now();
        if (e.transient && Date.now() - sentAt < RETRY_WINDOW_MS) {
          // Vaqtinchalik xato (masalan Gemini band): update tasdiqlanmaydi, keyingi tekshiruvda qayta ishlanadi.
          console.log(`update ${u.update_id}: keyingi tekshiruvda qayta uriniladi`);
          offset = u.update_id;
          postponed = true;
          break;
        }
        offset = lastId + 1;
        await safe(tg("sendMessage", {
          chat_id: ctx.admin,
          text: `⚠️ Xatolik: ${e.message}${e.transient ? "\n\nXizmat 30 daqiqadan beri javob bermayapti. Iltimos, keyinroq qayta yuboring." : ""}`,
        }));
      }
    }
    if (!postponed && waitFrom !== null) {
      // Izohsiz media: matn kelishini biroz kutamiz (u tasdiqlanmaydi, keyingi aylanishda qayta olinadi).
      offset = waitFrom;
      if (Date.now() + 15_000 < deadline) await new Promise((r) => setTimeout(r, 15_000));
      else break;
    }
  } while (!decided && !postponed && Date.now() < deadline);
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
