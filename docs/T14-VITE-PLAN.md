# T14 - the front-end split (Vite): the plan, and why it stops here

**ملخص بالعربية:** تقسيم `public/index.html` إلى وحدات عبر Vite ليس مستحيلاً، لكنه يمس الملف الذي يعتمد عليه كل
اختبار واجهة (خمسة اختبارات تشغّل الصفحة داخل jsdom)، ويحتاج تغيير أمر التثبيت والبناء على Vercel، ولا يمكن
التحقق منه على الموقع قبل فتح نافذة النشر. لذلك توقفتُ عند التوثيق كما تسمح المواصفة نفسها، ولم أفرض التقسيم.

T14 is marked OPTIONAL in the spec, and it carries its own escape clause:

> If the existing tests depend on the single-file structure in ways that would take a rewrite, STOP after
> documenting the plan and the blocker instead of forcing it.

They do, and this file is the documentation the spec asks for.

## What is actually in the file today

Measured on 14 December 2026, at commit `1ae2a00`:

- `public/index.html`: 1,177 lines, 216,993 characters, one `<style>` block and three `<script>` tags (the Pi SDK
  from `sdk.minepi.com`, the app's own inline script, and the inline bootstrap that reads the config).
- Ten test files reference `public/index.html`. Five of them load it in jsdom and let the inline script run:
  `smoke`, `roles`, `client-db`, `photo-client`, `events`. They do not import functions; they assert on rendered
  output and on the behaviour of a page that boots itself.

## Why that is a rewrite rather than an update

Every one of those five harnesses starts from "read the HTML file, run whatever script it carries". After a Vite
split there is no inline script to run: there is a source tree and a build artifact. The harnesses would have to
choose between

1. running `vite build` before the tests, so the page they load is the built one - which puts a build in front of
   every `npm test` and in front of CI, and makes a test failure ambiguous between the code and the build; or
2. importing the modules directly and driving them from the test - which is a different harness for each of the
   five, written against an API that does not exist yet.

Either is a deliberate rewrite of the test layer, not a mechanical update, and the spec's condition is met.

## What the split would also touch

- `vercel.json` sets `installCommand: npm install --omit=dev` and `outputDirectory: public`. A Vite build needs
  dev dependencies on the build machine, so that line changes, and the build adds time to every deployment on a
  plan whose deployments are already rationed.
- `scripts/prefill-i18n.js` writes SEO text into `index.html` today; it would need to write into the source tree
  before the build, or be replaced.
- The Pi SDK script must stay loaded exactly as it is, in the head, before the app boots; that is a policy
  requirement, not a preference.
- `public/privacy.html` and `public/terms.html` stay untouched either way.

## The plan, if the owner wants it

Do it as its own phase, not as one task, and not while deployments are frozen:

1. A branch with a Vite build that emits the same page: same HTML shell, same CSS, the app script as one bundle,
   the Pi SDK untouched. Nothing else changes. Prove the visible output is identical by rendering the built page
   and the current page at 390px and 1280px in both languages and both themes, and diffing the two sets.
2. Only after that, split the bundle into modules (i18n tables, api client, views, dashboards, chat), one module
   per commit, with the built page rendered after each.
3. The five jsdom harnesses are rewritten in the same phase, one per commit, each proven to fail on the old code
   and pass on the new.
4. Report bundle size before and after, and the build time added to a deployment.

Estimated as four to six commits of work, all of it invisible to a visitor, which is why it sits behind every
other task in the spec rather than in front of them.

## What was not done, plainly

Nothing in this task changed the app. No file under `public/` was touched, no dependency was added, and the
existing 274 tests pass unchanged. The decision to spend the next window on this or on the QA audit is the
owner's; the QA audit finds bugs a visitor can see, and this finds none.
