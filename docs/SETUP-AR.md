# دليل التشغيل خطوة بخطوة

> استخدم **كمبيوتر** لواجهة Supabase وVercel (على الموبايل فعّل "Desktop site"). أسماء الأزرار قد تختلف قليلًا لأن الواجهات تتحدّث.

## أ) Supabase
1. **supabase.com** ← Start your project ← سجّل بحساب GitHub أو بالإيميل.
2. **New project**: الاسم `forsale` · كلمة سر قاعدة البيانات (ولّدها واحفظها) · المنطقة الأقرب لمستخدميك (مثلًا Frankfurt لمصر/الخليج/أوروبا) · الخطة Free ← **Create new project**. انتظر دقيقتين تقريبًا.
3. القائمة اليسرى ← **SQL Editor** ← **New query**.
   - افتح `supabase/schema.sql` من المستودع ← **Raw** ← انسخ كل المحتوى والصقه ← **Run**.
   - النتيجة المتوقعة: `Success. No rows returned`.
4. تأكد: **Table Editor** فيه `profiles` و`listings` و`payments` و`reservations`، و**Storage** فيه bucket اسمه `listing-photos` (Public).
5. **Project Settings** (الترس) ← **API Keys**:
   - تبويب *Publishable and secret API keys*: انسخ مفتاح **Secret** (يبدأ بـ `sb_secret_`).
   - أو تبويب *Legacy API Keys*: انسخ **service_role** (طويل ويبدأ بـ `eyJ`).
   - **لا تستخدم Publishable/anon أبدًا.** المفتاح السري لا يُرسل لأحد ولا يوضع في الكود.
6. **Project URL** (في Project Settings ← Data API، أو زر Connect): شكله `https://xxxx.supabase.co`.

## ب) Vercel
7. مشروع **forsale-homes** ← **Settings** ← **Environment Variables**. أضف كل واحد (Production + Preview + Development) ثم Save:
   - `SUPABASE_URL` = رابط المشروع (بدون `/` في الآخر)
   - `SUPABASE_SERVICE_KEY` = المفتاح السري من الخطوة 5
   - `CONTACT_EMAIL` = بريدك (يظهر في صفحتي الخصوصية والشروط)
8. **Deployments** ← آخر نشر ← ⋯ ← **Redeploy**، وانتظر حالة **Ready**. (أي تعديل على المتغيرات يحتاج Redeploy.)

## ج) تحقق
9. افتح `https://forsale-homes.vercel.app/api/health?test=1` وتأكد أن النتيجة فيها:
   `"database": true` و`"test": { "database": {"ok": true}, "photo_bucket": {"ok": true} ... }`.
10. افتح `/api/config` وتأكد من `"db": true`.

| المشكلة | السبب | الحل |
|---|---|---|
| `database: false` | اسم المتغير غلط أو لم تعمل Redeploy | راجع الاسم حرفيًا ثم Redeploy |
| `relation ... does not exist` | لم يتم تشغيل schema.sql | نفّذ الخطوة 3 |
| `Invalid API key` / 401 | استخدمت مفتاحًا غلط | انسخ Secret أو service_role |
| `photo_bucket: false` | الـ bucket غير موجود | أنشئ bucket اسمه `listing-photos` وجعله Public |

## د) تجربة كاملة (Sandbox)
11. سجّل الدخول ← **حسابي ← بيع عقارك** ← املأ البيانات وأضف صورًا ← **ادفع 1 π وانشر** ← يظهر الإعلان في الرئيسية.
12. في Supabase تأكد: `listings.status = active` و`payments.status = completed` وصورك في Storage داخل مجلد باسمك.
13. من **حساب Pi آخر** افتح الإعلان ← **احجز بـ Pi** ← يظهر عند البائع في **إعلاناتي** (وعندك في **حجوزاتي**). لا يمكنك حجز إعلانك أنت.
14. جرّب: تعديل، إخفاء، مباع، حذف.

## هـ) الإطلاق والإدارة
- لإخفاء العقارات التجريبية: `SHOW_SAMPLES=false` (بعد أن يكون عندك إعلانات حقيقية).
- توثيق بائع: Table Editor ← `profiles` ← `verified = true`.
- إخفاء إعلان مخالف: `listings` ← `status = hidden`.
- ملاحظة: المشروع المجاني في Supabase قد يتوقف مؤقتًا لو لم يُستخدم فترة، فادخل لوحة التحكم واضغط Restore. وراجع حدود التخزين في خطتك.
- Mainnet: راجع `docs/MAINNET.md`.
