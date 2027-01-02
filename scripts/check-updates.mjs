// Botga kelgan tugma bosishlari va tahrirlarni qayta ishlaydi.
//   node scripts/check-updates.mjs                  — bir marta tekshiradi
//   node scripts/check-updates.mjs --wait-minutes 20 — qaror (✅/❌) kelguncha yoki 20 daqiqa kutadi
//   node scripts/check-updates.mjs --setup          — chat ID va kanal ID ni ko'rsatadi (hech narsani o'zgartirmaydi)
import { pathToFileURL } from "node:url";
import { tg, env, mediaOf } from "./lib.mjs";
import { processUpdate, safe, isLooseText } from "./bot.mjs";

export { processUpdate };

const ALLOWED = ["message", "callback_query"];
// Vaqtinchalik xatoda xabar shu muddat ichida har tekshiruvda qayta uriniladi.
const RETRY_WINDOW_MS = 30 * 60_000;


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
