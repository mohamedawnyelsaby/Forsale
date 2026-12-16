// Translates the small PostgREST dialect this codebase speaks into parameterised SQL.
//
// This is a pure module: it takes the same (method, table, { query, body, prefer }) that api/_db.js used to
// hand to Supabase's REST API and returns { text, values } for node-postgres. No database, no network, so
// every shape the app uses can be unit-tested without one.
//
// The grammar is closed on purpose. Anything it cannot express faithfully throws: a quiet wrong answer in the
// data layer is worse than a loud failure, so an unknown operator, an unknown embed or an unknown Prefer
// token is an error, never a guess.

const IDENT = /^[a-z_][a-z0-9_]*$/i;

// Primary keys, used only where PostgREST infers the conflict target for an upsert. If a table is missing
// here and the call needs that inference, it throws rather than guessing.
const PRIMARY_KEY = {
  profiles: 'pi_uid', listings: 'id', payments: 'pi_payment_id', reservations: 'id', reports: 'id',
  company_members: ['company_uid', 'member_uid']
};

// The three embedded selects the routes use, each with the join it means. A new embed must be added here
// deliberately; an unknown one throws.
const EMBEDS = {
  'listings.owner': { alias: 'owner', table: 'profiles', on: 'e."pi_uid" = t."owner_uid"' },
  'listings.company': { alias: 'company', table: 'profiles', on: 'e."pi_uid" = t."company_uid"' },
  'reservations.buyer': { alias: 'buyer', table: 'profiles', on: 'e."pi_uid" = t."buyer_uid"' },
  'reservations.listing': { alias: 'listing', table: 'listings', on: 'e."id" = t."listing_id"' }
};

const fail = message => { throw Object.assign(new Error(`query not supported: ${message}`), { status: 400 }); };
const ident = name => { const s = String(name); if (!IDENT.test(s)) fail(`identifier "${s}"`); return s; };
const q = name => `"${ident(name)}"`;

function splitTop(str) {
  const out = []; let depth = 0, cur = '';
  for (const ch of String(str)) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
  }
  if (cur) out.push(cur);
  return out.map(s => s.trim()).filter(Boolean);
}

function parseQuery(raw) {
  const out = { filters: [], select: '*', order: null, limit: null, onConflict: null };
  if (!raw) return out;
  for (const part of String(raw).split('&')) {
    if (!part) continue;
    const i = part.indexOf('=');
    if (i < 0) fail(`query part "${part}"`);
    const key = decodeURIComponent(part.slice(0, i));
    const value = decodeURIComponent(part.slice(i + 1));
    if (key === 'select') out.select = value;
    else if (key === 'order') out.order = value;
    else if (key === 'limit') { if (!/^\d+$/.test(value)) fail(`limit "${value}"`); out.limit = Number(value); }
    else if (key === 'on_conflict') out.onConflict = value.split(',').map(ident);
    else out.filters.push([ident(key), value]);
  }
  return out;
}

function where(filters, params) {
  if (!filters.length) return '';
  const parts = filters.map(([col, raw]) => {
    // "not.in.(a,b)" is the one negated operator the app uses; everything else is op.value
    const negated = String(raw).startsWith('not.');
    const dot = raw.indexOf('.', negated ? 4 : 0);
    if (dot < 0) fail(`filter ${col}=${raw}`);
    const op = (negated ? 'not.' : '') + raw.slice(negated ? 4 : 0, dot), value = raw.slice(dot + 1);
    if (op === 'eq') { params.push(value); return `t.${q(col)} = $${params.length}`; }
    if (op === 'neq') { params.push(value); return `t.${q(col)} <> $${params.length}`; }
    // The four comparisons PostgREST spells this way. 'lt' was missing, and three call sites in the app use it -
    // reservation expiry, the reconciler's cutoff and the console's stuck-payments read - so those queries threw
    // "query not supported" every time they ran, and two of them swallowed the error. Found by the 16 December review.
    if (op === 'gte') { params.push(value); return `t.${q(col)} >= $${params.length}`; }
    if (op === 'gt') { params.push(value); return `t.${q(col)} > $${params.length}`; }
    if (op === 'lte') { params.push(value); return `t.${q(col)} <= $${params.length}`; }
    if (op === 'lt') { params.push(value); return `t.${q(col)} < $${params.length}`; }
    if (op === 'in' || op === 'not.in') {
      const m = /^\((.*)\)$/.exec(value);
      if (!m) fail(`in filter ${col}=${raw}`);
      params.push(m[1] ? m[1].split(',').map(s => s.trim()) : []);
      return op === 'in' ? `t.${q(col)} = any($${params.length})` : `t.${q(col)} <> all($${params.length})`;
    }
    return fail(`operator "${op}" on ${col}`);
  });
  return ' where ' + parts.join(' and ');
}

