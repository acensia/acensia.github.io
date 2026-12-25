/* Toy rollout for the Research interests figure.
   A point robot drives to a goal with sampling-based replanning:
     imagined  the model rolls out several futures with nominal dynamics (dashed)
     executed  the body follows the chosen one, with lag and drift the model lacks (solid)
     residual  the gap between the chosen forecast and what happened (ticks)
   No dependencies. Colors come from the CSS tokens in styles.css. */
(function () {
  'use strict';

  var fig = document.getElementById('rollout');
  var canvas = document.getElementById('rollout-canvas');
  if (!fig || !canvas || !canvas.getContext) return;
  var ctx = canvas.getContext('2d');

  var DT = 1 / 60;          // simulation step, s
  var HORIZON = 132;        // steps the model looks ahead (2.2 s)
  var REPLAN = 54;          // steps between replans (0.9 s)
  var SAMPLES = 8;          // futures imagined per replan
  var KEEP = 8.5;           // seconds of history kept on screen
  var TICK_EVERY = 6;       // one residual tick per this many steps
  var GAIN = 2.4;           // heading gain, 1/s
  var WMAX = 3.2;           // turn-rate limit, rad/s
  var TAU = 0.28;           // turn-rate lag of the real body, s
  var MARGIN = 34;

  var reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  var darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

  var W = 0, H = 0, V = 70, slowRadius = 48;
  var colors = {};
  var emph = null;          // 'imagine' | 'act' | 'measure' | null
  var visible = true;
  var rafId = 0;
  var lastFrame = 0;
  var acc = 0;

  // Simulation state
  var t = 0, stepCount = 0;
  var bot = null;           // { x, y, th, w }
  var goal = null;          // { x, y }
  var plan = null;          // { rolls, chosen, k, goal, bias }
  var hist = [];            // executed samples with the forecast for the same step
  var segId = 0;
  var mode = 'auto';        // 'auto' | 'pointer'
  var restUntil = 0;
  var pointerLeftAt = -1;
  var residualNow = 0, residualShown = 0, residualShownAt = -1;

  // Deterministic random numbers so the resting frame is the same on every load.
  var seed = 20261225;
  function rand() {
    seed = (seed + 0x6D2B79F5) | 0;
    var r = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  }

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function wrap(a) {
    while (a > Math.PI) a -= 2 * Math.PI;
    while (a < -Math.PI) a += 2 * Math.PI;
    return a;
  }

  function readColors() {
    var cs = getComputedStyle(document.documentElement);
    function v(name, fallback) { return (cs.getPropertyValue(name) || '').trim() || fallback; }
    colors.ink = v('--ink', '#15202B');
    colors.muted = v('--muted', '#586775');
    colors.surface = v('--surface', '#FFFFFF');
    colors.grid = v('--grid', '#EEF1F4');
    colors.imagine = v('--imagine', '#1F4FD0');
    colors.measure = v('--measure', '#B8430B');
  }

  // Shared controller: steer toward the goal, plus a constant bias that makes each sample differ.
  function control(s, g, bias) {
    var dx = g.x - s.x, dy = g.y - s.y;
    var dist = Math.hypot(dx, dy);
    var err = wrap(Math.atan2(dy, dx) - s.th);
    return {
      v: V * clamp(dist / slowRadius, 0, 1),
      w: clamp(GAIN * err + bias * clamp(dist / 90, 0, 1), -WMAX, WMAX)
    };
  }

  // What the model believes: commands take effect at once and nothing pushes the robot.
  function imagine(start, g, bias) {
    var s = { x: start.x, y: start.y, th: start.th };
    var pts = new Array(HORIZON + 1);
    pts[0] = { x: s.x, y: s.y };
    for (var i = 1; i <= HORIZON; i++) {
      var u = control(s, g, bias);
      s.th += u.w * DT;
      s.x += u.v * Math.cos(s.th) * DT;
      s.y += u.v * Math.sin(s.th) * DT;
      pts[i] = { x: s.x, y: s.y };
    }
    return pts;
  }

  // What the body does: turn rate lags the command and a slow drift pushes it sideways.
  function execute(s, u) {
    s.w += (u.w - s.w) * (DT / TAU);
    s.th += s.w * DT;
    var scale = u.v / V;
    var drift = 0.24 * V * scale;
    s.x += (u.v * Math.cos(s.th) + drift * Math.sin(0.43 * t + 1.0)) * DT;
    s.y += (u.v * Math.sin(s.th) + drift * Math.cos(0.31 * t)) * DT;
  }

  function replan() {
    var rolls = [], biases = [], best = 0, bestCost = Infinity;
    for (var j = 0; j < SAMPLES; j++) {
      var bias = (rand() * 2 - 1) * 1.25;
      var pts = imagine(bot, goal, bias);
      var end = pts[HORIZON];
      var cost = Math.hypot(end.x - goal.x, end.y - goal.y) + 6 * Math.abs(bias);
      if (cost < bestCost) { bestCost = cost; best = j; }
      rolls.push(pts);
      biases.push(bias);
    }
    plan = { rolls: rolls, chosen: best, bias: biases[best], k: 0, goal: { x: goal.x, y: goal.y } };
    segId++;
  }

  function pickGoal() {
    var g = null;
    for (var tries = 0; tries < 40; tries++) {
      g = {
        x: MARGIN + rand() * (W - 2 * MARGIN),
        y: MARGIN + 14 + rand() * (H - 2 * MARGIN - 14)
      };
      if (Math.hypot(g.x - bot.x, g.y - bot.y) > Math.min(W, 900) * 0.38) break;
    }
    return g;
  }

  function step() {
    t += DT;
    stepCount++;

    if (mode === 'pointer' && pointerLeftAt >= 0 && t - pointerLeftAt > 1.2) {
      mode = 'auto';
      pointerLeftAt = -1;
    }

    var dist = Math.hypot(goal.x - bot.x, goal.y - bot.y);
    if (mode === 'auto' && dist < 9) {
      if (!restUntil) restUntil = t + 0.55;
      if (t >= restUntil) {
        goal = pickGoal();
        restUntil = 0;
        plan = null;
      }
    } else {
      restUntil = 0;
    }

    var moved = plan ? Math.hypot(goal.x - plan.goal.x, goal.y - plan.goal.y) : 0;
    if (!plan || plan.k >= REPLAN || (moved > 36 && plan.k >= 14)) replan();

    var u = control(bot, plan.goal, plan.bias);
    execute(bot, u);
    plan.k++;

    var forecast = plan.rolls[plan.chosen][plan.k];
    residualNow = Math.hypot(forecast.x - bot.x, forecast.y - bot.y);
    if (u.v > 3) {
      hist.push({ x: bot.x, y: bot.y, px: forecast.x, py: forecast.y, t: t, i: stepCount, seg: segId });
    }
    while (hist.length && t - hist[0].t > KEEP) hist.shift();
  }

  function fade(age) {
    var f = 1 - age / KEEP;
    return f <= 0 ? 0 : Math.pow(f, 1.3);
  }

  function dim(mark) { return emph && emph !== mark ? 0.16 : 1; }

  function drawGrid() {
    ctx.strokeStyle = colors.grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    var s = 24;
    for (var x = s + 0.5; x < W; x += s) { ctx.moveTo(x, 0); ctx.lineTo(x, H); }
    for (var y = s + 0.5; y < H; y += s) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
    ctx.stroke();
  }

  function strokePoints(pts, from, to) {
    ctx.beginPath();
    ctx.moveTo(pts[from].x, pts[from].y);
    for (var i = from + 1; i <= to; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
  }

  function drawFan() {
    if (!plan) return;
    var start = plan.rolls[plan.chosen][plan.k];
    var end = plan.rolls[plan.chosen][HORIZON];
    if (Math.hypot(end.x - start.x, end.y - start.y) < 6) return;
    ctx.strokeStyle = colors.imagine;
    ctx.lineCap = 'butt';
    ctx.setLineDash([4, 5]);
    ctx.lineWidth = 1.25;
    ctx.globalAlpha = 0.5 * dim('imagine');
    for (var j = 0; j < plan.rolls.length; j++) {
      if (j !== plan.chosen) strokePoints(plan.rolls[j], 0, HORIZON);
    }
    ctx.setLineDash([7, 5]);
    ctx.lineWidth = 2;
    ctx.globalAlpha = dim('imagine');
    strokePoints(plan.rolls[plan.chosen], plan.k, HORIZON);
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  function drawHistory() {
    if (hist.length < 2) return;
    var i, a, b;

    // Forecast the robot was following, one dashed stroke per plan.
    ctx.strokeStyle = colors.imagine;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([7, 5]);
    var from = 0;
    for (i = 1; i <= hist.length; i++) {
      if (i === hist.length || hist[i].seg !== hist[from].seg) {
        if (i - from > 1) {
          ctx.globalAlpha = 0.85 * fade(t - hist[(from + i - 1) >> 1].t) * dim('imagine');
          ctx.beginPath();
          ctx.moveTo(hist[from].px, hist[from].py);
          for (var k = from + 1; k < i; k++) ctx.lineTo(hist[k].px, hist[k].py);
          ctx.stroke();
        }
        from = i;
      }
    }
    ctx.setLineDash([]);

    // Residual ticks between forecast and executed position at the same step.
    ctx.strokeStyle = colors.measure;
    ctx.lineWidth = 1.5;
    ctx.lineCap = 'round';
    for (i = 0; i < hist.length; i++) {
      a = hist[i];
      if (a.i % TICK_EVERY) continue;
      if (Math.abs(a.px - a.x) + Math.abs(a.py - a.y) < 1.5) continue;
      ctx.globalAlpha = fade(t - a.t) * dim('measure');
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(a.px, a.py);
      ctx.stroke();
    }

    // Executed path, in short strokes so it can fade with age. Butt caps keep the
    // joints between strokes from doubling up where the path is translucent.
    ctx.strokeStyle = colors.ink;
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'round';
    for (i = 0; i < hist.length - 1; i += 6) {
      var end = Math.min(i + 6, hist.length - 1);
      ctx.globalAlpha = fade(t - hist[end].t) * dim('act');
      ctx.beginPath();
      ctx.moveTo(hist[i].x, hist[i].y);
      for (var m = i + 1; m <= end; m++) {
        b = hist[m];
        if (b.i - hist[m - 1].i > 1) ctx.moveTo(b.x, b.y); else ctx.lineTo(b.x, b.y);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.lineCap = 'butt';
  }

  function drawGoal() {
    var x = goal.x, y = goal.y, r = 7;
    ctx.strokeStyle = colors.ink;
    ctx.lineWidth = 1.25;
    ctx.globalAlpha = 0.9;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.moveTo(x - r - 5, y); ctx.lineTo(x - r + 3, y);
    ctx.moveTo(x + r - 3, y); ctx.lineTo(x + r + 5, y);
    ctx.moveTo(x, y - r - 5); ctx.lineTo(x, y - r + 3);
    ctx.moveTo(x, y + r - 3); ctx.lineTo(x, y + r + 5);
    ctx.stroke();
    ctx.globalAlpha = 1;
    // Label on the side the robot is not coming from, so the path does not run over it.
    var right = bot.x <= x ? x + 52 < W : x - 52 < 0;
    var below = bot.y <= y ? y + 30 < H : y - 30 < 0;
    ctx.fillStyle = colors.muted;
    ctx.textBaseline = 'middle';
    ctx.textAlign = right ? 'left' : 'right';
    ctx.fillText('goal', x + (right ? 14 : -14), y + (below ? 16 : -16));
  }

  function drawBot() {
    var x = bot.x, y = bot.y;
    ctx.globalAlpha = dim('act') < 1 ? 0.45 : 1;
    ctx.strokeStyle = colors.ink;
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(bot.th) * 13, y + Math.sin(bot.th) * 13);
    ctx.stroke();
    ctx.lineCap = 'butt';
    ctx.fillStyle = colors.ink;
    ctx.strokeStyle = colors.surface;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, 6.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function drawLegend() {
    var x = 14, y = 18, i;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 2;

    ctx.globalAlpha = dim('imagine');
    ctx.strokeStyle = colors.imagine;
    ctx.setLineDash([6, 4]);
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 22, y); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = colors.muted;
    ctx.fillText('imagined', x + 29, y);
    x += 29 + ctx.measureText('imagined').width + 18;

    ctx.globalAlpha = dim('act');
    ctx.strokeStyle = colors.ink;
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 22, y); ctx.stroke();
    ctx.fillText('executed', x + 29, y);
    x += 29 + ctx.measureText('executed').width + 18;

    ctx.globalAlpha = dim('measure');
    ctx.strokeStyle = colors.measure;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (i = 0; i < 5; i++) { ctx.moveTo(x + 1 + i * 5, y - 5); ctx.lineTo(x + 1 + i * 5, y + 5); }
    ctx.stroke();
    ctx.fillText('residual', x + 29, y);
    ctx.globalAlpha = 1;
  }

  function drawReadout() {
    if (residualShownAt < 0 || t - residualShownAt > 0.2) {
      residualShown = residualNow;
      residualShownAt = t;
    }
    var text = 'residual ' + residualShown.toFixed(1).padStart(4, ' ') + ' px';
    if (W >= 560) text = 'horizon 2.2 s   replan 0.9 s   ' + text;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    var w = ctx.measureText(text).width;
    ctx.fillStyle = colors.surface;
    ctx.globalAlpha = 0.82;
    ctx.fillRect(W - 14 - w - 6, H - 14 - 9, w + 12, 18);
    ctx.globalAlpha = 1;
    ctx.fillStyle = colors.muted;
    ctx.fillText(text, W - 14, H - 14);
  }

  function draw() {
    ctx.clearRect(0, 0, W, H);
    ctx.font = '500 11px "IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace';
    drawGrid();
    drawFan();
    drawHistory();
    drawGoal();
    drawBot();
    drawLegend();
    drawReadout();
  }

  function frame(now) {
    rafId = 0;
    if (!lastFrame) lastFrame = now;
    acc += Math.min(0.1, (now - lastFrame) / 1000);
    lastFrame = now;
    var n = 0;
    while (acc >= DT && n < 6) { step(); acc -= DT; n++; }
    draw();
    schedule();
  }

  function schedule() {
    if (rafId || reduceQuery.matches || !visible || document.hidden || !bot) return;
    rafId = requestAnimationFrame(frame);
  }

  function stop() {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    lastFrame = 0;
  }

  function reset() {
    seed = 20261225;
    t = 0; stepCount = 0; segId = 0; acc = 0;
    hist = []; plan = null; restUntil = 0;
    mode = 'auto'; pointerLeftAt = -1; residualShownAt = -1;
    bot = { x: W * 0.14, y: H * 0.62, th: -0.5, w: 0 };
    goal = pickGoal();
    // Run ahead so the first frame already shows all three marks.
    for (var i = 0; i < 400; i++) step();
    for (var extra = 0; extra < 900; extra++) {
      var far = Math.hypot(goal.x - bot.x, goal.y - bot.y) > W * 0.2;
      if (plan && far && plan.k >= 20 && plan.k <= 34) break;
      step();
    }
  }

  function resize() {
    var rect = canvas.getBoundingClientRect();
    var w = Math.round(rect.width), h = Math.round(rect.height);
    if (!w || !h) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var widthChanged = Math.abs(w - W) > 1 || !bot;
    W = w; H = h;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    V = clamp(W * 0.11, 48, 92);
    slowRadius = V * 0.7;
    if (widthChanged) reset();
    draw();
    schedule();
  }

  function setGoalFromEvent(e) {
    if (reduceQuery.matches || !bot) return;
    var rect = canvas.getBoundingClientRect();
    goal = {
      x: clamp(e.clientX - rect.left, 12, W - 12),
      y: clamp(e.clientY - rect.top, 12, H - 12)
    };
    mode = 'pointer';
    pointerLeftAt = -1;
    restUntil = 0;
  }

  canvas.addEventListener('pointermove', setGoalFromEvent);
  canvas.addEventListener('pointerdown', setGoalFromEvent);
  canvas.addEventListener('pointerleave', function () {
    if (mode === 'pointer') pointerLeftAt = t;
  });

  // Hovering an interest brings its mark forward in the figure.
  Array.prototype.forEach.call(document.querySelectorAll('.interest[data-mark]'), function (el) {
    function on() { emph = el.getAttribute('data-mark'); if (bot) draw(); }
    function off() { emph = null; if (bot) draw(); }
    el.addEventListener('pointerenter', on);
    el.addEventListener('pointerleave', off);
    el.addEventListener('focusin', on);
    el.addEventListener('focusout', off);
  });

  function applyMotionPreference() {
    fig.classList.toggle('is-static', reduceQuery.matches);
    if (reduceQuery.matches) { stop(); if (bot) draw(); } else { schedule(); }
  }

  function onChange(query, fn) {
    if (query.addEventListener) query.addEventListener('change', fn);
    else if (query.addListener) query.addListener(fn);
  }

  onChange(reduceQuery, applyMotionPreference);
  onChange(darkQuery, function () { readColors(); if (bot) draw(); });
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) stop(); else schedule();
  });

  if ('IntersectionObserver' in window) {
    new IntersectionObserver(function (entries) {
      visible = entries[entries.length - 1].isIntersecting;
      if (visible) schedule(); else stop();
    }).observe(canvas);
  }

  if ('ResizeObserver' in window) new ResizeObserver(resize).observe(canvas);
  else window.addEventListener('resize', resize);

  readColors();
  applyMotionPreference();
  resize();
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () { if (bot) draw(); });
  }
})();
