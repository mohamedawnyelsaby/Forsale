# دليل التشغيل خطوة بخطوة

> استخدم **كمبيوتر** لواجهات Neon وVercel (على الموبايل فعّل "Desktop site"). أسماء الأزرار قد تختلف قليلًا لأن الواجهات تتحدّث.

## أ) قاعدة البيانات على Neon

1. **neon.tech** ← سجّل بحساب GitHub أو بالإيميل ← **New Project**: الاسم `forsale` · المنطقة الأقرب لمستخدميك (مثلًا Frankfurt لمصر/الخليج/أوروبا) · الخطة Free.
2. من **SQL Editor** (في القائمة اليسرى تحت Postgres database) ← **New Query**:
   - افتح `db/schema.sql` من المستودع ← انسخ كل المحتوى والصقه ← **Run**.
   - الملف آمن للتشغيل أكثر من مرة: ينشئ الناقص فقط ولا يحذف شيئًا.
   - إن كنت على Supabase بدلًا من Neon، شغّل بعده `db/supabase-optional.sql` (خاص بـ Supabase فقط).
3. **Roles**: أنشئ دورًا للتطبيق باسم `forsale_app` بكلمة سر قوية (من صفحة Roles)، وامنحه صلاحياته:
   ```sql
   grant usage on schema public to forsale_app;
   grant select, insert, update, delete on all tables in schema public to forsale_app;
   grant usage, select on all sequences in schema public to forsale_app;
   ```
   الدور **لا يملك** الجداول، لذلك لا يستطيع تنفيذ تعديلات الهيكل: الترحيلات (migrations) تُنفَّذ يدويًا من محرر SQL، والتطبيق يعمل بأمان حتى تُطبَّق.
4. **Connect** ← انسخ سلسلة الاتصال للدور `forsale_app`. هذه هي `DATABASE_URL`. لا تُرسل لأحد ولا تُوضع في الكود.
5. **Object storage**: من صفحة Object storage أنشئ bucket باسم `listing-photos` (Public)، وانسخ:
   `OBJECT_STORAGE_URL` و`OBJECT_STORAGE_REGION` و`OBJECT_STORAGE_BUCKET` و`OBJECT_STORAGE_ACCESS_KEY_ID` و`OBJECT_STORAGE_SECRET_ACCESS_KEY`.
6. **نسخة احتياطية قبل أي ترحيل على الإنتاج**: من صفحة Branches أنشئ Branch جديدًا من فرع الإنتاج (Backup) واحفظ اسمه.

## ب) Vercel

7. مشروع **forsale** ← **Settings** ← **Environment Variables**. أضف كل واحد (Production + Preview + Development) ثم Save:
   - `DATABASE_URL` = سلسلة اتصال `forsale_app`.
   - `SESSION_SECRET` = نص عشوائي طويل (بدونه يُشتق مفتاح الجلسة من مفتاح Pi، فتدور الجلسات مع تدوير المفتاح).
   - `HEALTH_KEY` = نص عشوائي. **مهم**: في الإنتاج يعيد `/api/health` الرمز 404 إن لم يكن هذا المتغير مضبوطًا.
   - `OBJECT_STORAGE_*` الخمسة من الخطوة 5.
   - `PI_NETWORK_API_KEY` = مفتاح الخادم من Pi Developer Portal (ويُقبل `PI_API_KEY` بنفس القيمة).
   - مفتاحان على الأقل من `GEMINI_API_KEY` و`GROQ_API_KEY` و`ANTHROPIC_API_KEY` (الأخير مدفوع واختياري).
   - اختياري: `RESERVATION_PI` (الافتراضي 5)، `AI_PROVIDERS`، `GEMINI_MODEL`، `GROQ_MODEL`، `PI_SANDBOX`، `PROD_DATABASE_URL_FINGERPRINT`.
8. **Preview منفصل عن الإنتاج**: اجعل متغير `DATABASE_URL` في بيئة Preview يشير إلى فرع Neon آخر (Preview branch)، وضع في `PROD_DATABASE_URL_FINGERPRINT` جزءًا مميزًا من سلسلة اتصال الإنتاج حتى يرفض وضع العرض التجريبي العمل على قاعدة الإنتاج.

## ج) Pi

