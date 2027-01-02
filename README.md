# Telegram kanal uchun avto-post tizimi

Bu tizim har kuni AI haqida post tayyorlaydi, uni qoraqalpoqchaga o'giradi va sizga tasdiqlash uchun yuboradi. Siz tasdiqlaganingizdan keyin post kanalga chiqadi.

## Qanday ishlaydi

```
09:45  Claude (bulutda)  →  yangilik qidiradi, o'zbekcha post yozadi  →  posts/SANA.md (main)
         ↓ push
GitHub Actions "Qoralamani yuborish"  →  Gemini: qoraqalpoqcha (lotin)  →  Bot sizga yuboradi
         ↓
Siz botda:  ✅ Chiqarish  |  ❌ Bekor qilish  |  Reply qilib tahrirlangan matnni yuborish
         ↓
Bot postni kanalga chiqaradi
```

- Tugma bosishlar, tahrirlar va rasm/videolarni **Cloudflare Worker** (`worker/`) istalgan vaqtda 1–2 soniyada qayta ishlaydi.

### Cloudflare Worker
- Manzil: `jalal-news-bot` Worker, Telegram webhook `/telegram` ga ulangan.
- Maxfiy qiymatlar Cloudflare'da: `TELEGRAM_BOT_TOKEN`, `GEMINI_API_KEY`, `ADMIN_CHAT_ID`, `WEBHOOK_SECRET` (`npx wrangler secret put NOMI`).
- Kodni yangilash: `cd worker && npx wrangler deploy`.
- Webhook holati: `/status?key=<WEBHOOK_SECRET>`, qayta ulash: `/setup?key=<WEBHOOK_SECRET>`.

## Botdan foydalanish
1. **O'zbekcha asl matn** keladi. U faqat tekshirish uchun.
2. Undan keyin **qoraqalpoqcha qoralama** ✅ va ❌ tugmalari bilan keladi.
3. **Tahrirlash:** qoralamaga *Reply* qilib, to'g'rilangan to'liq matnni yuboring. Bot qoralamani yangilaydi, keyin ✅ ni bosasiz.
4. ✅ ni bosganingizda post kanalga chiqadi, ❌ ni bosganingizda chiqmaydi.

### Rasm va video
- **Qoralamaga qo'shish:** qoralamaga *Reply* qilib rasm yoki video yuboring. Bot rasm yoki video va qoralama matni bilan yangi qoralama yaratadi, eski qoralama bekor bo'ladi.
  - Rasm yoki videoga o'zingiz izoh yozsangiz, qoralama matni o'rniga sizning izohingiz qo'yiladi.
  - Rasm yoki video izohi ko'pi bilan **1024 belgi** bo'ladi. Matn uzun bo'lsa, avval uni qisqartiring.
- **O'zingiz topgan video yoki rasm:** uni botga yuboring va izohini **caption'da yoki keyingi xabar(lar)da 3 daqiqa ichida** yozing (yoki videoga Reply qilib yozing), masalan: "Claude Code bilan 10 daqiqada sayt yasash. Manba: @kimdir". Gemini shu izohdan qoraqalpoqcha post yozadi va bot uni ✅ / ❌ tugmalari bilan qaytaradi.
- Albom (bir nechta fayl birga) hozircha qo'llanmaydi, har bir faylni alohida yuboring.
- Begona videoni joylasangiz, uning **manbasini** izohda ko'rsating.
- Alohida yuborilgan video **"Tasdiqlarni tekshirish"** workflow'ining keyingi ishga tushishida, ya'ni 5–10 daqiqa ichida ishlanadi.

## Sozlamalar (GitHub → Settings → Secrets and variables → Actions)
| Nomi | Turi | Qiymati |
|---|---|---|
| `TELEGRAM_BOT_TOKEN` | Secret | BotFather bergan token |
| `GEMINI_API_KEY` | Secret | Google AI Studio kaliti |
| `ADMIN_CHAT_ID` | Secret | Sizning shaxsiy chat ID'ingiz ("Sozlash" workflow'i topib beradi) |
| `CHANNEL_ID` | Variable | `@kanal_username` yoki `-100...` raqami |
| `GEMINI_MODEL` | Variable (ixtiyoriy) | Gemini modeli. Yozilmasa `gemini-4-hydrogen` ishlatiladi |

## Fayllar
- `CONTENT_GUIDE.md`: rubrikalar, uslub va qoidalar. Postlar shu asosda yoziladi.
- `ROUTINE_PROMPT.md`: bulutdagi Claude vazifasi uchun prompt.
- `posts/`: har kungi o'zbekcha postlar, ular takrorlanmaslik uchun ham kerak.
- `scripts/`: Telegram va Gemini bilan ishlaydigan skriptlar (Node.js, tashqi kutubxonasiz).
- `.github/workflows/`: avtomatik ishlar.

## Qo'lda boshqarish
- **Qoralamani qayta yuborish:** Actions → "Qoralamani yuborish" → Run workflow → fayl nomi.
- **Tugmalarni hozir tekshirish:** Actions → "Tasdiqlarni tekshirish" → Run workflow.
- **Testlar:** `node --test test/`
