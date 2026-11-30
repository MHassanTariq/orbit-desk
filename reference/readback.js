/* Dump every answer currently sitting on the form, in full, so a filled
   application can be read and checked before it is submitted.

   probe-json.js truncates values to 60 chars because the resolver only needs
   the shape of the form. Reading an application needs the opposite: the whole
   text of every essay answer, the option actually selected, and the names of
   the files attached. Selection state lives in three different places
   depending on the engine -- a checked radio, a react-select
   .select__single-value, or an Ashby button with aria-pressed -- so all three
   are read. */
(function () {
  var norm = function (s) { return (s || "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim(); };
  var out = [];

  function ownLabel(el) {
    if (el.id) {
      var l = document.getElementById(el.id + "-label") ||
              document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
      if (l) return norm(l.textContent);
    }
    var p = el.closest("label");
    if (p) return norm(p.textContent);
    return norm(el.value);
  }

  function stem(el) {
    var fs = el.closest("fieldset");
    if (fs) {
      var lg = fs.querySelector("legend");
      if (lg && norm(lg.textContent)) return norm(lg.textContent).slice(0, 200);
    }
    if (el.id) {
      var l = document.getElementById(el.id + "-label") ||
              document.querySelector('label[for="' + CSS.escape(el.id) + '"]');
      if (l) return norm(l.textContent).slice(0, 200);
    }
    var w = el.closest("[class*=question],[class*=field],.form-group,li");
    var t = w ? norm(w.innerText) : "";
    if (!t || t.length > 400) return (el.name || el.id || el.type);
    return t.slice(0, 200);
  }

  var radioDone = {};
  document.querySelectorAll("input,textarea,select").forEach(function (el) {
    if (el.type === "hidden" || el.disabled) return;
    if (el.offsetParent === null && el.type !== "file") return;
    var tag = el.tagName.toLowerCase();
    var type = tag === "select" ? "select" : tag === "textarea" ? "textarea" : (el.type || "text");
    var req = !!(el.required || el.getAttribute("aria-required") === "true");

    if (type === "radio") {
      if (!el.name || radioDone[el.name]) return;
      radioDone[el.name] = true;
      var on = document.querySelector('input[type=radio][name="' + el.name + '"]:checked');
      out.push({ q: stem(el), kind: "radio", req: req, a: on ? ownLabel(on) : null });
      return;
    }
    if (type === "checkbox") {
      out.push({ q: stem(el), kind: "checkbox", req: req,
                 a: el.checked ? (ownLabel(el) || "checked") : null });
      return;
    }
    if (type === "file") {
      var names = [];
      if (el.files) Array.prototype.forEach.call(el.files, function (f) { names.push(f.name); });
      out.push({ q: stem(el), kind: "file", req: req, a: names.join(", ") || null });
      return;
    }
    if (type === "select") {
      var o = el.options[el.selectedIndex];
      var txt = o ? norm(o.textContent) : "";
      out.push({ q: stem(el), kind: "select", req: req,
                 a: /^(please\s+)?select\b/i.test(txt) || !txt ? null : txt });
      return;
    }

    var isCombo = (el.className && /requiredInput|select__input/.test(el.className)) ||
                  el.getAttribute("role") === "combobox" ||
                  el.getAttribute("aria-autocomplete") === "list";
    if (isCombo) {
      if (!el.id && !el.name) return;
      var shell = el.closest(".select-shell,[class*=select-shell],[class*=control]");
      var picked = shell && shell.querySelector(".select__single-value,[class*=singleValue]");
      var a = picked ? norm(picked.textContent) : null;
      if (!a && shell) {
        /* react-select without a single-value node announces the choice to
           screen readers instead. */
        var sr = shell.parentNode && shell.parentNode.innerText || "";
        var m = /option (.+?),? selected/i.exec(sr);
        if (m) a = norm(m[1]);
      }
      if (!a && el.value) a = norm(el.value);
      out.push({ q: stem(el), kind: "combo", req: req, a: a });
      return;
    }
    out.push({ q: stem(el), kind: type, req: req, a: norm(el.value) || null });
  });

  document.querySelectorAll(".ashby-application-form-input-yesno").forEach(function (g) {
    var w = g.closest("[class*=field],[class*=question]");
    var on = g.querySelector('button[aria-pressed="true"]');
    out.push({
      q: norm((w ? w.innerText : g.innerText) || "").replace(/\s*\bYes\s+No\b\s*$/i, "").slice(0, 200),
      kind: "yesno", req: /\*/.test(w ? w.innerText : ""),
      a: on ? norm(on.getAttribute("data-option") || on.innerText) : null,
    });
  });

  /* A successful attach removes the file input from the DOM on Greenhouse, so
     the filename in the page text is the only evidence left. */
  var files = [];
  (norm(document.body.innerText).match(/[\w ,.'()-]+\.(?:pdf|docx?)\b/gi) || []).forEach(function (f) {
    if (files.indexOf(f) < 0) files.push(norm(f));
  });

  return JSON.stringify({ url: location.href, answers: out, filesSeen: files,
    captcha: !!document.querySelector('.g-recaptcha,iframe[src*="recaptcha"],[data-sitekey],iframe[src*="hcaptcha"]') });
})();