// select=id,status,owner:profiles(username)  ->  column list plus one json subquery per embed
function selectList(table, select) {
  const cols = [];
  for (const item of splitTop(select)) {
    if (item === '*') { cols.push('t.*'); continue; }
    const embed = /^([a-z_][a-z0-9_]*):([a-z_][a-z0-9_]*)\((.*)\)$/i.exec(item);
    if (embed) {
      const [, alias, rel, inner] = embed;
      const known = EMBEDS[`${table}.${alias}`];
      if (!known) fail(`embed "${alias}" on ${table}`);
      if (known.table !== rel) fail(`embed "${alias}" points at ${rel}, expected ${known.table}`);
      const fields = splitTop(inner).map(ident);
      if (!fields.length) fail(`embed "${alias}" with no columns`);
      const pairs = fields.map(f => `'${f}', e.${q(f)}`).join(', ');
      cols.push(`(select json_build_object(${pairs}) from ${q(known.table)} e where ${known.on}) as ${q(alias)}`);
      continue;
    }
    cols.push(`t.${q(item)}`);
  }
  if (!cols.length) fail('empty select');
  return cols.join(', ');
}

function orderBy(raw) {
  const [col, dir = 'asc'] = String(raw).split('.');
  const d = dir.toLowerCase();
  if (d !== 'asc' && d !== 'desc') fail(`order direction "${dir}"`);
  return ` order by t.${q(col)} ${d}`;
}

function preferTokens(prefer) {
  return String(prefer || '').split(',').map(s => s.trim()).filter(Boolean);
}

