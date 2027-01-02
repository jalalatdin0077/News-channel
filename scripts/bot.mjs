// Bot mantiqi: bitta Telegram update (tugma bosish, tahrir, rasm/video) ni qayta ishlaydi.
// Ham GitHub Actions (getUpdates) da, ham Cloudflare Worker (webhook) da ishlatiladi.
import { tg, clip, mediaOf, sendMedia, captionFromNote, DRAFT_KEYBOARD, TELEGRAM_LIMIT, CAPTION_LIMIT } from "./lib.mjs";

export const isLooseText = (m) => m.text && !m.text.startsWith("/") && !m.reply_to_message && !mediaOf(m);

export async function safe(promise) {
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
        "• Rasm yoki video yuborib, izohini caption'da yoki shu rasm/videoga Reply qilib yozsangiz, undan yangi post tayyorlanadi.\n" +
        "• Manbani ham yozing, masalan: manba https://...",
    });
  }
  return "ignored";
}
