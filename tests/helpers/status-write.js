// The one statement api/listings.js sends for a status change (issue 3): a guarded update on the status that was read
// and on there being no live claim. Fakes that drive the real handler have to model it, or "the write happened" is
// whatever the fake felt like answering - which is exactly what three tests were asserting before this existed.
//
// Returns undefined for any other statement, so a fake can keep its own handling.
module.exports = function statusWrite(tables) {
  return (sql, values = []) => {
    const m = /^update listings set ([\s\S]+?) where id = \$1 and status = \$2/i.exec(String(sql).trim());
    if (!m) return undefined;
    const keys = [...m[1].matchAll(/"([a-z_]+)" = \$(\d+)/g)].map(x => [x[1], Number(x[2])]);
    const [id, expected] = values;
    const rows = tables.listings || (tables.listings = []);
    const row = rows.find(l => String(l.id) === String(id) && String(l.status) === String(expected));
    const claimed = (tables.reservations || []).some(r => String(r.listing_id) === String(id) && ['held', 'paid', 'confirmed'].includes(r.status));
    if (!row || claimed) return [];
    for (const [k, i] of keys) row[k] = values[i - 1];
    return [{ id: row.id }];
  };
};
