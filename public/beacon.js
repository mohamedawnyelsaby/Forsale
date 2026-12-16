// The client half of the beacon: what the page must find in the server's answer before it may turn the bar green.
//
// Written as a UMD module so Node can test it without a browser and without a package: the same file is loaded by a
// script tag in the page and required by tests/beacon.test.js.
//
// The rule this file exists for: the page decides what a complete answer looks like, not the server. A check that is
// silently missing from the response is the failure mode a server-side "ok" cannot report on itself, so the manifest
// is hard-coded here and a missing id is red.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.ForsaleBeacon = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // Every check the page requires. A response missing one of these is not "mostly fine", it is red.
  var CHECKS = ['db', 'jobs', 'invariants'];

  // The only statuses a check may have. 'unknown' is never 'ok': "we could not check" is not "it is fine".
  var STATUSES = ['ok', 'fail', 'unknown'];

  // What a good answer looks like, in one place, so the page and the tests cannot disagree.
  function checkManifest(response, expected) {
    expected = expected || {};
    if (!response || typeof response !== 'object') return red('no response', [], []);
    if (expected.schemaVersion != null && Number(response.schema_version) !== Number(expected.schemaVersion)) {
      return red('schema version ' + response.schema_version + ' is not ' + expected.schemaVersion, [], []);
    }
    if (expected.nonce != null && String(response.nonce || '') !== String(expected.nonce)) {
      return red('the nonce was not echoed', [], []);
    }
    var checks = (response.checks && typeof response.checks === 'object') ? response.checks : {};
    var missing = CHECKS.filter(function (id) { return !Object.prototype.hasOwnProperty.call(checks, id); });
    if (missing.length) return red('missing check' + (missing.length > 1 ? 's' : '') + ': ' + missing.join(', '), missing, []);
    var failing = CHECKS.filter(function (id) { return checks[id] !== 'ok'; });
    if (failing.length) {
      return red(failing.map(function (id) { return id + ': ' + checks[id]; }).join(', '), [], failing);
    }
    return { ok: true, reason: 'every check answered ok', missing: [], failing: [], checks: checks };
  }

  function red(reason, missing, failing) {
    return { ok: false, reason: reason, missing: missing || [], failing: failing || [], checks: null };
  }

  // The one decision the page makes. Green only when EVERY condition holds; a single failure is red, and the
  // reasons say which. Nothing here is a heuristic: each condition is a fact the page can check for itself.
  function verdict(input) {
    var i = input || {};
    var reasons = [];
    if (Number(i.status) !== 200) reasons.push('http ' + (i.status == null ? 'missing' : i.status));
    if (!i.body || typeof i.body !== 'object') reasons.push('the answer did not parse');
    else {
      var manifest = checkManifest(i.body, i.expected || {});
      if (!manifest.ok) reasons.push(manifest.reason);
      if (i.body.ok !== true) reasons.push('the server did not say ok');
    }
    // Staleness is the page's own knowledge: an answer from before the last deploy is not an answer about now.
    if (i.stale === true) reasons.push('the answer is stale');
    return { green: reasons.length === 0, reasons: reasons };
  }

  // The words the bar shows. Kept here, keyed by the page's language, so the default-red markup needs no data-i key
  // and the i18n audit test stays untouched.
  var TEXT = {
    // The amber covers two different facts and says which: a job that is due but has not run yet is nothing wrong,
    // a check that could not be read is something wrong with the beacon itself. One colour, two sentences - otherwise
    // the owner learns the amber means nothing, which is the same disease as a green bar he learns to ignore.
    en: { red: 'Health not confirmed', green: 'All checks passed', amber: 'Some checks could not run',
          amberGrace: 'A job is due but has not run yet', amberUnreadable: 'The health checks could not be read',
          unchecked: 'Health not checked yet' },
    ar: { red: 'الحالة غير مؤكدة', green: 'كل الفحوص سليمة', amber: 'بعض الفحوص لم تعمل',
          amberGrace: 'مهمة مستحقة لم تعمل بعد', amberUnreadable: 'تعذّرت قراءة الفحوص',
          unchecked: 'لم يُفحص بعد' }
  };

  // The bar is the owner's, and it starts hidden. It is revealed only when the server answers as the owner, and hidden
  // again on a 404 - so a buyer's page never shows it, not even for the length of a round trip.
  // The overlays (#dash, #pg, #adm) are padded by this, so a visible bar covers nothing and a hidden one costs nothing.
  function heightVar(doc, px) {
    try {
      var root = doc && doc.documentElement;
      if (root && root.style && root.style.setProperty) root.style.setProperty('--beacon-h', px + 'px');
    } catch (e) { /* a page that cannot take the variable simply has no padding */ }
  }
  function reveal(doc) {
    var el = doc && doc.getElementById ? doc.getElementById('beacon') : null;
    if (el && el.removeAttribute) el.removeAttribute('hidden');
    heightVar(doc, (el && el.offsetHeight) || 0);
    return el;
  }
  function conceal(doc) {
    var el = doc && doc.getElementById ? doc.getElementById('beacon') : null;
    if (el && el.setAttribute) el.setAttribute('hidden', '');
    heightVar(doc, 0);
    return el;
  }

  // Painting the bar. No framework, no innerHTML from anything that came off the wire: text only.
  function paint(doc, state, key) {
    var el = doc && doc.getElementById ? doc.getElementById('beacon') : null;
    if (!el) return false;
    var lang = String((doc.documentElement && doc.documentElement.lang) || 'en').slice(0, 2).toLowerCase();
    var words = TEXT[lang] || TEXT.en;
    el.setAttribute('data-state', state);
    var label = el.querySelector ? el.querySelector('.beacon-text') : null;
    if (label) label.textContent = words[key] || words.red;
    return true;
  }

  // The check itself. The bar is already red in the HTML; this only ever has the power to turn it green by proving
  // every condition in verdict(). No token means no check, and no check means the bar stays red and says so.
  function run(opts) {
    var o = opts || {};
    var doc = o.doc || (typeof document !== 'undefined' ? document : null);
    var win = o.win || (typeof window !== 'undefined' ? window : null);
    var fetchFn = o.fetch || (win && win.fetch ? win.fetch.bind(win) : null);
    var token = o.token != null ? o.token : (win && typeof win.ForsaleToken === 'function' ? win.ForsaleToken() : null);
    var nonce = o.nonce || (Math.random().toString(36).slice(2) + Date.now().toString(36));
    var expected = { schemaVersion: o.schemaVersion == null ? 1 : o.schemaVersion, nonce: nonce };

    if (!token) { conceal(doc); return Promise.resolve({ green: false, reasons: ['no session on this page'] }); }
    if (!fetchFn) { conceal(doc); return Promise.resolve({ green: false, reasons: ['no fetch'] }); }

    var url = '/api/health?beacon=1&nonce=' + encodeURIComponent(nonce);
    return Promise.resolve(fetchFn(url, { headers: { authorization: 'Bearer ' + token }, cache: 'no-store' }))
      .then(function (res) {
        return res.json().catch(function () { return null; }).then(function (body) { return { status: res.status, body: body }; });
      })
      .then(function (answer) {
        // Three answers say nothing about the system's health, so there is no bar to show for them: 404 is "not the
        // owner", 401 is a session that has expired (a buyer's page, or the owner's tab left open overnight), and 429
        // is the 60/min ceiling on this endpoint - which the owner trips himself while tapping around his console.
        // Painting a red stripe for any of those is a false alarm about our health, and a false alarm is how the one
        // that matters gets ignored.
        var quiet = Number(answer.status);
        if (quiet === 404 || quiet === 401 || quiet === 429) {
          conceal(doc);
          return { green: false, reasons: [quiet === 404 ? 'not the owner' : 'no reading: HTTP ' + quiet] };
        }
        reveal(doc);
        var v = verdict({ status: answer.status, body: answer.body, expected: expected, stale: false });
        if (v.green) { paint(doc, 'green', 'green'); return v; }
        // Amber is for a check that could not run - and only for that. A good-looking answer the page refused on its
        // own terms (a nonce that was not echoed, a schema version it does not know, a status that is not 200) is not
        // "could not read": it is an answer this page will not accept, and that is red.
        var checks = (answer.body && answer.body.checks) || null;
        // The page's own terms: a 200, the nonce echoed, the schema version it knows. checkManifest() is not the test
        // here - it calls any check that is not 'ok' a failure, and 'unknown' is exactly the case this branch is for.
        var ownTerms = Number(answer.status) === 200 && !!answer.body
          && (expected.nonce == null || String(answer.body.nonce || '') === String(expected.nonce))
          && (expected.schemaVersion == null || Number(answer.body.schema_version) === Number(expected.schemaVersion));
        var unknownOnly = ownTerms && checks &&
          Object.keys(checks).every(function (k) { return checks[k] !== 'fail'; });
        var reason = answer.body && answer.body.jobs_reason;
        var amberKey = reason === 'grace' ? 'amberGrace' : 'amberUnreadable';
        paint(doc, unknownOnly ? 'amber' : 'red', unknownOnly ? amberKey : 'red');
        return v;
      })
      .catch(function (e) {
        reveal(doc);
        paint(doc, 'red', 'red');
        return { green: false, reasons: ['the beacon could not be reached'] };
      });
  }

  // Wire it to the page: on load, when the tab becomes visible again, and on demand. No interval in the MVP.
  function start(win, doc) {
    var w = win || (typeof window !== 'undefined' ? window : null);
    var d = doc || (typeof document !== 'undefined' ? document : null);
    if (!w || !d || !d.getElementById || !d.getElementById('beacon')) return false;
    run({ win: w, doc: d });
    if (d.addEventListener) {
      d.addEventListener('visibilitychange', function () {
        if (d.visibilityState === 'visible') run({ win: w, doc: d });
      });
    }
    w.ForsaleBeaconCheck = function () { return run({ win: w, doc: d }); };
    // The page calls these where the token is born and where it dies. Arm asks; the server decides whether this viewer
    // is the owner, and the bar appears only when the answer is an owner's answer.
    w.ForsaleBeaconArm = function () { return run({ win: w, doc: d }); };
    // Signing out hides it: a signed-out page reading "All checks passed" is a claim about a session that no longer
    // exists, and a signed-out page showing a stripe is a stripe for a stranger.
    w.ForsaleBeaconDisarm = function () { conceal(d); paint(d, 'red', 'unchecked'); return true; };
    return true;
  }

  var api = { CHECKS: CHECKS, STATUSES: STATUSES, checkManifest: checkManifest, verdict: verdict, run: run, start: start, TEXT: TEXT };
  if (typeof window !== 'undefined' && window && typeof document !== 'undefined' && document) {
    // the script tag runs after the bar exists; if it does not, start() returns false and the bar stays red
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { start(); });
    else start();
  }
  return api;
}));
