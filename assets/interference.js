/*
 * Background animation: two coherent point sources (a double slit) whose
 * circular waves interfere. Drawn faintly on a low-resolution canvas that the
 * browser scales up, so it stays soft and cheap. Shows a still frame when the
 * visitor prefers reduced motion, and pauses while the tab is hidden.
 */
(function () {
  "use strict";

  var canvas = document.createElement("canvas");
  if (!canvas.getContext) return;
  var ctx = canvas.getContext("2d");
  if (!ctx) return;

  canvas.className = "interference-bg";
  canvas.setAttribute("aria-hidden", "true");
  document.body.insertBefore(canvas, document.body.firstChild);

  var CELL = 5;          // CSS pixels per computed sample
  var WAVELENGTH = 70;   // CSS pixels
  var PERIOD = 6;        // seconds per wave cycle
  var FPS = 24;

  var root = document.documentElement;
  var motion = window.matchMedia("(prefers-reduced-motion: reduce)");
  var cols = 0, rows = 0, image = null, cssW = 0, cssH = 0;
  var color = [24, 92, 181], maxAlpha = 0.07;
  var last = 0, timer = null, start = performance.now();

  function readColor() {
    var dark = root.dataset.theme === "dark";
    var accent = getComputedStyle(root).getPropertyValue("--accent").trim();
    var m = /^#([0-9a-f]{6})$/i.exec(accent);
    color = m
      ? [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)]
      : (dark ? [120, 183, 255] : [24, 92, 181]);
    maxAlpha = dark ? 0.09 : 0.065;
  }

  function resize() {
    cssW = window.innerWidth;
    cssH = window.innerHeight;
    cols = Math.max(1, Math.ceil(cssW / CELL));
    rows = Math.max(1, Math.ceil(cssH / CELL));
    canvas.width = cols;
    canvas.height = rows;
    image = ctx.createImageData(cols, rows);
  }

  function draw(seconds) {
    var k = 2 * Math.PI / WAVELENGTH;
    var phase = 2 * Math.PI * seconds / PERIOD;
    var portrait = cssH > cssW * 1.1;
    var drift = seconds / 40;

    // The two slits sit just outside one edge and wander very slowly.
    var sep = WAVELENGTH * (4.2 + 0.8 * Math.sin(drift * 0.9));
    var ax, ay, bx, by;
    if (portrait) {
      var cx = cssW * (0.5 + 0.12 * Math.sin(drift * 0.7));
      ax = cx - sep / 2; bx = cx + sep / 2;
      ay = by = -WAVELENGTH * 0.6;
    } else {
      var cy = cssH * (0.42 + 0.12 * Math.sin(drift * 0.7));
      ay = cy - sep / 2; by = cy + sep / 2;
      ax = bx = -WAVELENGTH * 0.6;
    }

    var reach = Math.max(cssW, cssH);
    var data = image.data;
    var r = color[0], g = color[1], b = color[2];
    var scale = 255 * maxAlpha;
    var i = 0;

    for (var y = 0; y < rows; y++) {
      var py = (y + 0.5) * CELL;
      var dya = py - ay, dyb = py - by;
      for (var x = 0; x < cols; x++) {
        var px = (x + 0.5) * CELL;
        var dxa = px - ax, dxb = px - bx;
        var ra = Math.sqrt(dxa * dxa + dya * dya);
        var rb = Math.sqrt(dxb * dxb + dyb * dyb);
        // Superposed amplitude, each wave decaying gently with distance.
        var amp = Math.cos(k * ra - phase) / Math.sqrt(1 + ra / reach * 3) +
                  Math.cos(k * rb - phase) / Math.sqrt(1 + rb / reach * 3);
        var v = amp * amp * 0.25; // 0..1, intensity-like
        data[i] = r; data[i + 1] = g; data[i + 2] = b;
        data[i + 3] = v * scale;
        i += 4;
      }
    }
    ctx.putImageData(image, 0, 0);
  }

  function frame(now) {
    timer = null;
    if (now - last >= 1000 / FPS) {
      last = now;
      draw((now - start) / 1000);
    }
    schedule();
  }

  function schedule() {
    if (timer === null && !motion.matches && !document.hidden) {
      timer = requestAnimationFrame(frame);
    }
  }

  function redrawStill() {
    draw((performance.now() - start) / 1000);
  }

  readColor();
  resize();
  redrawStill();
  schedule();

  var resizeTimer = null;
  window.addEventListener("resize", function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () { resize(); redrawStill(); }, 120);
  });

  document.addEventListener("visibilitychange", schedule);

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
