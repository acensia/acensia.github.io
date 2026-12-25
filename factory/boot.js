/* Chooses how much of the 3D factory to run, and loads it only when it is wanted.
   Levels: full, lite, off. At "off" three.js is never downloaded and the page falls back to the
   2D Research interests scene. The visitor's own choice (the FX switch at the top of the page)
   is remembered; without one the level is picked from what the device says about itself.
   ?fx=full|lite|off in the address overrides both, for testing. */
(function () {
  'use strict';
  var KEY = 'fx-level', LEVELS = ['full', 'lite', 'off'];
  var here = document.currentScript ? document.currentScript.src : '';

  function saved() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
  function guess() {
    var nav = navigator, conn = nav.connection || {};
    if (conn.saveData || window.matchMedia('(prefers-reduced-data: reduce)').matches) return 'off';
    if (window.innerWidth < 900 || window.matchMedia('(pointer: coarse)').matches) return 'lite';
    if ((nav.hardwareConcurrency && nav.hardwareConcurrency <= 4) || (nav.deviceMemory && nav.deviceMemory <= 4)) return 'lite';
    return 'full';
  }
  function valid(v) { return LEVELS.indexOf(v) >= 0 ? v : null; }

  var asked = null;
  try { asked = valid(new URLSearchParams(window.location.search).get('fx')); } catch (e) { /* no query string here */ }
  var fx = window.__fx = { level: asked || valid(saved()) || guess(), loaded: false, guessed: !asked && !valid(saved()) };
  var buttons = Array.prototype.slice.call(document.querySelectorAll('.fx-switch [data-fx]'));

  function show() {
    document.documentElement.setAttribute('data-fx', fx.level);
    buttons.forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-fx') === fx.level ? 'true' : 'false'); });
  }
  function load() {
    if (fx.loaded || fx.level === 'off') return;
    fx.loaded = true;
    import(new URL('main.js', here || window.location.href).href).catch(function () { fx.loaded = false; });
  }
  // The overlay found the machine too slow and stepped down by itself: show it, do not remember it.
  fx.note = function (level) { fx.level = level; show(); };
  fx.set = function (level) {
    if (!valid(level) || level === fx.level) return;
    fx.level = level; fx.guessed = false;
    try { localStorage.setItem(KEY, level); } catch (e) { /* private mode: the choice lasts for this visit */ }
    show();
    window.dispatchEvent(new Event('fx:level'));
    if (fx.loaded && level !== 'off' && !window.__factory3d && window.__fxStart) window.__fxStart();
    load();
  };

  buttons.forEach(function (b) { b.addEventListener('click', function () { fx.set(b.getAttribute('data-fx')); }); });
  show();
  load();
})();
