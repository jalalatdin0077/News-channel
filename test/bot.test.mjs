// Tarmoqqa chiqmasdan ishlaydigan testlar: fetch soxta javoblar bilan almashtiriladi.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

process.env.TELEGRAM_BOT_TOKEN = "TEST_TOKEN";
process.env.GEMINI_API_KEY = "TEST_KEY";
process.env.ADMIN_CHAT_ID = "111";
process.env.RETRY_DELAY_SCALE = "0";

const { processUpdate, groupUpdates } = await import("../scripts/check-updates.mjs");
const { sendDraft, readPost } = await import("../scripts/send-draft.mjs");
const { DRAFT_KEYBOARD } = await import("../scripts/lib.mjs");

let calls;
let geminiReply;
beforeEach(() => {
  calls = [];
  geminiReply = { candidates: [{ content: { parts: [{ text: "Qaraqalpaqsha tekst 🚀" }] } }] };
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    if (url.includes("generativelanguage")) {
      calls.push({ method: "gemini", body, headers: init.headers, url });
      return { ok: true, status: 200, json: async () => geminiReply };
    }
    const method = url.split("/").pop();
    calls.push({ method, body, url });
    const result = method === "copyMessage" || method.startsWith("send") ? { message_id: 999 } : true;
    return { ok: true, status: 200, json: async () => ({ ok: true, result }) };
  };
});

const ctx = () => ({ admin: "111", channel: "@kanal", handled: new Set(), albums: new Set() });
const draftMsg = { message_id: 50, chat: { id: 111, type: "private" }, from: { id: 7, is_bot: true }, reply_markup: DRAFT_KEYBOARD };

test("✅ bosilganda qoralama kanalga nusxalanadi", async () => {
  const c = ctx();
  const r = await processUpdate({ update_id: 1, callback_query: { id: "q1", from: { id: 111 }, data: "publish", message: draftMsg } }, c);
  assert.equal(r, "published");
  const copy = calls.find((x) => x.method === "copyMessage");
  assert.deepEqual(copy.body, { chat_id: "@kanal", from_chat_id: 111, message_id: 50 });
  assert.ok(calls.some((x) => x.method === "editMessageReplyMarkup"));
});

test("ikkinchi marta ✅ bosilsa post qayta chiqmaydi", async () => {
  const c = ctx();
  const u = { update_id: 1, callback_query: { id: "q1", from: { id: 111 }, data: "publish", message: draftMsg } };
  await processUpdate(u, c);
  calls = [];
  const r = await processUpdate({ ...u, update_id: 2 }, c);
  assert.equal(r, "ignored");
  assert.ok(!calls.some((x) => x.method === "copyMessage"));
});

test("❌ bosilganda kanalga hech narsa chiqmaydi", async () => {
  const r = await processUpdate({ update_id: 1, callback_query: { id: "q", from: { id: 111 }, data: "cancel", message: draftMsg } }, ctx());
  assert.equal(r, "cancelled");
  assert.ok(!calls.some((x) => x.method === "copyMessage"));
});

test("begona odam tugmani bossa e'tiborsiz qoldiriladi", async () => {
  const r = await processUpdate({ update_id: 1, callback_query: { id: "q", from: { id: 222 }, data: "publish", message: draftMsg } }, ctx());
  assert.equal(r, "ignored");
  assert.equal(calls.length, 0);
});

test("qoralamaga Reply qilingan matn qoralamani yangilaydi", async () => {
  const r = await processUpdate({
    update_id: 1,
    message: { message_id: 60, chat: { id: 111, type: "private" }, from: { id: 111 }, text: "Jańa tekst", entities: [{ type: "bold", offset: 0, length: 4 }], reply_to_message: draftMsg },
  }, ctx());
  assert.equal(r, "edited");
  const edit = calls.find((x) => x.method === "editMessageText");
  assert.equal(edit.body.message_id, 50);
  assert.equal(edit.body.text, "Jańa tekst");
  assert.deepEqual(edit.body.reply_markup, DRAFT_KEYBOARD);
  assert.equal(edit.body.entities.length, 1);
});

