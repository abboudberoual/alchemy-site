/*
 * T-050: wires feedback.html / avis.html. Reads the optional file in the browser, refuses card
 * numbers, posts one row to Supabase REST (insert-only). No third-party scripts, no data in the
 * URL, nothing stored in the browser. Messages come from data-* attributes on the form so both
 * languages share this file.
 */
(function () {
  "use strict";
  var form = document.getElementById("fb");
  if (!form) return;
  var cfg = window.ALCHEMY_FEEDBACK_CONFIG || {};
  var F = window.AlchemyFeedback;
  var status = document.getElementById("status");
  var button = form.querySelector("button[type=submit]");
  var lang = document.documentElement.lang === "fr" ? "fr" : "en";

  function say(key, ok) {
    status.textContent = form.dataset[key] || "";
    status.className = ok ? "status ok" : "status err";
  }

  function readFile(file) {
    return new Promise(function (resolve, reject) {
      if (!file) return resolve(null);
      if (file.size > F.MAX_FILE_BYTES) return reject(new F.SanitizeError("too-large"));
      var r = new FileReader();
      r.onload = function () {
        try {
          resolve(F.sanitizeLogFile(String(r.result), file.size));
        } catch (e) {
          reject(e);
        }
      };
      r.onerror = function () {
        reject(new F.SanitizeError("bad-json"));
      };
      r.readAsText(file);
    });
  }

  var MESSAGES = {
    "card-number": "msgCard",
    "too-large": "msgLarge",
    "not-a-log": "msgFile",
    "bad-json": "msgFile",
    invalid: "msgInvalid",
  };

  form.addEventListener("submit", function (ev) {
    ev.preventDefault();
    if (form.elements.website.value) return say("msgThanks", true); // honeypot: pretend success
    if (!cfg.url || !cfg.key || cfg.url.indexOf("{{") === 0) return say("msgOffline", false);
    button.disabled = true;
    say("msgSending", true);
    var fileInput = form.elements.file;
    readFile(fileInput.files && fileInput.files[0])
      .then(function (log) {
        var row = F.buildRow({
          lang: lang,
          store: form.elements.store.value,
          outcome: form.elements.outcome.value,
          note: form.elements.note.value,
          email: form.elements.email.value,
          log: log,
          ua: navigator.userAgent,
        });
        return fetch(cfg.url.replace(/\/$/, "") + "/rest/v1/feedback", {
          method: "POST",
          headers: {
            apikey: cfg.key,
            "Content-Type": "application/json",
            Prefer: "return=minimal",
          },
          body: JSON.stringify(row),
          credentials: "omit",
          referrerPolicy: "no-referrer",
        });
      })
      .then(function (res) {
        if (!res.ok) throw new Error("http " + res.status);
        form.reset();
        say("msgThanks", true);
      })
      .catch(function (e) {
        say((e && MESSAGES[e.code]) || "msgError", false);
      })
      .then(function () {
        button.disabled = false;
      });
  });
})();
