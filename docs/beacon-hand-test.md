# فحص البيكون بيدك — Beacon hand test

آخر تحديث: 16 ديسمبر 2026 · خمس دقائق على الهاتف، بلا أدوات مطوّرين. تحتاج **Pi Browser** مثبّتًا على الهاتف:
تسجيل الدخول إلى Forsale لا يعمل في متصفح عادي.
Last updated: 16 December 2026 · five minutes on your phone, no developer tools. You need **Pi Browser** installed on
the phone: signing in to Forsale does not work in an ordinary browser.

كل خطوة تقول ما تفعله وما يجب أن تراه. الحالات المعلّمة بـ **«الدليل الوحيد»** لا يستطيع أي اختبار آلي أن يثبتها،
فهي الشيء الذي يجب أن تنظر إليه بعينك.
Each step says what to do and what you should see. The steps marked **"only proof"** cannot be proved by any automated
test, so they are the ones that need your eyes.

---

## 1. الشريط لا يظهر للزائر — the bar is not shown to a visitor

**افعل / do:** افتح `forsale-homes.vercel.app` بلا تسجيل دخول: إمّا داخل **Pi Browser** قبل الضغط على «اربط Pi»،
وإمّا في نافذة خاصة في متصفح عادي. كلاهما صحيح — المطلوب فقط ألّا تكون مسجّل الدخول.
Open `forsale-homes.vercel.app` while not signed in: either inside **Pi Browser** before tapping Connect Pi, or in a
private window of an ordinary browser. Both are valid - all that matters is that you are not signed in.

**يجب أن ترى / you should see:** لا شريط صحة في أعلى الصفحة. لا أحمر ولا كهرماني.
No health stripe at the top of the page, red or amber.

> **الدليل الوحيد / only proof:** أن الشريط مخفي عن المشتري والبائع قبل أن تصل أي إجابة من الخادم. الاختبارات تفحص
> وجود السمة `hidden` في الملف، ولا ترى شاشتك.

## 2. الشريط يظهر لك أنت — the bar appears for you

**افعل / do:** افتح الرابط داخل **Pi Browser** واضغط «اربط Pi» بحسابك نفسه. تسجيل الدخول عبر Pi لا يعمل في متصفح
عادي: إن فتحت الرابط في متصفح عادي فسترى «اربط محفظة Pi أولًا (افتح من متصفح Pi)» بدل تسجيل الدخول، وهذه ليست مشكلة في
حسابك.

Open the link inside **Pi Browser** and tap Connect Pi with your own account. Pi sign-in does not work in an ordinary
browser: if you open the link in one, you will see "Connect Pi first (open in Pi Browser)" instead of a sign-in - that is
not a problem with your account.

**يجب أن ترى / you should see:** شريط رفيع ظهر بعد تسجيل الدخول:
- **أخضر** «كل الفحوص سليمة» إذا كان كل شيء سليمًا.
- **كهرماني** «مهمة مستحقة لم تعمل بعد» إذا لم يحن دور مهمة.
- **كهرماني** «تعذّرت قراءة الفحوص» إذا فشلت القراءة.
- **أحمر** «الحالة غير مؤكدة» إذا فشل فحص.

**إن كان الشريط أحمر أو كهرمانيًا، فهذه هي الإجابة وليست مشكلة في هاتفك: أرسل لي لقطة شاشة فورًا.**
**If the bar is red or amber, that is the answer, not a problem with your phone: send me a screenshot straight away.**
لا تحاول إصلاحه بنفسك، ولا تعتبره خطأً عابرًا: الشريط الأحمر يعني أن فحصًا فشل أو أن البيكون لم يستطع قراءته، وكلاهما
شيء أريد رؤيته قبل أن يمرّ يوم.

Do not try to fix it yourself and do not treat it as a glitch: a red bar means a check failed or the beacon could not
read it, and both are things I want to see before a day passes.