9. **Pi Developer Portal**: ضع رابط التطبيق، وضع Validation Key في `public/validation-key.txt`.
10. اختبر في الـ sandbox. للإنتاج: سجّل تطبيق mainnet جديدًا، اضبط `PI_SANDBOX=false`، ثم أعد النشر.

## د) التحقق

11. بعد كل نشر تحقق من: `/` و`/api/config` و`/api/health?key=<HEALTH_KEY>`.
12. محليًا: `npm test` (كل الاختبارات) و`npm run db:check` (يثبت طبقة البيانات على قاعدة حقيقية ثم ينظّف بعد نفسه، ويحتاج `DATABASE_URL`).

## هـ) ما أُضيف في هذه الجولة (T1–T8)

**قاعدة البيانات (T1):** أعمدة `listings.lat` و`listings.lng` صارت مكتوبة في `db/schema.sql` مع قيود التحقق الثلاثة والفهرس الجزئي. الملف إضافي ويُعاد تشغيله بلا أثر، لكنه **لم يُشغَّل على قاعدة الإنتاج في هذه الجولة**: تشغيله مهمة المالك. للتأكد من وجودها:

```sql
select column_name from information_schema.columns where table_name='listings' and column_name in ('lat','lng');
```

**الترحيل الصامت (T3):** إذا كانت قاعدة البيانات تفتقد ترحيلًا اختياريًا، يسجّل الخادم سطرًا واحدًا `schema_fallback`، ويعرض `/api/health` قسم `schema` بعشرة قيم صحيحة/خاطئة. لا حاجة لفعل شيء: فقط اقرأها.

**فحص الصحة (T4):** `/api/health?key=...` يعرض الآن `runtime`: إصدار Node، و`db_ms` (زمن استعلام بسيط — الرقم الكبير في أول طلب هو بدء بارد من Neon وليس عطلًا)، و`sharp` (يُختبر بترميز صورة 2×2 في الذاكرة، لأن المكتبة الأصلية هي ما يتعطل عند تغيير المنصة).

**تقارير CSP (T5):** سياسة الأمان ما زالت «للإبلاغ فقط» ولم تتحول إلى منع. لكنها صارت تُرسل تقاريرها إلى `/api/config?csp=1`، ويُسجَّل لكل مخالفة سطر واحد فيه التوجيه والرابط مبتورًا (بدون معاملات الاستعلام). لقراءتها: Vercel ← السجلات ← ابحث عن `"event":"csp_violation"`.

**فحص النشر (T6):** `npm run smoke:prod -- https://forsale-homes.vercel.app` يشغّل قائمة الفحص كاملة، يطبع زمن كل بند، وينبّه على ما تجاوز ثانيتين، ويخرج برمز فشل إذا سقط أي بند.

**الوثائق (T7):** `docs/RUNBOOK.md` (الفحص اليومي، المبالغ المعلّقة، الحجوزات، توثيق الشركات، تدوير الأسرار، تعطّل Pi، النسخ الاحتياطي والاستعادة، قالب حادثة) و`docs/SANDBOX-TEST.md` (خطة اختبار بحسابين على هاتف حقيقي) و`docs/MAINNET.md` (قائمة انتقال لا تُعلَّم إلا بدليل).

**أدوات المالك (T8):** `node scripts/make-admin.js grant <username> --yes` لمنح دور الإدارة (يرفض بدون `--yes`، ويرفض حسابًا غير موجود، ويكتب سطرًا في `admin_audit`)، و`npm run check:mainnet` يعدّ بقايا `[[PLACEHOLDER]]` ويفشل ما دامت موجودة.

**تنبيه تيليجرام (اختياري):** `ALERT_TELEGRAM_BOT_TOKEN` و`ALERT_TELEGRAM_CHAT_ID`. عند ضبطهما يُرسل ملخّص الأعداد إلى تيليجرام مع بقاء `ALERT_WEBHOOK_URL` كما هو. لا يُرسل أي معرّف مستخدم أو معرّف دفعة، ولا يظهر الرمز في أي سجل.

**قبل الشبكة الرئيسية:** لا تنسَ أن متطلبات Pi الرسمية تتغير؛ اقرأ نسختها الحالية بنفسك، فالقائمة في `docs/MAINNET.md` مكتوبة كما كانت عند كتابتها.
