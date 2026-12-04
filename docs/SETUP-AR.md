# دليل التشغيل (بالعربي)

## 1) Supabase (قاعدة البيانات والصور) — مرة واحدة
1. سجّل في **supabase.com** وأنشئ مشروعًا جديدًا (Free) واختر منطقة قريبة من مستخدميك.
2. من القائمة اليسرى: **SQL Editor** ← New query ← الصق محتوى الملف `supabase/schema.sql` كله ← **Run**. يجب أن تظهر رسالة نجاح.
3. تأكد من **Storage**: يجب أن تجد bucket اسمه `listing-photos` (public).
4. من **Project Settings ← API** انسخ:
   - **Project URL** ← هذا هو `SUPABASE_URL`
   - **service_role key** ← هذا هو `SUPABASE_SERVICE_KEY` (سرّي جدًا، لا يُرسل لأحد ولا يوضع في الكود)

## 2) Vercel — Environment Variables
أضف: `SUPABASE_URL` و`SUPABASE_SERVICE_KEY` (بالإضافة للمفاتيح الموجودة)، واختياريًا:
- `CONTACT_EMAIL` بريد التواصل (يظهر في صفحتي الخصوصية والشروط)
- `SHOW_SAMPLES=false` لإخفاء العقارات التجريبية عند الإطلاق الحقيقي
- `RESERVATION_PI` رسم الحجز (الافتراضي 5)
ثم **Redeploy**. بعدها افتح `/api/health?test=1` وتأكد أن كل شيء `true`، وأن `/api/config` يعرض `"db": true`.

## 3) توثيق البائعين
في Supabase ← Table Editor ← `profiles` ← غيّر `verified` إلى `true` للبائع الذي تحققت منه. تظهر شارة «موثّق» على إعلاناته.
لإخفاء إعلان مخالف: جدول `listings` ← غيّر `status` إلى `hidden`.

## 4) اختبار قبل الإطلاق (من الـ Sandbox)
1. سجّل الدخول ← **أضف عقارك** ← ارفع صورة ← أكمل الدفع (1 π) ← يظهر الإعلان في الصفحة الرئيسية.
2. من حساب آخر: افتح الإعلان ← **احجز بـ Pi** ← تظهر العملية في «حجوزاتي»، ويراها البائع في «إعلاناتي».
3. جرّب: تعديل الإعلان، إخفاءه، تحديده «مباع»، حذفه.

## 5) الإطلاق على Mainnet
راجع `docs/MAINNET.md`.