test("tugmasiz xabarga Reply qilinsa tahrirlanmaydi", async () => {
  const r = await processUpdate({
    update_id: 1,
    message: { message_id: 60, chat: { id: 111, type: "private" }, from: { id: 111 }, text: "x", reply_to_message: { ...draftMsg, reply_markup: undefined } },
  }, ctx());
  assert.equal(r, "ignored");
  assert.ok(!calls.some((x) => x.method === "editMessageText"));
});

test("sendDraft: tarjima qiladi va 2 ta xabar yuboradi, ikkinchisi tugmali", async () => {
  const id = await sendDraft("posts/2026-12-23.md", "---\ntitle: x\n---\nO'zbekcha post 🚀\n");
  assert.equal(id, 999);
  const g = calls.find((x) => x.method === "gemini");
  assert.equal(g.headers["x-goog-api-key"], "TEST_KEY");
  assert.equal(g.body.contents[0].parts[0].text, "O'zbekcha post 🚀");
  const sends = calls.filter((x) => x.method === "sendMessage");
  assert.equal(sends.length, 2);
  assert.match(sends[0].body.text, /O'zbekcha post/);
  assert.equal(sends[1].body.text, "Qaraqalpaqsha tekst 🚀");
  assert.deepEqual(sends[1].body.reply_markup, DRAFT_KEYBOARD);
});

test("sendDraft: tarjima xatosida adminga ogohlantirish boradi", async () => {
  geminiReply = { candidates: [{ finishReason: "SAFETY", content: { parts: [] } }] };
  await assert.rejects(sendDraft("posts/a.md", "matn"), /bo'sh javob/);
  const sends = calls.filter((x) => x.method === "sendMessage");
  assert.equal(sends.length, 1);
  assert.match(sends[0].body.text, /tarjima bo'lmadi/);
});

test("readPost YAML sarlavhani olib tashlaydi", () => {
  assert.equal(readPost("---\na: 1\n---\nSalom\n"), "Salom");
  assert.equal(readPost("Salom"), "Salom");
});

test("xato xabarida token ko'rinmaydi", async () => {
  globalThis.fetch = async () => ({ ok: false, status: 401, json: async () => ({ ok: false, description: "Unauthorized" }) });
  const { tg } = await import("../scripts/lib.mjs");
  await assert.rejects(tg("getMe"), (e) => !e.message.includes("TEST_TOKEN") && /Unauthorized/.test(e.message));
});

// ---- Rasm / video ----
const videoMsg = (extra = {}) => ({ message_id: 70, chat: { id: 111, type: "private" }, from: { id: 111 }, video: { file_id: "VID1" }, ...extra });

test("matnli qoralamaga Reply qilib video yuborilsa, video + matn bilan yangi qoralama yaratiladi", async () => {
  const c = ctx();
  const r = await processUpdate({ update_id: 1, message: videoMsg({ reply_to_message: { ...draftMsg, text: "Post matni" } }) }, c);
  assert.equal(r, "edited");
  const send = calls.find((x) => x.method === "sendVideo");
  assert.equal(send.body.video, "VID1");
  assert.equal(send.body.caption, "Post matni");
  assert.deepEqual(send.body.reply_markup, DRAFT_KEYBOARD);
  assert.ok(c.handled.has("111:50"), "eski qoralama bekor bo'lishi kerak");
  // eski qoralama tugmasi endi post chiqarmaydi
  calls = [];
  await processUpdate({ update_id: 2, callback_query: { id: "q", from: { id: 111 }, data: "publish", message: draftMsg } }, c);
  assert.ok(!calls.some((x) => x.method === "copyMessage"));
});

test("Reply qilingan rasmning o'z izohi bo'lsa, o'sha izoh ishlatiladi", async () => {
  const msg = { ...videoMsg({ reply_to_message: { ...draftMsg, text: "Eski" }, caption: "Yangi izoh" }), video: undefined, photo: [{ file_id: "small" }, { file_id: "big" }] };
  await processUpdate({ update_id: 1, message: msg }, ctx());
  const send = calls.find((x) => x.method === "sendPhoto");
  assert.equal(send.body.photo, "big");
  assert.equal(send.body.caption, "Yangi izoh");
});

test("matn 1024 belgidan uzun bo'lsa media biriktirilmaydi", async () => {
  const r = await processUpdate({ update_id: 1, message: videoMsg({ reply_to_message: { ...draftMsg, text: "x".repeat(1100) } }) }, ctx());
  assert.equal(r, "ignored");
  assert.ok(!calls.some((x) => x.method === "sendVideo"));
  assert.match(calls.at(-1).body.text, /1024/);
});

test("media qoralamaga Reply qilingan matn izohni tahrirlaydi", async () => {
  const mediaDraft = { ...draftMsg, video: { file_id: "VID1" }, caption: "Eski izoh" };
  const r = await processUpdate({ update_id: 1, message: { message_id: 61, chat: { id: 111, type: "private" }, from: { id: 111 }, text: "Jańa izoh", reply_to_message: mediaDraft } }, ctx());
  assert.equal(r, "edited");
  const edit = calls.find((x) => x.method === "editMessageCaption");
  assert.equal(edit.body.caption, "Jańa izoh");
  assert.ok(!calls.some((x) => x.method === "editMessageText"));
});

test("izohli alohida video: Gemini izoh yozadi va video qoralama yuboriladi", async () => {
  const r = await processUpdate({ update_id: 1, message: videoMsg({ caption: "Claude Code bilan bot yasadim" }) }, ctx());
  assert.equal(r, "drafted");
  const g = calls.find((x) => x.method === "gemini");
  assert.equal(g.body.contents[0].parts[0].text, "Claude Code bilan bot yasadim");
  const send = calls.find((x) => x.method === "sendVideo");
  assert.equal(send.body.caption, "Qaraqalpaqsha tekst 🚀");
  assert.deepEqual(send.body.reply_markup, DRAFT_KEYBOARD);
});

test("izohsiz alohida video: izoh so'raladi, Gemini chaqirilmaydi", async () => {
  const r = await processUpdate({ update_id: 1, message: videoMsg() }, ctx());
  assert.equal(r, "ignored");
  assert.ok(!calls.some((x) => x.method === "gemini"));
  assert.match(calls.at(-1).body.text, /izoh/);
});

test("albom faqat bir marta ogohlantiriladi", async () => {
  const c = ctx();
  await processUpdate({ update_id: 1, message: videoMsg({ caption: "a", media_group_id: "G" }) }, c);
  await processUpdate({ update_id: 2, message: videoMsg({ media_group_id: "G" }) }, { ...c, albums: c.albums });
  assert.equal(calls.filter((x) => x.method === "sendMessage").length, 1);
});

// ---- Vaqtinchalik xatolar ----
test("Gemini band bo'lsa qayta urinadi va muvaffaqiyatli tugaydi", async () => {
  let n = 0;
  globalThis.fetch = async (url) => {
    if (url.includes("generativelanguage")) {
      n++;
      if (n < 3) return { ok: false, status: 503, json: async () => ({ error: { message: "high demand" } }) };
      return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: "OK" }] } }] }) };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 1 } }) };
  };
  const { translateToKarakalpak } = await import("../scripts/lib.mjs");
  assert.equal(await translateToKarakalpak("salom"), "OK");
  assert.equal(n, 3);
});