**مرّر الصفحة للأسفل.** الشريط يبقى ملتصقًا بأعلى الشاشة أينما كنت، وفوق لوحة المالك أيضًا: إن اختفى عند التمرير
فهذه مشكلة، أبلغني.

**Scroll the page down.** The bar stays pinned to the top of the screen wherever you are, above the owner console as
well: if it disappears when you scroll, that is a fault - tell me.

**إن لم يظهر الشريط أصلًا بعد تسجيل الدخول، أبلغني فورًا**: هذا يعني أن فحص الملكية رفضك.
**If the bar does not appear at all after signing in, tell me immediately**: the owner check refused you.

> **الدليل الوحيد / only proof:** أن الصفحة الحقيقية على هاتفك تصل إلى الشريط الأخضر بجلسة حقيقية.

## 3. حساب آخر مسجّل الدخول لا يرى شيئًا — a signed-in non-owner sees nothing

**افعل / do:** إن كان لديك حساب Pi ثانٍ (حساب مشترٍ، أو حساب في عائلة)، سجّل الدخول به في نافذة خاصة.
If you have a second Pi account - a buyer's account, or one belonging to someone in your family - sign in with it in a
private window.

**يجب أن ترى / you should see:** لا شريط إطلاقًا، ولا رسالة خطأ: الصفحة تبدو كأي صفحة عادية. الشريط للمالك وحده،
والحساب المسجّل غير المالك يحصل على نفس الرد الذي تحصل عليه صفحة غير موجودة.

No stripe at all, and no error message: the page looks ordinary. The bar belongs to the owner, and a signed-in
non-owner gets the same answer a page that does not exist gets.

**إن لم يكن لديك حساب ثانٍ / if you have no second account:** تخطَّ هذه الخطوة. الاختبارات الآلية تغطّي الحالة
بحساب مشترٍ وحساب بائع وعضو شركة وملف شخصي محذوف، لكن لا شيء منها يثبت أن هاتفك أنت يفعلها.

Skip this step. The automated tests cover the case for a buyer, a seller, a company member and a deleted profile, but
none of them proves your own phone does it.

> **الدليل الوحيد / only proof:** أن الشريط لا يظهر لحساب مسجّل الدخول ليس المالك، على هاتف حقيقي.

## 4. الشريط يختفي عند الخروج — it disappears when you sign out

**افعل / do:** اخرج من الحساب.
Sign out.

**يجب أن ترى / you should see:** الشريط يختفي، ولا يبقى أخضر. صفحة بلا جلسة لا تدّعي شيئًا.
The stripe disappears and does not stay green. A page with no session claims nothing.

## 5. الشريط يتحدّث عند العودة — it refreshes when you come back

**افعل / do:** افتح لوحة المالك ← نظرة عامة، واقرأ وقت «آخر إجابة من البيكون في …». اترك التطبيق دقيقة، ثم ارجع
إلى الصفحة الرئيسية، ثم افتح اللوحة مرة أخرى واقرأ الوقت نفسه.

Open Owner console → Overview and read "the beacon last answered at …". Leave the app for a minute, come back to the
home page, then open the console again and read that time again.

**يجب أن ترى / you should see:** الوقت **تغيّر** وأصبح أحدث. هذا هو الدليل: كل إجابة تُسجَّل، فالوقت الذي يتقدّم يعني
أن الصفحة سألت من جديد بعد عودتك. لون الشريط قد يتغيّر أيضًا، لكن اللون وحده لا يثبت شيئًا هنا لأن الحالة قد تبقى
سليمة.

The time **moved** and is newer. That is the proof: every answer is recorded, so a time that advanced means the page
asked again after you came back. The colour may change too, but the colour alone proves nothing here - a healthy state
looks the same before and after.

## 6. لوحة المالك تعرض البلاغات — the console lists incidents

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

## 7. زر «اطّلعت عليه» يعمل — the acknowledge button works

**افعل / do:** إن كان هناك بلاغ مفتوح في القائمة، اضغط **«اطّلعت عليه»**.
If there is an open incident in the list, press **Acknowledge**.

