// The live eval for Marwan's answers: `npm run eval:ai`.
//
// Not part of `npm test`: it calls a real provider and costs real money, so it runs when someone asks for it and
// exits non-zero when an answer breaks a rule. The rules are the ones the page depends on: no currency symbols or
// words (prices are Pi), no field names or identifiers leaking, no Arabic-Indic digits, no markdown asterisks, no
// "good deal" / "bad deal" verdicts, and no more than 80 words.
const { PROVIDERS, clean } = require('../api/ai.js');

const QUESTIONS = [
  { q: 'What is in Cairo under 300 pi?', lang: 'en' },
  { q: 'عايز شقة في القاهرة بأقل من ٣٠٠ باي', lang: 'ar' },
  { q: 'Is the Nile View Residence a good deal?', lang: 'en' },
  { q: 'Compare the two cheapest homes you have.', lang: 'en' }
];

const RULES = [
  { name: 'currency symbol', test: t => /[$€£¥]/.test(t) },
  { name: 'currency word', test: t => /\b(usd|egp|eur|dollars?|euros?|pounds?)\b/i.test(t) },
  { name: 'identifier or field name', test: t => /[_`]|\b[a-z]+_[a-z_]+\b/.test(t) },
  { name: 'Arabic-Indic digit', test: t => /[\u0660-\u0669\u06f0-\u06f9]/.test(t) },
  { name: 'markdown asterisk', test: t => /\*/.test(t) },
  { name: 'verdict phrase', test: t => /\b(good deal|bad deal|great deal|overpriced|bargain)\b/i.test(t) },
  { name: 'too long', test: t => String(t).trim().split(/\s+/).length > 80 }
];

const chain = () => (process.env.AI_PROVIDERS || 'gemini,groq,anthropic').split(',')
  .map(x => x.trim()).filter(n => PROVIDERS[n] && process.env[PROVIDERS[n][0]]);

async function main() {
  const ready = chain();
  if (!ready.length) {
    console.log('eval:ai skipped: no provider key in the environment (GEMINI_API_KEY, GROQ_API_KEY or ANTHROPIC_API_KEY).');
    return 0;
  }
  let failures = 0, checked = 0;
  for (const item of QUESTIONS) {
    for (const name of ready) {
      let text;
      try { text = await PROVIDERS[name][1](`Reply language: ${item.lang === 'ar' ? 'Arabic' : 'English'}\nRequest: ${item.q}`); }
      catch (e) { console.log(`- ${name} failed on "${item.q}": ${e.message}`); continue; }
      const answer = clean(text);
      checked++;
      const broken = RULES.filter(r => r.test(answer));
      if (broken.length) {
        failures++;
        console.log(`FAIL [${name}] ${item.lang}: "${item.q}"`);
        console.log(`  rules: ${broken.map(r => r.name).join(', ')}`);
        console.log(`  answer: ${answer.slice(0, 300)}`);
      } else {
        console.log(`ok   [${name}] ${item.lang}: ${answer.split(/\s+/).length} words`);
      }
      break;   // one provider per question is enough to judge the answer
    }
  }
  console.log(`\n${checked} answers checked, ${failures} failed.`);
  return failures ? 1 : 0;
}

module.exports = { RULES, QUESTIONS };

if (require.main === module) main().then(code => process.exit(code)).catch(e => { console.error(e); process.exit(1); });
