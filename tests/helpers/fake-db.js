// One in-memory database for the money tests: the PostgREST calls the app makes, the statements it sends through
// db.raw, and the invariant queries the health output asks for - all answered from four plain arrays.
//
// It exists so the flows, the invariants and the seeded interleavings share one model of the tables instead of three
// slightly different ones. It models what the code actually sends: an unknown filter throws rather than matching
// everything, and a statement it does not recognise throws too, so a change to a query shows up as a failing test
// instead of a silently empty result.
const payStatements = require('./pay-statements');
const { validate } = require('../../api/_pg.js');

const nowIso = () => new Date().toISOString();

function makeDb(seed = {}) {
  const tables = {
    profiles: [], listings: [], reservations: [], payments: [], admin_audit: [], events: [],
    ...seed
  };
  const calls = [];
  const statements = payStatements(tables);

  const parse = q => {
    const out = { filters: [], limit: null };
    for (const part of String(q || '').split('&')) {
      if (!part) continue;
      const i = part.indexOf('='), k = part.slice(0, i), v = part.slice(i + 1);
      if (k === 'select' || k === 'order' || k === 'on_conflict') continue;
      if (k === 'limit') { out.limit = Number(v); continue; }
      if (v.startsWith('in.(')) out.filters.push([k, 'in', v.slice(4, -1).split(',').map(decodeURIComponent)]);
      else if (v.startsWith('eq.')) out.filters.push([k, 'eq', decodeURIComponent(v.slice(3))]);
      else if (v.startsWith('lt.')) out.filters.push([k, 'lt', decodeURIComponent(v.slice(3))]);
      else if (v.startsWith('is.')) out.filters.push([k, 'is', v.slice(3)]);
      else throw new Error('the fake database does not model this filter: ' + part);
    }
    return out;
  };
  const hit = (row, filters) => filters.every(([k, op, v]) =>
    op === 'eq' ? String(row[k]) === String(v)
      : op === 'in' ? v.includes(String(row[k]))
        : op === 'lt' ? row[k] != null && String(row[k]) < String(v)
          : op === 'is' ? (v === 'null' ? row[k] == null : row[k] != null)
            : false);

  const rest = async (method, table, { query = '', body, prefer = '' } = {}) => {
    // The real translator decides what is a valid query. Asking it first is what makes this fake faithful: a filter
    // the app cannot actually send fails here too, instead of passing and hiding the bug.
    validate(method, table, { query, body, prefer });
    calls.push({ method, table, query, body });
    const rows = tables[table] || (tables[table] = []);
    const { filters, limit } = parse(query);
    const rep = /return=representation/.test(prefer);
    if (method === 'GET') {
      let out = rows.filter(r => hit(r, filters));
      if (limit) out = out.slice(0, limit);
      return out.map(r => ({ ...r }));
    }
    if (method === 'POST') {
      const made = [];
      for (const item of (Array.isArray(body) ? body : [body])) {
        const dup = /ignore-duplicates/.test(prefer) && rows.find(r =>
          (table === 'payments' && r.pi_payment_id === item.pi_payment_id) ||
          (table === 'profiles' && r.pi_uid === item.pi_uid));
        if (dup) { Object.assign(dup, item); continue; }
        const row = { id: `${table}-${rows.length + 1}`, created_at: nowIso(), ...item };
        rows.push(row); made.push({ ...row });
      }
      return rep ? made : made;
    }
    if (method === 'PATCH') {
      const out = rows.filter(r => hit(r, filters));
      out.forEach(r => Object.assign(r, body || {}));
      return rep ? out.map(r => ({ ...r })) : [];
    }
    throw new Error('unsupported method ' + method);
  };

  // The invariant queries, answered from the same tables (the same six checks checkInvariants sends).
  const invariants = (q, params) => {
    const ids = a => a.slice(0, 10);
    if (/from listings l\s+where l\.status = 'reserved'/.test(q)) {
      const bad = tables.listings.filter(l => l.status === 'reserved'
        && tables.reservations.filter(r => r.listing_id === l.id && r.status === 'paid').length !== 1);
      return [{ n: bad.length, ids: ids(bad.map(l => l.id)) }];
    }
    if (/from reservations r\s+left join payments p/.test(q)) {
      const bad = tables.reservations.filter(r => ['paid', 'confirmed'].includes(r.status)
        && !tables.payments.some(p => p.pi_payment_id === r.payment_id && p.status === 'completed'));
      return [{ n: bad.length, ids: ids(bad.map(r => r.id)) }];
    }
    if (/not exists \(select 1 from reservations r where r\.payment_id/.test(q)) {
      const bad = tables.payments.filter(p => p.status === 'completed' && p.kind === 'reservation'
        && !tables.reservations.some(r => r.payment_id === p.pi_payment_id));
      return [{ n: bad.length, ids: ids(bad.map(p => p.pi_payment_id)) }];
    }
    if (/join listings l on l\.id = p\.listing_ref/.test(q)) {
      const bad = tables.payments.filter(p => p.status === 'completed' && p.kind === 'listing_fee'
        && tables.listings.some(l => l.id === p.listing_ref && l.status === 'pending_payment'));
      return [{ n: bad.length, ids: ids(bad.map(p => p.pi_payment_id)) }];
    }
    if (/status = 'refund_due' and created_at </.test(q)) {
      const bad = tables.payments.filter(p => p.status === 'refund_due' && String(p.created_at) < String(params[0]));
      return [{ n: bad.length, ids: ids(bad.map(p => p.pi_payment_id)) }];
    }
    if (/from profiles p\s+where p\.suspended_at is not null/.test(q)) {
      const bad = tables.profiles.filter(p => p.suspended_at
        && tables.listings.some(l => l.owner_uid === p.pi_uid && ['active', 'reserved'].includes(l.status)));
      return [{ n: bad.length, ids: ids(bad.map(p => p.pi_uid)) }];
    }
    if (/status = 'approved' and created_at </.test(q)) {
      const bad = tables.payments.filter(p => p.status === 'approved' && String(p.created_at) < String(params[0]));
      return [{ n: bad.length, ids: ids(bad.map(p => p.pi_payment_id)) }];
    }
    return undefined;
  };

  const raw = async (sql, params = []) => {
    const q = String(sql);
    const inv = invariants(q, params);
    if (inv) return inv;
    const out = await statements(q, params);
    if (out === undefined) throw new Error('the fake database does not model this statement: ' + q.slice(0, 80));
    return out;
  };

  const db = {
    configured: () => true,
    rest,
    raw,
    tx: async fn => fn({ rest, raw }),
    tables,
    calls
  };
  return db;
}

module.exports = { makeDb };