test("Gemini doim band bo'lsa vaqtinchalik xato beradi", async () => {
  globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({ error: { message: "high demand" } }) });
  const { captionFromNote } = await import("../scripts/lib.mjs");
  await assert.rejects(captionFromNote("x"), (e) => e.transient === true && /high demand/.test(e.message));
});

test("Gemini 400 xatosi vaqtinchalik hisoblanmaydi va qayta urinilmaydi", async () => {
  let n = 0;
  globalThis.fetch = async () => { n++; return { ok: false, status: 400, json: async () => ({ error: { message: "bad model" } }) }; };
  const { captionFromNote } = await import("../scripts/lib.mjs");
  await assert.rejects(captionFromNote("x"), (e) => !e.transient);
  assert.equal(n, 1);
});

test("Telegram tarmoq xatosida qayta urinadi", async () => {
  let n = 0;
  globalThis.fetch = async () => {
    n++;
    if (n === 1) throw new TypeError("fetch failed");
    return { ok: true, status: 200, json: async () => ({ ok: true, result: true }) };
  };
  const { tg } = await import("../scripts/lib.mjs");
  assert.equal(await tg("getMe"), true);
  assert.equal(n, 2);
});

// ---- Media va alohida izoh ----
const pm = (id, date, extra) => ({ update_id: id, message: { message_id: id, date, chat: { id: 111, type: "private" }, from: { id: 111 }, ...extra } });

