/*
 * T-050: the feedback page's in-browser checks. Pure functions, no DOM, no network — the page
 * (feedback-form.js) and the vitest suite (apps/extension/test/feedback-page.test.ts) use the
 * same code. Exposed as globalThis.AlchemyFeedback.
 *
 * Rules:
 *  - the optional file is the extension's T-030 export ({kind:"alchemy-beta-feedback", entries});
 *    only the log fields below survive (no ids, no structure reports, nothing unknown);
 *  - ANY value with a card-number-like run refuses the whole submission. T-059: after NFKC
 *    normalisation, 13+ digits with up to 3 non-alphanumeric characters between any two (spaces,
 *    NBSP, dots, slashes, underscores, " - ") — the same pattern as the database constraint
 *    feedback_no_card_numbers and services/api (core.CARD_NUMBER);
 *  - size limits match services/feedback/schema.sql.
 */
(function (root) {
  "use strict";

  var MAX_FILE_BYTES = 64 * 1024;
  var MAX_LOG_BYTES = 65536;
  var MAX_NOTE = 1000;
  var MAX_STORE = 200;
  var MAX_EMAIL = 254;
  var MAX_UA = 300;
  var MAX_ENTRIES = 500;
  // Same as the Postgres CHECK: '[0-9]([^0-9A-Za-z]{0,3}[0-9]){12,}' on normalize(x, NFKC).
  var CARD_RUN = /[0-9](?:[^0-9A-Za-z]{0,3}[0-9]){12,}/;
  function nfkc(s) {
    return typeof s.normalize === "function" ? s.normalize("NFKC") : s;
  }
  var OUTCOMES = ["filled", "wrong-card", "didnt-fill", "no-popup", "other"];
  var ENTRY_FIELDS = [
    "date",
    "site",
    "category",
    "product",
    "amountBand",
    "currency",
    "outcome",
    "feedback",
  ];
  var FIELD_OUTCOMES = ["filled", "failed", "selected", "not-selected"];
  var OUTCOME_KEYS = ["number", "exp", "expMonth", "expYear", "name", "saved-card"];
  var FEEDBACK = ["right", "wrong-category", "prefer-another", "didnt-fill"];
  var BANDS = ["<25", "<100", "<500", "500+"];

  function SanitizeError(code) {
    this.name = "SanitizeError";
    this.code = code; // "card-number" | "too-large" | "not-a-log" | "bad-json" | "invalid"
    this.message = code;
  }
  SanitizeError.prototype = Object.create(Error.prototype);

  function hasCardRun(value) {
    var found = false;
    (function walk(v) {
      if (found) return;
      if (typeof v === "string" || typeof v === "number") {
        if (CARD_RUN.test(nfkc(String(v)))) found = true;
      } else if (Array.isArray(v)) {
        v.forEach(walk);
      } else if (v && typeof v === "object") {
        Object.keys(v).forEach(function (k) {
          if (CARD_RUN.test(nfkc(k))) found = true;
          walk(v[k]);
        });
      }
    })(value);
    return found;
  }

  function pick(re, v, max) {
    return typeof v === "string" && v.length <= max && re.test(v) ? v : null;
  }

  function cleanEntry(e) {
    if (!e || typeof e !== "object") return null;
    var outcome = {};
    if (e.outcome && typeof e.outcome === "object") {
      Object.keys(e.outcome).forEach(function (k) {
        if (OUTCOME_KEYS.indexOf(k) >= 0 && FIELD_OUTCOMES.indexOf(e.outcome[k]) >= 0) {
          outcome[k] = e.outcome[k];
        }
      });
    }
    var out = {
      date: pick(/^\d{4}-\d{2}-\d{2}$/, e.date, 10),
      site: pick(/^[a-z0-9.-]+$/i, e.site, 253),
      category: pick(/^[a-z*-]+$/, e.category, 40),
      product: pick(/^[a-z0-9-]+$/, e.product, 80),
      amountBand: BANDS.indexOf(e.amountBand) >= 0 ? e.amountBand : null,
      currency: pick(/^[A-Z]{3}$/, e.currency, 3),
      outcome: outcome,
      feedback: FEEDBACK.indexOf(e.feedback) >= 0 ? e.feedback : null,
    };
    if (out.site) out.site = out.site.toLowerCase();
    return out;
  }

  /**
   * Read the tester's file (its text) and return the log to store, or throw SanitizeError.
   * `bytes` is the file's size as the browser reports it.
   */
  function sanitizeLogFile(text, bytes) {
    if (typeof bytes === "number" && bytes > MAX_FILE_BYTES) throw new SanitizeError("too-large");
    if (typeof text !== "string") throw new SanitizeError("not-a-log");
    if (text.length > MAX_FILE_BYTES) throw new SanitizeError("too-large");
    var doc;
    try {
      doc = JSON.parse(text);
    } catch (_e) {
      throw new SanitizeError("bad-json");
    }
    // Refuse the whole submission if anything in the file looks like a card number — even in
    // fields we would drop, so the tester learns their file is not what the extension wrote.
    if (hasCardRun(doc)) throw new SanitizeError("card-number");
    if (!doc || doc.kind !== "alchemy-beta-feedback" || !Array.isArray(doc.entries)) {
      throw new SanitizeError("not-a-log");
    }
    var log = {
      kind: "alchemy-beta-feedback",
      version: typeof doc.version === "number" ? doc.version : null,
      exportedAt: pick(/^[0-9T:.\-Z+]+$/, doc.exportedAt, 40),
      entries: doc.entries.slice(-MAX_ENTRIES).map(cleanEntry).filter(Boolean),
    };
    if (byteLength(JSON.stringify(log)) > MAX_LOG_BYTES) throw new SanitizeError("too-large");
    return log;
  }

  function byteLength(s) {
    return typeof TextEncoder !== "undefined"
      ? new TextEncoder().encode(s).length
      : unescape(encodeURIComponent(s)).length;
  }

  function trimOrNull(v, max) {
    if (typeof v !== "string") return null;
    var t = v.trim();
    if (!t) return null;
    if (t.length > max) throw new SanitizeError("invalid");
    return t;
  }

  /** Build the row for POST /rest/v1/feedback, or throw SanitizeError. */
  function buildRow(input) {
    var lang = input.lang === "fr" ? "fr" : "en";
    if (OUTCOMES.indexOf(input.outcome) < 0) throw new SanitizeError("invalid");
    var email = trimOrNull(input.email, MAX_EMAIL);
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new SanitizeError("invalid");
    var row = {
      lang: lang,
      store: trimOrNull(input.store, MAX_STORE),
      outcome: input.outcome,
      note: trimOrNull(input.note, MAX_NOTE),
      email: email,
      log: input.log || null,
      ua: typeof input.ua === "string" ? input.ua.slice(0, MAX_UA) : null,
    };
    // The browser's own user-agent is ours to drop, not the tester's to fix.
    if (row.ua && hasCardRun(row.ua)) row.ua = null;
    if (hasCardRun([row.store, row.note, row.email, row.log, row.ua])) {
      throw new SanitizeError("card-number");
    }
    return row;
  }

  root.AlchemyFeedback = {
    OUTCOMES: OUTCOMES,
    ENTRY_FIELDS: ENTRY_FIELDS,
    MAX_FILE_BYTES: MAX_FILE_BYTES,
    MAX_NOTE: MAX_NOTE,
    SanitizeError: SanitizeError,
    hasCardRun: hasCardRun,
    sanitizeLogFile: sanitizeLogFile,
    buildRow: buildRow,
  };
})(typeof globalThis !== "undefined" ? globalThis : this);
