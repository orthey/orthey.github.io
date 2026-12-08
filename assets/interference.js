/*
 * Background animation of a double-slit experiment.
 *
 * Wave mode (default): a plane wave hits a barrier with two slits, the two
 * circular waves leaving the slits interfere, and the time-averaged intensity
 * shows up as fringes on a detection screen at the far edge. It is drawn
 * faintly on a low-resolution canvas that the browser scales up.
 *
 * Observe mode (the eye button in the header): the page content is hidden,
 * the waves fade away and single particles are fired one at a time. Each one
 * goes through a definite slit (a detector at the slit clicks), leaves a faint
 * trajectory, and lands as a dot. With which-path information the dots pile up
 * in two plain bands, with no fringes.
 *
 * Desktop only: nothing runs on screens 800px wide or less (the site's
 * mobile breakpoint), and it stops if a window is narrowed to that size.
 *
 * Still frames when the visitor prefers reduced motion; paused while the tab
 * is hidden. No libraries, so it also works from a local file.
 */
(function () {
  "use strict";

  var root = document.documentElement;
  var body = document.body;
  var motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  var desktop = window.matchMedia("(min-width: 801px)");
  if (!desktop.matches) return;

  var waveCanvas = document.createElement("canvas");
  if (!waveCanvas.getContext) return;
  var wctx = waveCanvas.getContext("2d");
  if (!wctx) return;
  var partCanvas = document.createElement("canvas");
  var pctx = partCanvas.getContext("2d");

  waveCanvas.className = "interference-bg";
  partCanvas.className = "interference-bg particles-bg";
  waveCanvas.setAttribute("aria-hidden", "true");
  partCanvas.setAttribute("aria-hidden", "true");
  body.insertBefore(partCanvas, body.firstChild);
  body.insertBefore(waveCanvas, body.firstChild);

  var CELL = 4;          // CSS pixels per computed wave sample
  var MAX_WAVELENGTH = 46; // CSS pixels; narrower screens use a shorter one
  var PERIOD = 5;        // seconds per wave cycle
  var FPS = 24;

  var W = 0, H = 0, dpr = 1, cols = 0, rows = 0, image = null;
  var color = [24, 92, 181], dark = false;
  var observing = false;
  var start = performance.now(), lastWave = 0, raf = null;

  /* ---------- geometry shared by both modes ---------- */

  // Coordinates along the beam ("u", away from the source) and across it
  // ("v"). Landscape: beam runs left to right. Portrait: top to bottom.
  var geo = {};
  function layout(seconds) {
    var portrait = H > W * 1.1;
    var along = portrait ? H : W, across = portrait ? W : H;
    var drift = seconds / 45;
    geo.portrait = portrait;
    geo.along = along;
    geo.across = across;
    geo.barrier = portrait ? Math.max(150, along * 0.2) : Math.max(36, along * 0.07);
    geo.screen = along - Math.max(14, along * 0.018);
    geo.center = across * (portrait ? 0.5 : 0.45) + across * 0.06 * Math.sin(drift * 0.7);
    // Scale the wavelength with the screen so phones still show fringes.
    var lam = Math.min(MAX_WAVELENGTH, Math.max(24, across / 14));
    geo.lambda = lam;
    geo.sep = lam * (10 + 0.3 * Math.sin(drift));  // slit separation d
    geo.slitWidth = lam * 1.5;                      // slit width w (d/w stays in 6.5..6.9, no missing orders)
    geo.slitHalf = geo.slitWidth / 2;
    geo.r0 = along / 4;
  }

  // Amplitude radiated by one slit, at distance r and angle sin(theta) = dv / r
  // from its centre: Fraunhofer single-slit factor sinc(pi w sin(theta) / lambda),
  // Kirchhoff obliquity (1 + cos(theta)) / 2, and the 1/sqrt(r) fall-off of a
  // wave in two dimensions (softened by r0 near the slit so it stays visible).
  function slitAmp(du, dv, r) {
    if (r < 1e-6) return 1;
    var beta = Math.PI * geo.slitWidth * (dv / r) / geo.lambda;
    var sinc = Math.abs(beta) < 1e-6 ? 1 : Math.sin(beta) / beta;
    return sinc * 0.5 * (1 + du / r) / Math.sqrt(1 + r / geo.r0);
  }
  function toXY(u, v) {
    return geo.portrait ? [v, u] : [u, v];
  }

  function readColor() {
    dark = root.dataset.theme === "dark";
    var accent = getComputedStyle(root).getPropertyValue("--accent").trim();
    var m = /^#([0-9a-f]{6})$/i.exec(accent);
    color = m
      ? [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)]
      : (dark ? [120, 183, 255] : [24, 92, 181]);
  }
  function rgba(a) {
    return "rgba(" + color[0] + "," + color[1] + "," + color[2] + "," + a + ")";
  }

  function resize() {
    W = window.innerWidth;
    H = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    cols = Math.max(1, Math.ceil(W / CELL));
    rows = Math.max(1, Math.ceil(H / CELL));
    waveCanvas.width = cols;
    waveCanvas.height = rows;
    image = wctx.createImageData(cols, rows);
    partCanvas.width = Math.round(W * dpr);
    partCanvas.height = Math.round(H * dpr);
    hits.length = 0;
  }

  /* ---------- wave mode ---------- */

  function drawWaves(seconds) {
    layout(seconds);
    var k = 2 * Math.PI / geo.lambda;
    var phase = 2 * Math.PI * seconds / PERIOD;
    var B = geo.barrier, S = geo.screen;
    var va = geo.center - geo.sep / 2, vb = geo.center + geo.sep / 2;
    var half = geo.slitHalf;
    var f0 = 1 / Math.sqrt(1 + (S - B) / geo.r0);  // on-axis amplitude at the screen
    var a = dark ? 0.10 : 0.075;     // strength of the waves
    var data = image.data;
    var r = color[0], g = color[1], b = color[2];
    var portrait = geo.portrait;
    var cellB = Math.floor(B / CELL), cellS = Math.floor(S / CELL);

    for (var y = 0; y < rows; y++) {
      for (var x = 0; x < cols; x++) {
        var px = (x + 0.5) * CELL, py = (y + 0.5) * CELL;
        var u = portrait ? py : px, v = portrait ? px : py;
        var cu = portrait ? y : x;
        var alpha;
        if (cu === cellB) {
          // The barrier, open at the two slits.
          alpha = (Math.abs(v - va) < half || Math.abs(v - vb) < half) ? 0 : a * 2.2;
        } else if (u < B) {
          // Incoming plane wave.
          var c = Math.cos(k * u - phase);
          alpha = c > 0 ? a * 0.55 * c * c : 0;
        } else {
          var du = u - B, dva = v - va, dvb = v - vb;
          var ra = Math.sqrt(du * du + dva * dva);
          var rb = Math.sqrt(du * du + dvb * dvb);
          var fa = slitAmp(du, dva, ra), fb = slitAmp(du, dvb, rb);
          if (cu >= cellS) {
            // Detection screen: time-averaged intensity |psi_a + psi_b|^2,
            // fringes of spacing ~ lambda L / d under the single-slit envelope.
            var I = fa * fa + fb * fb + 2 * fa * fb * Math.cos(k * (ra - rb));
            alpha = a * 2.6 * I / (4 * f0 * f0);
          } else {
            // Instantaneous field Re(psi_a + psi_b). Only the crests are drawn,
            // so the ripples keep the true wavelength (|Re psi|^2 would halve it).
            var amp = fa * Math.cos(k * (B + ra) - phase) + fb * Math.cos(k * (B + rb) - phase);
            alpha = amp > 0 ? a * amp * amp * 0.7 : 0;
          }
        }
        var i = (y * cols + x) * 4;
        data[i] = r; data[i + 1] = g; data[i + 2] = b;
        data[i + 3] = alpha * 255;
      }
    }
    wctx.putImageData(image, 0, 0);
  }

  /* ---------- observe (particle) mode ---------- */

  var hits = [];          // landed particles: v positions on the screen
  var trails = [];        // finished trajectories, fading out
  var particle = null;    // the one in flight
  var nextShot = 0;
  var SPEED = 1400;       // CSS px per second
  var MAX_HITS = 900;

  function gaussian() {
    var s = 0;
    for (var i = 0; i < 6; i++) s += Math.random();
    return (s - 3) / Math.sqrt(0.5);
  }

  function newParticle(now) {
    var slit = Math.random() < 0.5 ? 0 : 1;
    var vs = geo.center + (slit ? 1 : -1) * geo.sep / 2;
    var src = geo.center + gaussian() * 2;
    var vSlit = vs + (Math.random() * 2 - 1) * geo.slitHalf * 0.8;
    // Which-path known: the landing point follows |psi_slit|^2 for that slit
    // alone (the same amplitude as in wave mode), so the cross term, and with
    // it the fringes, is gone. Rejection sampling; f^2 <= 1/(1 + L/r0).
    var L = geo.screen - geo.barrier, bound = 1 / (1 + L / geo.r0), vHit;
    for (var tries = 0; tries < 200; tries++) {
      vHit = Math.random() * geo.across;
      var dv = vHit - vs, r = Math.sqrt(L * L + dv * dv), f = slitAmp(L, dv, r);
      if (Math.random() * bound < f * f) break;
    }
    var leg1 = Math.hypot(geo.barrier, vSlit - src);
    var leg2 = Math.hypot(geo.screen - geo.barrier, vHit - vSlit);
    return {
      slit: slit, born: now,
      pts: [[0, src], [geo.barrier, vSlit], [geo.screen, vHit]],
      t1: leg1 / SPEED, t2: (leg1 + leg2) / SPEED
    };
  }

  function position(p, t) {
    var a = p.pts;
    if (t <= p.t1) {
      var s = t / p.t1;
      return [a[0][0] + (a[1][0] - a[0][0]) * s, a[0][1] + (a[1][1] - a[0][1]) * s];
    }
    var s2 = Math.min(1, (t - p.t1) / (p.t2 - p.t1));
    return [a[1][0] + (a[2][0] - a[1][0]) * s2, a[1][1] + (a[2][1] - a[1][1]) * s2];
  }

  function line(ctx, pts, alpha, width) {
    ctx.strokeStyle = rgba(alpha);
    ctx.lineWidth = width;
    ctx.beginPath();
    for (var i = 0; i < pts.length; i++) {
      var p = toXY(pts[i][0], pts[i][1]);
      if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]);
    }
    ctx.stroke();
  }

  function drawApparatus(ctx, flashA, flashB) {
    var B = geo.barrier, half = geo.slitHalf;
    var va = geo.center - geo.sep / 2, vb = geo.center + geo.sep / 2;
    var segs = [[0, va - half], [va + half, vb - half], [vb + half, geo.across]];
    ctx.lineCap = "butt";
    for (var i = 0; i < segs.length; i++) line(ctx, [[B, segs[i][0]], [B, segs[i][1]]], 0.35, 3);
    line(ctx, [[geo.screen + 4, 0], [geo.screen + 4, geo.across]], 0.25, 1);
    // Which-path detectors beside each slit.
    var dets = [[va, flashA], [vb, flashB]];
    for (var j = 0; j < 2; j++) {
      var c = toXY(B + 14, dets[j][0] + (j ? 1 : -1) * (half + 10));
      ctx.fillStyle = rgba(0.25 + 0.65 * dets[j][1]);
      ctx.beginPath();
      ctx.arc(c[0], c[1], 3.5 + 2 * dets[j][1], 0, 2 * Math.PI);
      ctx.fill();
    }
  }

  function drawParticles(now, animate) {
    var seconds = (now - start) / 1000;
    if (!geo.along) layout(seconds);
    pctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    pctx.clearRect(0, 0, W, H);

    var flash = [0, 0];

    if (animate) {
      if (!particle && now >= nextShot) particle = newParticle(now);
      if (particle) {
        var t = (now - particle.born) / 1000;
        if (t >= particle.t2) {
          hits.push(particle.pts[2][1]);
          if (hits.length > MAX_HITS) hits.shift();
          trails.push({ pts: particle.pts, end: now });
          particle = null;
          nextShot = now + 150 + Math.random() * 300;
        } else if (t > particle.t1) {
          flash[particle.slit] = Math.max(0, 1 - (t - particle.t1) / 0.6);
        }
      }
    }

    // Faded trajectories of earlier particles.
    pctx.lineCap = "round";
    for (var i = trails.length - 1; i >= 0; i--) {
      var age = animate ? (now - trails[i].end) / 1000 : 2;
      if (age > 6) { trails.splice(i, 1); continue; }
      line(pctx, trails[i].pts, 0.16 * (1 - age / 6), 1);
    }
    // Landed particles.
    pctx.fillStyle = rgba(dark ? 0.55 : 0.45);
    var x0 = geo.screen - 3;
    for (var h = 0; h < hits.length; h++) {
      var jitter = ((h * 7919) % 15) - 7;   // fixed per dot, spreads them into a band
      var p = toXY(x0 + jitter * 0.9, hits[h]);
      pctx.beginPath();
      pctx.arc(p[0], p[1], 1.6, 0, 2 * Math.PI);
      pctx.fill();
    }
    // The particle in flight, with the part of its path so far.
    if (particle) {
      var tt = (now - particle.born) / 1000;
      var head = position(particle, tt);
      var path = tt <= particle.t1 ? [particle.pts[0], head] : [particle.pts[0], particle.pts[1], head];
      line(pctx, path, 0.28, 1.2);
      var c = toXY(head[0], head[1]);
      var glow = pctx.createRadialGradient(c[0], c[1], 0, c[0], c[1], 10);
      glow.addColorStop(0, rgba(0.9));
      glow.addColorStop(1, rgba(0));
      pctx.fillStyle = glow;
      pctx.beginPath();
      pctx.arc(c[0], c[1], 10, 0, 2 * Math.PI);
      pctx.fill();
    }
    drawApparatus(pctx, flash[0], flash[1]);
  }

  // Reduced motion: a still picture of many particles already detected.
  function stillParticles() {
    layout(0);
    hits.length = 0;
    trails.length = 0;
    var now = performance.now();
    for (var i = 0; i < 500; i++) hits.push(newParticle(now).pts[2][1]);
    for (var j = 0; j < 6; j++) trails.push({ pts: newParticle(now).pts, end: now });
    particle = null;
    drawParticles(now, false);
  }

  /* ---------- loop and controls ---------- */

  function frame(now) {
    raf = null;
    if (observing) {
      drawParticles(now, true);
    } else if (now - lastWave >= 1000 / FPS) {
      lastWave = now;
      drawWaves((now - start) / 1000);
    }
    schedule();
  }

  function schedule() {
    if (raf === null && desktop.matches && !motion.matches && !document.hidden) raf = requestAnimationFrame(frame);
  }

  function redrawStill() {
    var now = performance.now();
    drawWaves((now - start) / 1000);
    if (observing) {
      if (motion.matches) stillParticles(); else drawParticles(now, false);
    }
  }

  var button = document.createElement("button");
  button.type = "button";
  button.className = "theme-toggle observe-toggle";
  button.innerHTML =
    '<svg viewBox="0 0 24 24" aria-hidden="true">' +
    '<path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12Z"/>' +
    '<circle cx="12" cy="12" r="3"/></svg>';

  function setObserving(on) {
    observing = on;
    body.classList.toggle("observing", on);
    var label = on ? "Stop observing and show the page" : "Observe which slit: hide the page and watch single particles";
    button.setAttribute("aria-pressed", String(on));
    button.setAttribute("aria-label", label);
    button.setAttribute("title", label);
    if (on) {
      hits.length = 0;
      trails.length = 0;
      particle = null;
      nextShot = performance.now() + 700;
      if (motion.matches) stillParticles();
    }
    schedule();
  }

  var actions = document.querySelector(".header-actions");
  var themeToggle = document.querySelector(".theme-toggle");
  if (actions) {
    actions.insertBefore(button, themeToggle && themeToggle.parentNode === actions ? themeToggle : null);
    button.addEventListener("click", function () { setObserving(!observing); });
    document.addEventListener("keydown", function (e) {
      if (observing && (e.key === "Escape" || e.key === "Esc")) setObserving(false);
    });
    setObserving(false);
  }

  readColor();
  resize();
  redrawStill();
  schedule();

  var resizeTimer = null;
  window.addEventListener("resize", function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      resize();
      layout((performance.now() - start) / 1000);
      particle = null;
      redrawStill();
    }, 120);
  });

  document.addEventListener("visibilitychange", schedule);

  function onDesktopChange() {
    if (!desktop.matches && observing) setObserving(false);
    redrawStill();
    schedule();
  }
  if (typeof desktop.addEventListener === "function") {
    desktop.addEventListener("change", onDesktopChange);
  } else if (typeof desktop.addListener === "function") {
    desktop.addListener(onDesktopChange);
  }

  function onMotionChange() {
    redrawStill();
    schedule();
  }
  if (typeof motion.addEventListener === "function") {
    motion.addEventListener("change", onMotionChange);
  } else if (typeof motion.addListener === "function") {
    motion.addListener(onMotionChange);
  }

  if (window.MutationObserver) {
    new MutationObserver(function () { readColor(); redrawStill(); })
      .observe(root, { attributes: true, attributeFilter: ["data-theme"] });
  }
}());
