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