test("izohsiz GIF + keyingi 2 ta matn bitta izohga birlashadi", () => {
  const ups = [
    pm(1, 1000, { animation: { file_id: "GIF" } }),
    pm(2, 1005, { text: "Bu video claude 2x usage haqida" }),
    pm(3, 1006, { text: "manba https://support.claude.com/x" }),
  ];
  const { items, waitFrom } = groupUpdates(ups, "111", 2000);
  assert.equal(waitFrom, null);
  assert.equal(items.length, 1);
  assert.equal(items[0].lastId, 3);
  assert.equal(items[0].update.message.caption, "Bu video claude 2x usage haqida\nmanba https://support.claude.com/x");
});

test("izohsiz yangi media: matn kutiladi", () => {
  const { items, waitFrom } = groupUpdates([pm(1, 1000, { video: { file_id: "V" } })], "111", 1030);
  assert.equal(items.length, 0);
  assert.equal(waitFrom, 1);
});

test("izohsiz eski media va matn yo'q: o'zi ishlanadi (izoh so'raladi)", () => {
  const { items, waitFrom } = groupUpdates([pm(1, 1000, { video: { file_id: "V" } })], "111", 1200);
  assert.equal(waitFrom, null);
  assert.equal(items.length, 1);
  assert.equal(items[0].update.message.caption, undefined);
});

test("3 daqiqadan keyin kelgan matn izohga qo'shilmaydi", () => {
  const ups = [pm(1, 1000, { video: { file_id: "V" } }), pm(2, 1300, { text: "kech" })];
  const { items } = groupUpdates(ups, "111", 2000);
  assert.equal(items.length, 2);
});

test("o'z videosiga Reply qilib yozilgan matn shu video uchun qoralama yaratadi", async () => {
  const own = { message_id: 5, chat: { id: 111, type: "private" }, from: { id: 111, is_bot: false }, video: { file_id: "V5" } };
  const r = await processUpdate(pm(6, 1000, { text: "Claude bilan o'yin", reply_to_message: own }), ctx());
  assert.equal(r, "drafted");
  const send = calls.find((x) => x.method === "sendVideo");
  assert.equal(send.body.video, "V5");
  assert.equal(calls.find((x) => x.method === "gemini").body.contents[0].parts[0].text, "Claude bilan o'yin");
});

test("hech narsaga bog'lanmagan matn uchun maslahat beriladi", async () => {
  const r = await processUpdate(pm(7, 1000, { text: "salom" }), ctx());
  assert.equal(r, "ignored");
  assert.match(calls.at(-1).body.text, /Reply/);
});
