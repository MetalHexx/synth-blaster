// SynthBlaster product page. Progressive only: the page reads fully without this file.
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

  // ---------- pause: one switch for everything that moves by itself (WCAG 2.2.2) ----------
  // Either pause button stops the engine diagram, the TV's channels and scan line, and the page's blinking dot and cursor.
  var pauseButtons = Array.prototype.slice.call(document.querySelectorAll('[data-monitor="pause"], [data-flow="pause"]'));
  var paused = false;
  var onResume = [];
  pauseButtons.forEach(function (button) {
    button.addEventListener('click', function () {
      paused = !paused;
      root.classList.toggle('is-paused', paused);
      pauseButtons.forEach(function (b) { b.setAttribute('aria-pressed', paused ? 'true' : 'false'); });
      if (!paused) onResume.splice(0).forEach(function (run) { run(); });
    });
  });

  /**
   * Watches a moving part. `hold(true)` is called while it should stand still: under a mouse, with keyboard focus
   * inside it (a pause button's own focus aside, or resuming would show nothing), off screen, in a hidden tab, or
   * under reduced motion. `first()` runs once, the first time `share` of it is on screen.
   */
  function watch(el, hover, hold, first, share) {
    var over = false;
    var focused = false;
    var seen = false;
    var visible = !('IntersectionObserver' in window);
    var settle = function () { hold(reduceMotion || over || focused || !visible || document.hidden); };

    // A tap or a click does not hold it: only a mouse resting on it, or the keyboard's focus.
    hover.addEventListener('pointerenter', function (e) {
      if (e.pointerType === 'mouse') { over = true; settle(); }
    });
    hover.addEventListener('pointerleave', function () { over = false; settle(); });
    el.addEventListener('focusin', function (e) {
      try { focused = e.target.matches(':focus-visible:not([aria-pressed])'); } catch (err) { focused = true; }
      settle();
    });
    el.addEventListener('focusout', function (e) {
      if (!el.contains(e.relatedTarget)) { focused = false; settle(); }
    });
    document.addEventListener('visibilitychange', settle);

    if (!visible) {
      new IntersectionObserver(function (entries) {
        visible = entries[0].intersectionRatio >= share;
        if (visible && !seen) {
          seen = true;
          first();
        }
        settle();
      }, { threshold: [0, share] }).observe(el);
    } else {
      first();
    }
    settle();
  }

  // ---------- the TV: a carousel of channels, the interface and then the video ----------
  // Hover, focus, off screen, a hidden tab, reduced motion and the pause button hold it. A picture loads when next.
  var stopTv = function () {};
  var monitor = document.querySelector('.monitor');
  if (monitor) {
    var ON = 420; // the CRT shrink and power-on, as in site.css
    var chans = Array.prototype.slice.call(monitor.querySelectorAll('.tv__ch'));
    var live = monitor.querySelector('.tv__channels');
    var num = monitor.querySelector('.tv__num');
    var controls = monitor.querySelector('.monitor__controls');
    var sprite = monitor.querySelector('.tv__sprite'); // the roll's channel
    var frames = parseInt(sprite.getAttribute('data-frames'), 10) || 1;
    var cur = 0;
    var frame = 0;
    var timer = 0;
    var osdTimer = 0;
    var busy = false;
    var idle = false;
    var stopped = false;
    sprite.style.setProperty('--frames', String(frames));

    var onRoll = function () { return chans[cur] === sprite; };
    var warm = function (i) { // an eager <img> loads while its channel is hidden
      var img = chans[i].querySelector('img[loading="lazy"]');
      if (img) img.loading = 'eager';
    };
    var setFrame = function (f) {
      frame = f;
      sprite.style.setProperty('--frame', String(f));
    };
    var osd = function () { // the channel number shows for a moment, as on an old set
      monitor.classList.add('osd-on');
      clearTimeout(osdTimer);
      osdTimer = setTimeout(function () { monitor.classList.remove('osd-on'); }, 2000);
    };
    var show = function (i) {
      chans[cur].hidden = true;
      chans[i].hidden = false;
      cur = i;
      setFrame(0);
      num.textContent = '0' + (i + 1);
      warm((i + 1) % chans.length);
      osd();
    };
    var open = function () { // the picture opens from the beam, then the clock restarts
      monitor.classList.remove('is-dark');
      monitor.classList.add('is-on');
      setTimeout(function () { monitor.classList.remove('is-on'); busy = false; schedule(); }, ON);
    };
    var change = function (step, byHand) {
      if (busy || stopped) return;
      var next = (cur + step + chans.length) % chans.length;
      live.setAttribute('aria-live', byHand ? 'polite' : 'off');
      warm(next);
      if (reduceMotion) { show(next); return; }
      busy = true;
      monitor.classList.add('is-off');
      setTimeout(function () {
        show(next);
        monitor.classList.remove('is-off');
        monitor.classList.add('is-dark');
        setTimeout(open, 120);
      }, ON);
    };
    var tick = function () {
      timer = 0;
      if (onRoll() && frame < frames - 1) {
        setFrame(frame + 1);
        schedule();
      } else {
        change(1, false);
      }
    };
    // (Re)start the clock: a roll steps every 1.6 s, a still channel stays 4.5 s.
    var schedule = function () {
      clearTimeout(timer);
      timer = 0;
      if (!busy && !paused && !stopped && !idle) timer = setTimeout(tick, onRoll() ? 1600 : 4500);
    };

    controls.hidden = false;
    // Reduced motion: channels still change by hand, but nothing moves on its own, so no pause button.
    if (reduceMotion) controls.querySelector('[data-monitor="pause"]').remove();
    controls.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-monitor]');
      var what = btn && btn.getAttribute('data-monitor');
      if (what === 'prev' || what === 'next') change(what === 'next' ? 1 : -1, true);
    });
    pauseButtons.forEach(function (b) { b.addEventListener('click', schedule); });

    if (!reduceMotion && 'IntersectionObserver' in window) monitor.classList.add('is-dark');
    watch(monitor, monitor, function (still) {
      monitor.classList.toggle('is-still', still);
      idle = still;
      schedule();
    }, function () {
      warm(1);
      osd();
      if (reduceMotion) return;
      busy = true;
      setTimeout(open, 250);
    }, 0.3);

    stopTv = function () { // the TV stays on the video from now on
      stopped = true;
      clearTimeout(timer);
      monitor.classList.remove('osd-on');
    };
  }

  // ---------- the engine diagram: its loop starts the first time it is on screen ----------
  // Without this class (no JS, reduced motion) it is a still picture of the engine with every voice playing.
  var flow = document.querySelector('.flow');
  if (flow && !reduceMotion) {
    var flowPause = flow.querySelector('[data-flow="pause"]');
    if (flowPause) flowPause.hidden = false;
    var stage = flow.querySelector('.flow__stage');
    var start = function () { flow.classList.add('is-live'); };
    // The single-column figure is taller than a short screen, so a small share of it counts as seen.
    watch(flow, stage, function (still) { flow.classList.toggle('is-held', still); }, function () {
      // Paused before it was ever seen: it stays the full still picture, not the loop's empty first frame.
      if (paused) onResume.push(start);
      else start();
    }, 0.15);
  }

  // ---------- video facade: nothing loads from YouTube until play ----------
  var ID_RE = /^[A-Za-z0-9_-]{11}$/;
  var slot = document.querySelector('.video[data-video-id]');
  if (slot) {
    var id = slot.getAttribute('data-video-id') || '';
    var img = slot.querySelector('img');
    if (ID_RE.test(id) && img) {
      var title = slot.getAttribute('data-video-title') || 'SynthBlaster video';
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'video__poster';
      btn.setAttribute('aria-label', 'Play video: ' + title);
      img.alt = '';
      var play = document.createElement('span');
      play.className = 'video__play';
      play.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true" shape-rendering="crispEdges"><path fill="currentColor" d="M3 1h2v1h2v1h2v1h2v1h2v1h2v1h1v4h-1v1h-2v1h-2v1H9v1H7v1H5v1H3z"/></svg>';
      btn.appendChild(img);
      btn.appendChild(play);
      btn.addEventListener('click', function () {
        var frame = document.createElement('iframe');
        frame.src = 'https://www.youtube-nocookie.com/embed/' + id + '?autoplay=1&rel=0&cc_load_policy=1';
        frame.title = title;
        frame.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
        frame.referrerPolicy = 'strict-origin-when-cross-origin';
        stopTv();
        if (monitor) monitor.classList.add('is-playing');
        slot.replaceChildren(frame);
        frame.focus();
      });
      slot.replaceChildren(btn);
    }
  }
})();
