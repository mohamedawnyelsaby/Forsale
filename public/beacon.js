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

  return { CHECKS: CHECKS, STATUSES: STATUSES, checkManifest: checkManifest };
}));
