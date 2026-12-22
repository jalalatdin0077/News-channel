// Yangi post faylini o'qiydi, qoraqalpoqchaga tarjima qiladi va adminga tasdiqlash uchun yuboradi.
// Ishlatish: node scripts/send-draft.mjs posts/2026-12-23.md [boshqa fayllar...]
import { readFile } from "node:fs/promises";
import { basename } from "node:path";
import { pathToFileURL } from "node:url";
import { tg, env, translateToKarakalpak, clip, DRAFT_KEYBOARD, TELEGRAM_LIMIT } from "./lib.mjs";

export function readPost(raw) {
  // Ixtiyoriy YAML sarlavhani (--- ... ---) olib tashlaymiz.
  return raw.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n/, "").trim();
}

export async function sendDraft(file, raw) {
  const admin = env("ADMIN_CHAT_ID");
  const uz = readPost(raw);
  if (!uz) throw new Error(`${file} bo'sh`);
  const name = basename(file, ".md");

  let kaa;
  try {
    kaa = await translateToKarakalpak(uz);
  } catch (e) {
    await tg("sendMessage", {
      chat_id: admin,
      text: clip(
        `⚠️ ${name}: tarjima bo'lmadi.\n${e.message}\n\n` +
          `Qayta urinish: GitHub → Actions → "Qoralamani yuborish" → Run workflow → ${file}\n\n` +
          `O'zbekcha asl matn:\n\n${uz}`,
      ),
      link_preview_options: { is_disabled: true },
    });
    throw e;
  }

  await tg("sendMessage", {
    chat_id: admin,
    text: clip(
      `📝 ${name} — o'zbekcha asl matn (tekshirish uchun):\n\n${uz}\n\n` +
        `✏️ Tahrirlash: pastdagi qoralamaga "Reply" qilib, to'g'rilangan matnni yuboring.`,
    ),
    link_preview_options: { is_disabled: true },
  });

  if (kaa.length > TELEGRAM_LIMIT) {
    throw new Error(`Tarjima juda uzun (${kaa.length} belgi), Telegram chegarasi ${TELEGRAM_LIMIT}`);
  }
  const draft = await tg("sendMessage", { chat_id: admin, text: kaa, reply_markup: DRAFT_KEYBOARD });
  return draft.message_id;
}

async function main() {
  const files = process.argv.slice(2).filter(Boolean);
  if (!files.length) {
    console.log("Yangi post fayli yo'q, hech narsa yuborilmadi.");
    return;
  }
  let failed = 0;
  for (const file of files) {
    try {
      const id = await sendDraft(file, await readFile(file, "utf8"));
      console.log(`${file}: qoralama yuborildi (message_id=${id})`);
    } catch (e) {
      failed++;
      console.error(`${file}: ${e.message}`);
    }
  }
  if (failed) process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
