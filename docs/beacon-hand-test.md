# فحص البيكون بيدك — Beacon hand test

آخر تحديث: 16 ديسمبر 2025 · خمس دقائق على الهاتف، بلا أدوات مطوّرين.
Last updated: 16 December 2025 · five minutes on your phone, no developer tools.

كل خطوة تقول ما تفعله وما يجب أن تراه. الحالات المعلّمة بـ **«الدليل الوحيد»** لا يستطيع أي اختبار آلي أن يثبتها،
فهي الشيء الذي يجب أن تنظر إليه بعينك.
Each step says what to do and what you should see. The steps marked **"only proof"** cannot be proved by any automated
test, so they are the ones that need your eyes.

---

## 1. الشريط لا يظهر للزائر — the bar is not shown to a visitor

**افعل / do:** افتح `forsale-homes.vercel.app` في نافذة خاصة (بلا تسجيل دخول).
Open the site in a private window, not signed in.

**يجب أن ترى / you should see:** لا شريط صحة في أعلى الصفحة. لا أحمر ولا كهرماني.
No health stripe at the top of the page, red or amber.

> **الدليل الوحيد / only proof:** أن الشريط مخفي عن المشتري والبائع قبل أن تصل أي إجابة من الخادم. الاختبارات تفحص
> وجود السمة `hidden` في الملف، ولا ترى شاشتك.

## 2. الشريط يظهر لك أنت — the bar appears for you

**افعل / do:** سجّل الدخول بحسابك نفسه.
Sign in with your own account.

**يجب أن ترى / you should see:** شريط رفيع ظهر بعد تسجيل الدخول:
- **أخضر** «كل الفحوص سليمة» إذا كان كل شيء سليمًا.
- **كهرماني** «مهمة مستحقة لم تعمل بعد» إذا لم يحن دور مهمة.
- **كهرماني** «تعذّرت قراءة الفحوص» إذا فشلت القراءة.
- **أحمر** «الحالة غير مؤكدة» إذا فشل فحص.

**إن لم يظهر الشريط أصلًا بعد تسجيل الدخول، أبلغني فورًا**: هذا يعني أن فحص الملكية رفضك.
**If the bar does not appear at all after signing in, tell me immediately**: the owner check refused you.

> **الدليل الوحيد / only proof:** أن الصفحة الحقيقية على هاتفك تصل إلى الشريط الأخضر بجلسة حقيقية.

## 3. الشريط يختفي عند الخروج — it disappears when you sign out

**افعل / do:** اخرج من الحساب.
Sign out.

**يجب أن ترى / you should see:** الشريط يختفي، ولا يبقى أخضر. صفحة بلا جلسة لا تدّعي شيئًا.
The stripe disappears and does not stay green. A page with no session claims nothing.

## 4. الشريط يتحدّث عند العودة — it refreshes when you come back

**افعل / do:** اترك التبويب مفتوحًا، انتقل لتطبيق آخر دقيقة، ثم ارجع.
Leave the tab open, switch to another app for a minute, come back.

**يجب أن ترى / you should see:** الشريط يعيد الفحص (قد يتغيّر لونه إن تغيّرت الحالة).
The bar checks again; the colour may change if the state did.

## 5. لوحة المالك تعرض البلاغات — the console lists incidents

**افعل / do:** من القائمة: ⚙ لوحة المالك ← نظرة عامة.
Menu: ⚙ Owner console → Overview.

**يجب أن ترى / you should see:**
- «بلاغات مفتوحة»: كل بلاغ بنوعه وموضوعه وحالته ووقت آخر ظهور، وزر **«اطّلعت عليه»** على البلاغ المفتوح.
- «آخر إجابة من البيكون في …» إذا كانت القائمة فارغة — وقت، لا عبارة مطمئنة.
- «ما لا يُراقَب»: قائمة بما لا يستطيع البيكون رؤيته، بالعربية.

- "Open incidents": each with kind, subject, state, when it last appeared, and an **Acknowledge** button on the open one.
- "The beacon last answered at …" when the list is empty: a time, not a reassuring sentence.
- "What is not watched": the blind spots, in your language.

> **الدليل الوحيد / only proof:** أن الأرقام على شاشتك تطابق ما تراه في القاعدة. الاختبارات تفحص الشكل، لا الرقم.

## 6. زر «اطّلعت عليه» يعمل — the acknowledge button works

**افعل / do:** إن كان هناك بلاغ مفتوح، اضغط **«اطّلعت عليه»**.
If there is an open incident, press **Acknowledge**.

**يجب أن ترى / you should see:** البلاغ يصبح «مُطّلع عليه، وما زال مفتوحًا» مع «لا تنبيه متكرر قبل …». لا يصبح
«مُحلًّا»: الحل فقط عندما ينجح الفحص نفسه.
It becomes "acknowledged, still open" with "no repeat notice until …". It does not become resolved: only a passing
check resolves it.

## 7. أرقام المال لا تكذب عند التعطّل — the money numbers admit failure

**افعل / do:** هذه لا تُجرَّب على الموقع الحيّ. تُجرَّب في CI فقط.
This one is not done on the live site; it runs in CI only.

**يجب أن ترى / you should see:** في الاختبارات: عندما يتعذّر قراءة جدول المدفوعات، تظهر «تعذّرت القراءة» بدل صفر،
وتظهر الفحوص التي لم تعمل بأسمائها.
In the tests: when the payments table cannot be read, the console shows "could not be read" instead of a zero, and
names the checks that did not run.

> **الدليل الوحيد / only proof:** أن تعطيلًا حقيقيًا في الإنتاج يظهر هكذا. الاختبار يغطي الحالة، لا الحادثة.

---

## ما لا يغطيه هذا الفحص — what this test does not cover

- ما يحدث داخل Pi بعد تسليم الدفع: غير مرئي من هنا.
- متصفح يمنع السكربت: لا يستطيع الإبلاغ عن نفسه.
- صفحتا الخصوصية والشروط: بلا شريط وبلا فحص.

- What happens inside Pi after a payment is handed over: not visible from here.
- A browser that blocks the script: it cannot report on itself.
- privacy.html and terms.html: no bar, no check.

هذه مذكورة أيضًا في «ما لا يُراقَب» داخل اللوحة، فلا تعتمد على هذه الصفحة وحدها.
These are also listed under "What is not watched" in the console, so do not rely on this page alone.
