// A local stand-in for Pi's platform API, so the payment flows can be driven end to end against the real handlers.
//
// It speaks the four endpoints this app uses - GET /v2/me, GET /v2/payments/:id, POST .../approve, .../complete and
// .../cancel - with the status flags Pi documents: developer_approved, developer_completed, cancelled,
// user_cancelled, and transaction.txid once the payment is completed on the blockchain. Point api/_pi.js at it with
// PI_API_BASE (see start() below), which production never sets.
//
// It is deliberately strict: an unknown id answers 404, a wrong key answers 401, and a payment can only move the way
// Pi allows (complete before approve is refused), so a handler that skips a step fails here instead of passing.
const http = require('http');

function start({ key = 'test-pi-key', payments = [], me = { uid: 'u-mock', username: 'mock' } } = {}) {
  const state = {
    key,
    me,
    payments: new Map(),
    calls: [],
    // fault injection: the next N requests to a path answer with this status, or hang for `delayMs`
    faults: []
  };
  for (const p of payments) state.payments.set(String(p.identifier), normalise(p));

  function normalise(p) {
    return {
      identifier: String(p.identifier),
      user_uid: String(p.user_uid || ''),
      amount: Number(p.amount),
      memo: p.memo || '',
      metadata: p.metadata || {},
      from_address: p.from_address || null,
      direction: p.direction || 'user_to_app',
      created_at: p.created_at || new Date().toISOString(),
      status: {
        developer_approved: Boolean(p.status && p.status.developer_approved),
        developer_completed: Boolean(p.status && p.status.developer_completed),
        transaction_verified: Boolean(p.status && p.status.transaction_verified),
        cancelled: Boolean(p.status && p.status.cancelled),
        user_cancelled: Boolean(p.status && p.status.user_cancelled)
      },
      transaction: p.transaction || null
    };
  }

  const send = (res, status, body) => {
    const text = JSON.stringify(body);
    res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) });
    res.end(text);
  };

  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      const url = new URL(req.url, 'http://127.0.0.1');
      const path = url.pathname;
      state.calls.push({ method: req.method, path, body });

      const fault = state.faults.find(f => f.path && path.includes(f.path));
      if (fault) {
        fault.times--;
        if (fault.times <= 0) state.faults = state.faults.filter(f => f !== fault);
        if (fault.hangMs) { setTimeout(() => send(res, 200, {}), fault.hangMs); return; }
        return send(res, fault.status || 500, { error: 'injected failure' });
      }

      if (req.headers.authorization !== `Key ${state.key}`) return send(res, 401, { error: 'invalid key' });

      if (path === '/v2/me' && req.method === 'GET') return send(res, 200, state.me);

      const m = /^\/v2\/payments\/([^/]+)(?:\/(approve|complete|cancel))?$/.exec(path);
      if (!m) return send(res, 404, { error: 'not found' });
      const p = state.payments.get(decodeURIComponent(m[1]));
      if (!p) return send(res, 404, { error: 'payment not found' });
      const action = m[2];

      if (!action && req.method === 'GET') return send(res, 200, p);

      if (action === 'approve' && req.method === 'POST') {
        if (p.status.cancelled || p.status.user_cancelled) return send(res, 400, { error: 'payment was cancelled' });
        p.status.developer_approved = true;
        return send(res, 200, p);
      }
      if (action === 'complete' && req.method === 'POST') {
        if (!p.status.developer_approved) return send(res, 400, { error: 'payment was not approved' });
        const given = (() => { try { return JSON.parse(body || '{}').txid; } catch (e) { return ''; } })();
        if (!given) return send(res, 400, { error: 'txid is required' });
        p.status.developer_completed = true;
        p.status.transaction_verified = true;
        p.transaction = { txid: given, verified: true };
        return send(res, 200, p);
      }
      if (action === 'cancel' && req.method === 'POST') {
        p.status.cancelled = true;
        return send(res, 200, p);
      }
      return send(res, 405, { error: 'method not allowed' });
    });
  });

  return new Promise(resolve => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}/v2`,
        port,
        state,
        // a payment the mock knows about, created after start
        add: p => { state.payments.set(String(p.identifier), normalise(p)); return state.payments.get(String(p.identifier)); },
        get: id => state.payments.get(String(id)),
        calls: () => state.calls,
        // the next `times` requests whose path contains `path` fail (status) or hang (hangMs)
        fault: ({ path, status = 500, times = 1, hangMs = 0 }) => state.faults.push({ path, status, times, hangMs }),
        close: () => new Promise(r => server.close(r))
      });
    });
  });
}

module.exports = { start };
