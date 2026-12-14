/* ──────────────────────────────────────────────────────────────────
   SAGCO IMS — shared EN/AR language switch (Issam, voice, 2026-12-14)

   Starting point: the shop-floor Routine Checklists pages (Hub, then
   the mobile list, then down into whichever page it opens). Desktop
   pages are untouched for now.

   What this file gives every page that loads it:
     - window.I18N.init(dict)   register this page's own text, once
     - window.I18N.t(key)       look up one string in the current language
     - window.I18N.lang         'en' or 'ar', current language
     - window.I18N.set(lang)    switch language, re-render, persist
     - window.I18N.mountToggle(el)  draw the EN/عربي pill into el

   Design decisions (flag any of these to Issam if he wants it
   different):
     - The switch is PER-DEVICE, not per-page: it's saved in
       localStorage under 'sagco_lang' and carries forward to the next
       page, same as IMS_AUTH's own session. A phone that picked
       Arabic on the Hub opens the next page already in Arabic.
     - DATA STAYS IN ENGLISH. Unit codes, location names, officer
       entries, dropdown values written to the sheet are untouched —
       only the screen's own labels, headings and static copy switch.
       (Raised with Issam on the call; treating silence as acceptance
       since it's the standard approach — flag if that's wrong.)
     - Arabic flips the page right-to-left via <html dir="rtl">. Most
       of this portal's layout is CSS flexbox, which mirrors itself
       automatically under dir="rtl" — no per-page CSS rewrite needed
       for the common case. A page with something that must NOT mirror
       (a left-to-right code, a QR image) should wrap it in a span
       with dir="ltr" explicitly.
     - No dedicated Arabic web font yet — system-ui/Segoe UI (already
       the portal's font stack) renders Arabic acceptably on iOS/
       Android/Windows out of the box. A proper Arabic typeface is an
       easy follow-up if the training feedback asks for it.
     - A key missing from the 'ar' dictionary silently falls back to
       'en' rather than showing a blank or the raw key — so a
       half-translated page never looks broken, just partly English.
   ────────────────────────────────────────────────────────────────── */
(function(){
  var STORAGE_KEY = 'sagco_lang';
  var pageDict = { en: {}, ar: {} };
  var onChangeCbs = [];

  function readStoredLang(){
    try {
      var v = window.localStorage.getItem(STORAGE_KEY);
      return (v === 'ar') ? 'ar' : 'en';
    } catch (e) { return 'en'; }
  }
  function storeLang(lang){
    try { window.localStorage.setItem(STORAGE_KEY, lang); } catch (e) { /* best-effort only */ }
  }

  var state = { lang: readStoredLang() };

  function applyDirAttrs(){
    var html = document.documentElement;
    html.setAttribute('lang', state.lang);
    html.setAttribute('dir', state.lang === 'ar' ? 'rtl' : 'ltr');
  }

  function t(key){
    var langTable = pageDict[state.lang] || {};
    if (Object.prototype.hasOwnProperty.call(langTable, key)) return langTable[key];
    var enTable = pageDict.en || {};
    if (Object.prototype.hasOwnProperty.call(enTable, key)) return enTable[key]; // fallback, never a blank or raw key
    return key;
  }

  function set(lang){
    if (lang !== 'en' && lang !== 'ar') return;
    state.lang = lang;
    storeLang(lang);
    applyDirAttrs();
    onChangeCbs.forEach(function(cb){ try { cb(lang); } catch(e){ /* one bad callback shouldn't break the others */ } });
  }

  function init(dict, onChange){
    // dict shape: { en: {key:text,...}, ar: {key:text,...} } — merged
    // into whatever this page already registered, so a page can call
    // init() more than once (e.g. a shared section plus a per-type one).
    if (dict){
      if (dict.en) for (var k in dict.en) pageDict.en[k] = dict.en[k];
      if (dict.ar) for (var k2 in dict.ar) pageDict.ar[k2] = dict.ar[k2];
    }
    if (onChange) onChangeCbs.push(onChange);
    applyDirAttrs();
  }

  function mountToggle(el){
    if (!el) return;
    function render(){
      el.innerHTML =
        '<button type="button" class="i18n-pill-btn' + (state.lang==='en'?' i18n-pill-active':'') + '" data-lang="en">EN</button>' +
        '<button type="button" class="i18n-pill-btn' + (state.lang==='ar'?' i18n-pill-active':'') + '" data-lang="ar">عربي</button>';
      el.className = (el.className || '').replace(/\bi18n-pill\b/,'').trim() + ' i18n-pill';
      Array.prototype.forEach.call(el.querySelectorAll('[data-lang]'), function(btn){
        btn.onclick = function(){ set(btn.getAttribute('data-lang')); render(); };
      });
    }
    render();
    onChangeCbs.push(function(){ render(); });
  }

  // Minimal built-in styling for the toggle so a page needs no CSS of
  // its own to use it — a page with its own look can still override
  // via its own .i18n-pill / .i18n-pill-btn rules (loaded after this).
  var style = document.createElement('style');
  style.textContent =
    '.i18n-pill{display:inline-flex;border:1px solid rgba(201,168,76,.35);border-radius:7px;overflow:hidden}' +
    '.i18n-pill-btn{background:none;border:none;color:rgba(255,255,255,.55);font-size:11px;font-weight:700;' +
      'padding:5px 10px;cursor:pointer;font-family:inherit}' +
    '.i18n-pill-btn.i18n-pill-active{background:rgba(201,168,76,.18);color:#E8C97A}';
  document.head.appendChild(style);

  applyDirAttrs();

  window.I18N = { init: init, t: t, set: set, mountToggle: mountToggle, get lang(){ return state.lang; } };
})();