**إن لم يكن هناك بلاغ مفتوح / if the list is empty:** لا يوجد ما تطّلع عليه، وهذه خطوة لا تُنفَّذ اليوم — تخطَّها.
**لا تُنشئ بلاغًا بيدك ولا تعطّل شيئًا لتجرّبها.** الحالة «مُطّلع عليه» مغطّاة باختبار آلي، وما يبقى لك أن تراه هو
أن الزر لا يظهر إلا على البلاغ المفتوح.

There is nothing to acknowledge and this step cannot be performed today - skip it. **Do not create an incident by hand
and do not break anything to try it.** The acknowledged state is covered by an automated test; what is left for your
eyes is that the button only appears on an open incident.

**يجب أن ترى / you should see:** البلاغ يصبح «مُطّلع عليه، وما زال مفتوحًا» مع «ينتهي الاطّلاع في …». لا يصبح
«مُحلًّا»: الحل فقط عندما ينجح الفحص نفسه. ولا يصلك تنبيه: لا بريد ولا إشعار ولا بوت — الشريط واللوحة هما الإشارة
الوحيدة، وهذا مذكور في «ما لا يُراقَب».

It becomes "acknowledged, still open" with "acknowledgement ends …". It does not become resolved: only a passing check
resolves it. And no notice arrives: no email, no push, no bot - the bar and the console are the only signals, which is
stated under "What is not watched".

---

## ما تغطيه الاختبارات وحدها — what the automated tests cover instead

ليست خطوات على الهاتف، ولا تُنفَّذ هنا. مذكورة حتى تعرف ما لا يراه فحصك اليدوي.
These are not phone steps and are not performed here. They are listed so you know what your hand test does not see.

- **أرقام المال عند التعطّل:** عندما يتعذّر قراءة جدول المدفوعات، تظهر «تعذّرت القراءة» بدل صفر، وتظهر الفحوص التي
  لم تعمل بأسمائها. يُغطّى في CI على قاعدة بيانات حقيقية، لا على الموقع الحيّ.
  **The money numbers under failure:** when the payments table cannot be read, the console shows "could not be read"
  instead of a zero, and names the checks that did not run. Covered in CI against a real database, never on the live
  site.
- **البلاغات تُفتح وتُغلق:** فحص فاشل يرفع بلاغًا، وفحص ناجح يغلقه.
  **Incidents open and close:** a failing check raises one, a passing check closes it.
- **نبض البيكون:** أنه يُسجَّل لكل إجابة، وأن اللوحة تعرض «لم يجب البيكون منذ إنشاء قاعدة البيانات» حين لا يكون هناك
  أي إجابة. خطوتك رقم 5 ترى النبض يتقدّم؛ الاختبار يرى الحالة التي لا نبض فيها إطلاقًا.
  **The beacon heartbeat:** that it is recorded on every answer, and that the console says "no beacon has answered
  since this database was created" when there is none. Your step 5 sees a heartbeat advance; the test sees the state
  with no heartbeat at all.

## ما لا يغطيه هذا الفحص — what this test does not cover

- ما يحدث داخل Pi بعد تسليم الدفع: غير مرئي من هنا.
- متصفح يمنع السكربت: لا يستطيع الإبلاغ عن نفسه.
- صفحتا الخصوصية والشروط: بلا شريط وبلا فحص.
- لا تنبيهات: لا بريد ولا إشعار ولا بوت. ترى البلاغ عند فتحك التطبيق، لا قبله.

- What happens inside Pi after a payment is handed over: not visible from here.
- A browser that blocks the script: it cannot report on itself.
- privacy.html and terms.html: no bar, no check.
- No notifications: no email, no push, no bot. You see an incident when you open the app, and not before.

هذه مذكورة أيضًا في «ما لا يُراقَب» داخل اللوحة، فلا تعتمد على هذه الصفحة وحدها.
These are also listed under "What is not watched" in the console, so do not rely on this page alone.
