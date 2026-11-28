// SYNTH-BLASTER product page. Progressive only: the page reads fully without this file.
(function () {
  'use strict';

  var root = document.documentElement;
  root.classList.add('js');

  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- scroll reveal (below-the-fold elements only, so nothing flashes) ----------
  var revealEls = Array.prototype.slice.call(document.querySelectorAll('[data-reveal]'));
  if (!reduceMotion && 'IntersectionObserver' in window) {
    var vh = window.innerHeight || 800;
    var pending = revealEls.filter(function (el) {
      return el.getBoundingClientRect().top > vh;
    });
    pending.forEach(function (el) { el.classList.add('is-pending'); });
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        var el = entry.target;
        el.classList.remove('is-pending');
        if (el.classList.contains('card')) el.classList.add('is-on');
        io.unobserve(el);
      });
    }, { rootMargin: '0px 0px -24px 0px', threshold: 0 });
    pending.forEach(function (el) { io.observe(el); });
  }

  // ---------- card glow that follows the cursor ----------
  var cards = document.querySelectorAll('[data-glow]');
  Array.prototype.forEach.call(cards, function (card) {
    card.addEventListener('pointermove', function (e) {
      var r = card.getBoundingClientRect();
      card.style.setProperty('--mx', (e.clientX - r.left) + 'px');
      card.style.setProperty('--my', (e.clientY - r.top) + 'px');
    });
    card.addEventListener('pointerleave', function () {
      card.style.removeProperty('--mx');
      card.style.removeProperty('--my');
    });
  });

  // ---------- the monitor: it powers on when it scrolls into view, and holds still ----------
  // The blinking cursor and the scan line stop on hover, on keyboard focus, off screen, in a hidden tab and under
  // reduced motion. The pause button stops them, and the page's other blinking dot and cursor, for good (WCAG 2.2.2).
  var monitor = document.querySelector('.monitor');
  if (monitor) {
    var controls = monitor.querySelector('.monitor__controls');
    var pauseBtn = monitor.querySelector('[data-monitor="pause"]');
    var ON = 420; // the CRT power-on, matching site.css
    var paused = false;
    var hover = false;
    var focused = false;
    var seen = false;
    var visible = !('IntersectionObserver' in window);

    var settle = function () {
      var still = reduceMotion || paused || hover || focused || !visible || document.hidden;
      monitor.classList.toggle('is-still', still);
    };

    if (controls) controls.hidden = reduceMotion;
    if (pauseBtn) {
      pauseBtn.addEventListener('click', function () {
        paused = !paused;
        pauseBtn.setAttribute('aria-pressed', paused ? 'true' : 'false');
        root.classList.toggle('is-paused', paused);
        settle();
      });
    }

    // A mouse over the monitor, or keyboard focus on its button, holds it. A tap or a click does not.
    monitor.addEventListener('pointerenter', function (e) {
      if (e.pointerType === 'mouse') { hover = true; settle(); }
    });
    monitor.addEventListener('pointerleave', function () { hover = false; settle(); });
    monitor.addEventListener('focusin', function (e) {
      try { focused = e.target.matches(':focus-visible'); } catch (err) { focused = true; }
      settle();
    });
    monitor.addEventListener('focusout', function (e) {
      if (!monitor.contains(e.relatedTarget)) { focused = false; settle(); }
    });
    document.addEventListener('visibilitychange', settle);

    if (!visible) {
      // Dark until the monitor is on screen, then it switches on.
      if (!reduceMotion) monitor.classList.add('is-dark');
      new IntersectionObserver(function (entries) {
        visible = entries[0].intersectionRatio >= 0.3;
        if (visible && !seen) {
          seen = true;
          if (!reduceMotion) {
            setTimeout(function () {
              monitor.classList.remove('is-dark');
              monitor.classList.add('is-on');
              setTimeout(function () { monitor.classList.remove('is-on'); }, ON);
            }, 250);
          }
        }
        settle();
      }, { threshold: [0, 0.3] }).observe(monitor);
    }
    settle();
  }
})();
