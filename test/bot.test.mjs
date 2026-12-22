// Tarmoqqa chiqmasdan ishlaydigan testlar: fetch soxta javoblar bilan almashtiriladi.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

process.env.TELEGRAM_BOT_TOKEN = "TEST_TOKEN";
process.env.GEMINI_API_KEY = "TEST_KEY";
process.env.ADMIN_CHAT_ID = "111";

const { processUpdate } = await import("../scripts/check-updates.mjs");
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
    const result = method === "copyMessage" || method === "sendMessage" ? { message_id: 999 } : true;
    return { ok: true, status: 200, json: async () => ({ ok: true, result }) };
  };
});

const ctx = () => ({ admin: "111", channel: "@kanal", handled: new Set() });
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
