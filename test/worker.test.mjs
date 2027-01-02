// Cloudflare Worker testlari: tarmoqqa chiqmaydi, fetch soxta javoblar bilan almashtiriladi.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

process.env.RETRY_DELAY_SCALE = "0";
const worker = (await import("../worker/src/index.mjs")).default;
const { DRAFT_KEYBOARD } = await import("../scripts/lib.mjs");

const ENV = { TELEGRAM_BOT_TOKEN: "TOK", GEMINI_API_KEY: "KEY", ADMIN_CHAT_ID: "111", CHANNEL_ID: "@kanal", WEBHOOK_SECRET: "s3cret" };
let calls;
let pending;
const execCtx = { waitUntil: (p) => pending.push(p) };

beforeEach(() => {
  calls = [];
  pending = [];
  globalThis.fetch = async (url, init) => {
    const method = String(url).split("/").pop();
    calls.push({ method, body: init?.body ? JSON.parse(init.body) : undefined, url: String(url) });
    const result = method === "copyMessage" || method.startsWith("send") ? { message_id: 9 } : method === "getWebhookInfo" ? { url: "x" } : true;
    return { ok: true, status: 200, json: async () => ({ ok: true, result }) };
  };
});

const post = (body, secret = "s3cret") =>
  new Request("https://bot.example.workers.dev/telegram", {
    method: "POST",
    headers: { "content-type": "application/json", "X-Telegram-Bot-Api-Secret-Token": secret },
    body: JSON.stringify(body),
  });

const publishUpdate = {
  update_id: 1,
  callback_query: {
    id: "q",
    from: { id: 111 },
    data: "publish",
    message: { message_id: 50, chat: { id: 111, type: "private" }, reply_markup: DRAFT_KEYBOARD },
  },
};

test("maxfiy kalitsiz so'rov rad etiladi", async () => {
  const res = await worker.fetch(post(publishUpdate, "xato"), ENV, execCtx);
  assert.equal(res.status, 403);
  assert.equal(pending.length, 0);
  assert.equal(calls.length, 0);
});

test("✅ bosilsa darhol 'ok' qaytadi va post kanalga chiqadi", async () => {
  const res = await worker.fetch(post(publishUpdate), ENV, execCtx);
  assert.equal(res.status, 200);
  await Promise.all(pending);
  const copy = calls.find((c) => c.method === "copyMessage");
  assert.deepEqual(copy.body, { chat_id: "@kanal", from_chat_id: 111, message_id: 50 });
  assert.ok(copy.url.includes("/botTOK/"));
});

test("/setup kalit bilan webhook'ni maxfiy token bilan o'rnatadi", async () => {
  const res = await worker.fetch(new Request("https://bot.example.workers.dev/setup?key=s3cret"), ENV, execCtx);
  assert.equal(res.status, 200);
  const set = calls.find((c) => c.method === "setWebhook");
  assert.equal(set.body.url, "https://bot.example.workers.dev/telegram");
  assert.equal(set.body.secret_token, "s3cret");
});

test("/setup kalitsiz rad etiladi", async () => {
  const res = await worker.fetch(new Request("https://bot.example.workers.dev/setup?key=yoq"), ENV, execCtx);
  assert.equal(res.status, 403);
  assert.equal(calls.length, 0);
});

test("Gemini band bo'lsa adminga ogohlantirish boradi, javob baribir 'ok'", async () => {
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u.includes("generativelanguage")) return { ok: false, status: 503, json: async () => ({ error: { message: "high demand" } }) };
    const method = u.split("/").pop();
    calls.push({ method, body: JSON.parse(init.body) });
    return { ok: true, status: 200, json: async () => ({ ok: true, result: { message_id: 9 } }) };
  };
  const upd = { update_id: 2, message: { message_id: 5, date: 1, chat: { id: 111, type: "private" }, from: { id: 111 }, video: { file_id: "V" }, caption: "izoh" } };
  const res = await worker.fetch(post(upd), ENV, execCtx);
  assert.equal(res.status, 200);
  await Promise.all(pending);
  const warn = calls.find((c) => c.method === "sendMessage");
  assert.match(warn.body.text, /band/);
});