function translate(method, table, { query = '', body, prefer } = {}) {
  const name = ident(table);
  const parsed = parseQuery(query);
  const tokens = preferTokens(prefer);
  const representation = tokens.includes('return=representation');
  // 'return=minimal' asks for no body, which is already what a POST/PATCH without return=representation does.
  // It used to be an unknown token, so every caller that sent it got "query not supported" - api/_events.js did.
  const ignoreDupes = tokens.includes('resolution=ignore-duplicates');
  const mergeDupes = tokens.includes('resolution=merge-duplicates');
  const params = [];
  const M = String(method || 'GET').toUpperCase();

  if (tokens.some(t => !['return=representation', 'return=minimal', 'resolution=ignore-duplicates', 'resolution=merge-duplicates'].includes(t))) {
    fail(`prefer "${prefer}"`);
  }
  if (ignoreDupes && mergeDupes) fail('both resolution modes at once');

  if (M === 'GET') {
    if (body !== undefined) fail('GET with a body');
    let text = `select ${selectList(name, parsed.select)} from ${q(name)} t` + where(parsed.filters, params);
    if (parsed.order) text += orderBy(parsed.order);
    if (parsed.limit !== null) { params.push(parsed.limit); text += ` limit $${params.length}`; }
    return { text, values: params, rows: 'always' };
  }

  if (M === 'POST') {
    // A batch (an array of rows) is one insert of several tuples, not a sequence of round trips: api/_events.js
    // writes a batch of funnel events in one statement. A row with a different set of columns is refused rather
    // than written with nulls where the caller meant something.
    const many = Array.isArray(body) ? body : [body];
    if (!many.length) fail('POST with an empty body');
    const row = many[0];
    if (!row || typeof row !== 'object' || Array.isArray(row)) fail('POST without an object body');
    const cols = Object.keys(row).map(ident);
    if (!cols.length) fail('POST with an empty body');
    for (const r of many) {
      if (!r || typeof r !== 'object' || Array.isArray(r)) fail('POST without an object body');
      if (Object.keys(r).length !== cols.length || cols.some(c => !Object.prototype.hasOwnProperty.call(r, c))) {
        fail('POST with rows of different shapes');
      }
    }
    const tuples = many.map(r => '(' + cols.map(c => { params.push(r[c]); return `$${params.length}`; }).join(', ') + ')');
    let text = `insert into ${q(name)} (${cols.map(q).join(', ')}) values ${tuples.join(', ')}`;
    if (ignoreDupes || mergeDupes) {
      // ignore-duplicates means "this insert must never fail on a uniqueness rule", which is PostgREST's
      // behaviour: with no explicit target it catches ANY unique violation, not just the primary key. The
      // duplicate reservation is exactly that case (unique on listing_id + buyer_uid), so a primary-key
      // target here would raise 23505 and take the money for nothing.
      const target = parsed.onConflict || (ignoreDupes ? null : (PRIMARY_KEY[name] ? [].concat(PRIMARY_KEY[name]) : null));
      if (mergeDupes && !target) fail(`no conflict target for ${name}`);
      if (mergeDupes && target.some(c => !cols.includes(c))) fail(`merge-duplicates needs ${target.join(', ')} in the body`);
      const conflict = target ? `(${target.map(q).join(', ')})` : '';
      if (ignoreDupes) text += ` on conflict${conflict ? ' ' + conflict : ''} do nothing`;
      else {
        const sets = cols.filter(c => !target.includes(c)).map(c => `${q(c)} = excluded.${q(c)}`);
        text += sets.length ? ` on conflict ${conflict} do update set ${sets.join(', ')}` : ` on conflict ${conflict} do nothing`;
      }
    } else if (parsed.onConflict) fail('on_conflict without a resolution mode');
    if (representation) text += ' returning *';
    return { text, values: params, rows: representation ? 'always' : 'never' };
  }

  if (M === 'PATCH') {
    const row = body && typeof body === 'object' && !Array.isArray(body) ? body : null;
    if (!row) fail('PATCH without an object body');
    const cols = Object.keys(row).map(ident);
    if (!cols.length) fail('PATCH with an empty body');
    const sets = cols.map(c => { params.push(row[c]); return `${q(c)} = $${params.length}`; });
    if (!parsed.filters.length) fail('PATCH without a filter would touch every row');
    const text = `update ${q(name)} t set ${sets.join(', ')}` + where(parsed.filters, params) + (representation ? ' returning *' : '');
    return { text, values: params, rows: representation ? 'always' : 'never' };
  }

  if (M === 'DELETE') {
    // Same safety rule as PATCH: an unfiltered delete would empty the table, so it is refused here rather
    // than trusted to the caller. Values stay parameters; nothing is interpolated.
    if (body !== undefined) fail('DELETE with a body');
    if (!parsed.filters.length) fail('DELETE without a filter would empty the table');
    const text = `delete from ${q(name)} t` + where(parsed.filters, params) + (representation ? ' returning *' : '');
    return { text, values: params, rows: representation ? 'always' : 'never' };
  }

  return fail(`method "${method}"`);
}

// The same checks translate() makes, without building or running anything: a test double can call this first so
// that a query the real translator rejects also fails in the suite. That is the class-level fix for the 'lt' bug -
// the fake database used to accept filters the real one refused, which is why nothing caught three broken call sites.
function validate(method, table, opts) {
  translate(method, table, opts);
  return true;
}

module.exports = { translate, validate, PRIMARY_KEY, EMBEDS };
