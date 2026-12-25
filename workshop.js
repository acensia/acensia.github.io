/* Workshop scene for the Research interests section.
   A robot arm takes one of four cores from a tray and sets it on a projector pad.
   The pad projects a wireframe hologram for that research area:
     01 several agents in one predicted world
     02 a robot arm following the pose its model imagined
     03 one planner directing three different bodies
     04 a policy climbing a reward landscape
   No dependencies. Colors come from the CSS tokens in styles.css. */
(function () {
  'use strict';

  // Local time in Seoul, for the strip at the top of the page.
  var clock = document.getElementById('kst');
  if (clock && window.Intl && Intl.DateTimeFormat) {
    try {
      var fmt = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hour12: false
      });
      var showTime = function () { clock.textContent = fmt.format(new Date()) + ' KST'; };
      showTime();
      setInterval(showTime, 15000);
    } catch (e) { /* keep the static text */ }
  }

  var root = document.getElementById('workshop');
  var canvas = document.getElementById('workshop-canvas');
  var cards = Array.prototype.slice.call(document.querySelectorAll('.interest'));
  if (!root || !canvas || !canvas.getContext || !cards.length) return;
  var ctx = canvas.getContext('2d');
  var N = cards.length;
  var reduceQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

  var L1 = 140, L2 = 120;     // arm link lengths, scene units
  var GRIP = 30;              // wrist to the centre of a held core
  var HOVER = 46;             // clearance above a core before reaching down
  var PARK = { a1: -1.66, a2: -0.85 };
  var JOINT_SPEED = 4.6;      // rad/s
  var PITCH = 0.3, FOCAL = 3.4;
  var TWO_PI = Math.PI * 2;

  var W = 0, VW = 832, VH = 380, u = 1, narrow = false;
  var bench = 0, S = null, slots = [], pad = null, holoC = null, R = 90;
  var colors = {};
  var time = 2.4, lastFrame = 0, rafId = 0, visible = true;

  var arm = { a1: PARK.a1, a2: PARK.a2, grip: 0, holding: -1 };
  var queue = [], cur = null, busy = false;
  var phase = 'project', phaseIdx = 0;
  var where = [];             // per core: 'slot' | 'held' | 'pad'
  var onPad = 0, want = 0;
  var holo = { index: 0, on: true, k: 0, since: 0 };
  var yaw = 0.7, yawVel = 0.32, dragging = false, dragX = 0, dragV = 0;
  var lastUser = -1e9;
  var hovering = false;
  var cyw = 1, syw = 0, cp = Math.cos(PITCH), sp = Math.sin(PITCH);

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function frac(v) { return v - Math.floor(v); }
  function wrap(a) {
    while (a > Math.PI) a -= TWO_PI;
    while (a <= -Math.PI) a += TWO_PI;
    return a;
  }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function rgba(hex, a) {
    var n = parseInt(hex.slice(1), 16);
    return 'rgba(' + (n >> 16 & 255) + ',' + (n >> 8 & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  function readColors() {
    var cs = getComputedStyle(root);
    function v(name, fallback) {
      var c = (cs.getPropertyValue(name) || '').trim();
      return /^#[0-9a-f]{6}$/i.test(c) ? c : fallback;
    }
    colors.bg = v('--bg', '#070B11');
    colors.panel = v('--panel', '#0B121A');
    colors.line = v('--line', '#1D2B3A');
    colors.muted = v('--muted', '#7F93A6');
    colors.holo = v('--holo', '#6FE3FF');
    colors.gold = v('--gold', '#F0B243');
    colors.red = v('--red', '#B3262D');
    colors.steel = v('--steel', '#B4C2CF');
  }

  // ---------------------------------------------------------------- layout

  function layout() {
    narrow = W < 560;
    VW = narrow ? 560 : 832;
    VH = narrow ? 400 : 380;
    u = W / VW;
    bench = VH - 52;
    var bx = narrow ? 235 : 370;
    var far = narrow ? -200 : -240, near = narrow ? -80 : -90;
    S = { x: bx, y: bench - 48 };
    slots = [];
    for (var i = 0; i < N; i++) slots.push(bx + lerp(far, near, N > 1 ? i / (N - 1) : 0));
    pad = { x: bx + (narrow ? 175 : 230) };
    holoC = narrow ? { x: pad.x, y: bench - 185, r: 104 } : { x: pad.x, y: bench - 178, r: 122 };
    R = holoC.r * 0.9;
    PARK.a2 = narrow ? -1.15 : -0.85;                    // keeps the parked hand clear of the display
  }

  function slotY() { return bench - 14; }   // centre of a core resting on its slot
  function padY() { return bench - 20; }    // centre of a core resting on the pad

  // ------------------------------------------------------------------- arm

  // Two-link inverse kinematics for the wrist, elbow kept high. Angles are absolute,
  // y points down. On the tray side the forearm angle is kept below zero so that
  // moving between the tray and the pad swings the arm over the top.
  function ik(x, y) {
    var dx = x - S.x, dy = y - S.y;
    var d = clamp(Math.hypot(dx, dy), Math.abs(L1 - L2) + 4, L1 + L2 - 2);
    var a = Math.atan2(dy, dx);
    var b = Math.acos(clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1));
    var a1 = Math.sin(a - b) < Math.sin(a + b) ? a - b : a + b;
    var a2 = Math.atan2(d * Math.sin(a) - L1 * Math.sin(a1), d * Math.cos(a) - L1 * Math.cos(a1));
    if (dx < 0 && a2 > 0) a2 -= TWO_PI;
    return { a1: wrap(a1), a2: a2 };
  }

  function qMove(x, y) { queue.push({ k: 'move', x: x, y: y }); }
  function qPose(p) { queue.push({ k: 'pose', a1: p.a1, a2: p.a2 }); }
  function qGrip(v) { queue.push({ k: 'grip', v: v }); }
  function qDo(fn) { queue.push({ k: 'do', fn: fn }); }

  function startNext() {
    while (!cur && queue.length) {
      var q = queue.shift();
      if (q.k === 'do') { q.fn(); continue; }
      cur = q;
      cur.t = 0;
      cur.from = { a1: arm.a1, a2: arm.a2, grip: arm.grip };
      if (q.k === 'grip') {
        cur.dur = 0.14;
      } else {
        var to = q.k === 'move' ? ik(q.x, q.y) : q;
        cur.to = { a1: to.a1, a2: to.a2 };
        var span = Math.max(Math.abs(to.a1 - arm.a1), Math.abs(to.a2 - arm.a2));
        cur.dur = clamp(span / JOINT_SPEED, 0.18, 1.1);
      }
    }
  }

  function advanceArm(dt) {
    startNext();
    if (!cur) return;
    // Hurry when a different core has been asked for in the meantime.
    cur.t += dt * (phase === 'fetch' && want !== phaseIdx ? 1.7 : 1);
    var k = clamp(cur.t / cur.dur, 0, 1);
    if (cur.k === 'grip') {
      arm.grip = lerp(cur.from.grip, cur.v, k);
    } else {
      var e = k * k * (3 - 2 * k);
      arm.a1 = lerp(cur.from.a1, cur.to.a1, e);
      arm.a2 = lerp(cur.from.a2, cur.to.a2, e);
    }
    if (k >= 1) { cur = null; startNext(); }
  }

  function plan() {
    if (busy || want === onPad) return;
    busy = true;
    if (onPad >= 0) {
      var i = onPad;
      phase = 'return'; phaseIdx = i;
      holo.on = false;
      qMove(pad.x, padY() - GRIP - HOVER);
      qMove(pad.x, padY() - GRIP);
      qGrip(1);
      qDo(function () { arm.holding = i; where[i] = 'held'; onPad = -1; });
      qMove(pad.x, padY() - GRIP - HOVER);
      qMove(slots[i], slotY() - GRIP - HOVER);
      qMove(slots[i], slotY() - GRIP);
      qGrip(0);
      qDo(function () { arm.holding = -1; where[i] = 'slot'; });
      qMove(slots[i], slotY() - GRIP - HOVER);
    }
    qDo(fetchWanted);
    syncCards();
  }

  function fetchWanted() {
    var j = want;
    phase = 'fetch'; phaseIdx = j;
    qMove(slots[j], slotY() - GRIP - HOVER);
    qMove(slots[j], slotY() - GRIP);
    qGrip(1);
    qDo(function () { arm.holding = j; where[j] = 'held'; });
    qMove(slots[j], slotY() - GRIP - HOVER);
    qMove(pad.x, padY() - GRIP - HOVER);
    qMove(pad.x, padY() - GRIP);
    qGrip(0);
    qDo(function () { arm.holding = -1; where[j] = 'pad'; onPad = j; });
    qMove(pad.x, padY() - GRIP - HOVER);
    qDo(function () {
      holo.index = j; holo.on = true; holo.since = time;
      phase = 'project'; phaseIdx = j;
      syncCards();
    });
    qPose(PARK);
    qDo(function () { busy = false; syncCards(); plan(); });
    syncCards();
  }

  // Put core i on the pad at once, with the arm parked.
  function snapTo(i, bootK) {
    queue = []; cur = null; busy = false;
    for (var k = 0; k < N; k++) where[k] = 'slot';
    where[i] = 'pad';
    onPad = i; want = i;
    arm.a1 = PARK.a1; arm.a2 = PARK.a2; arm.grip = 0; arm.holding = -1;
    holo.index = i; holo.on = true; holo.k = bootK; holo.since = time;
    phase = 'project'; phaseIdx = i;
    syncCards();
  }

  function select(i, byUser) {
    if (i < 0 || i >= N) return;
    want = i;
    if (byUser) lastUser = time;
    if (reduceQuery.matches) { snapTo(i, 1); draw(); }
    else { plan(); syncCards(); schedule(); }
  }

  function syncCards() {
    cards.forEach(function (card, i) {
      var active = i === onPad && holo.on;
      var queued = !active && i === want && busy;
      card.classList.toggle('is-active', active);
      card.classList.toggle('is-queued', queued);
      if (card._state) card._state.textContent = active ? 'Projecting' : queued ? 'Fetching' : '';
      if (card._pick) card._pick.setAttribute('aria-pressed', i === want ? 'true' : 'false');
    });
  }

  // ------------------------------------------------------- hologram models
  // Model space: x and z in [-1, 1], y up from the floor at -0.55 to about 1.
  // Styles: 0 faint cyan, 1 cyan, 2 dashed cyan, 3 gold, 4 dashed gold.

  function add(sh, pts, style, closed) { sh.push({ p: pts, s: style, c: !!closed }); }
  function v3(a, b, s) { return [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s]; }
  function mix3(a, b, t) { return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]; }
  function ring3(cx, y, cz, r, n) {
    var pts = [];
    for (var i = 0; i < n; i++) {
      var a = i / n * TWO_PI;
      pts.push([cx + r * Math.cos(a), y, cz + r * Math.sin(a)]);
    }
    return pts;
  }
  function octa(sh, c, r, style) {
    var t = [c[0], c[1] + r, c[2]], b = [c[0], c[1] - r, c[2]];
    var xp = [c[0] + r, c[1], c[2]], xn = [c[0] - r, c[1], c[2]];
    var zp = [c[0], c[1], c[2] + r], zn = [c[0], c[1], c[2] - r];
    add(sh, [t, xp, b, xn], style, true);
    add(sh, [t, zp, b, zn], style, true);
    add(sh, [xp, zp, xn, zn], style, true);
  }

  function ringShapes(sh) {
    add(sh, ring3(0, -0.58, 0, 1.03, 48), 1, true);
    add(sh, ring3(0, -0.58, 0, 0.9, 40), 2, true);
    for (var i = 0; i < 12; i++) {
      var a = i * Math.PI / 6, c = Math.cos(a), s = Math.sin(a);
      add(sh, [[1.03 * c, -0.58, 1.03 * s], [1.12 * c, -0.58, 1.12 * s]], 0);
    }
  }

  // 01 Several agents share one predicted world.
  var AGENTS = [
    { cx: -0.22, cz: 0.08, r: 0.5, w: 0.5, ph: 0.3 },
    { cx: 0.3, cz: -0.22, r: 0.36, w: -0.66, ph: 2.2 },
    { cx: 0.05, cz: 0.4, r: 0.27, w: 0.85, ph: 4.1 }
  ];
  var LAYER_GAP = 0.56, LAYER_STEP = 1.1;                // height and seconds between predicted frames

  function modelWorld(t, sh) {
    var g = -0.55, i, k, n, pts, tri = [[], [], []];
    for (i = -3; i <= 3; i++) {                            // the scene now
      add(sh, [[i * 0.3, g, -0.9], [i * 0.3, g, 0.9]], 0);
      add(sh, [[-0.9, g, i * 0.3], [0.9, g, i * 0.3]], 0);
    }
    for (k = 1; k <= 2; k++) {                             // two frames the model predicts
      var y = g + LAYER_GAP * k, e = 0.82;
      add(sh, [[-e, y, -e], [e, y, -e], [e, y, e], [-e, y, e]], 2, true);
      add(sh, [[-e, y, 0], [e, y, 0]], 0);
      add(sh, [[0, y, -e], [0, y, e]], 0);
    }
    AGENTS.forEach(function (ag) {
      function pos(tt, yy) {
        var a = ag.ph + ag.w * tt;
        return [ag.cx + ag.r * Math.cos(a), yy, ag.cz + ag.r * Math.sin(a)];
      }
      pts = [];
      for (n = 9; n >= 0; n--) pts.push(pos(t - n * 0.2, g + 0.012));
      add(sh, pts, 1);                                     // where it has been
      pts = [];
      for (n = 0; n <= 12; n++) pts.push(pos(t + n / 6 * LAYER_STEP, g + 0.012 + n / 6 * LAYER_GAP));
      add(sh, pts, 2);                                     // its path up through the predicted frames
      var p = pos(t, g), b = 0.06, apex = [p[0], g + 0.17, p[2]];
      var base = [[p[0] - b, g, p[2] - b], [p[0] + b, g, p[2] - b], [p[0] + b, g, p[2] + b], [p[0] - b, g, p[2] + b]];
      add(sh, base, 3, true);
      add(sh, [base[0], apex, base[2]], 3);
      add(sh, [base[1], apex, base[3]], 3);
      tri[0].push([p[0], g + 0.012, p[2]]);
      for (k = 1; k <= 2; k++) {
        var q = pos(t + k * LAYER_STEP, g + LAYER_GAP * k), d = 0.055;
        add(sh, [[q[0] - d, q[1], q[2]], [q[0], q[1], q[2] - d], [q[0] + d, q[1], q[2]], [q[0], q[1], q[2] + d]], 1, true);
        tri[k].push(q);
      }
    });
    add(sh, tri[0], 4, true);                              // the agents stay related in every frame
    add(sh, tri[1], 0, true);
    add(sh, tri[2], 0, true);
  }

  // 02 A body follows the pose its model imagined.
  function armPose(tt) {
    return {
      q0: 0.55 * Math.sin(0.45 * tt),
      q1: 0.35 + 0.3 * Math.sin(0.8 * tt),
      q2: 0.95 + 0.4 * Math.sin(1.1 * tt + 0.8)
    };
  }
  function dir3(yw, p) { return [Math.sin(p) * Math.cos(yw), Math.cos(p), Math.sin(p) * Math.sin(yw)]; }
  function armJoints(q) {
    var j0 = [0, -0.38, 0];
    var j1 = v3(j0, dir3(q.q0, q.q1), 0.75);
    var j2 = v3(j1, dir3(q.q0, q.q1 + q.q2), 0.55);
    var j3 = v3(j2, dir3(q.q0, q.q1 + q.q2 + 0.45), 0.17);
    return [j0, j1, j2, j3];
  }
  function prism(sh, a, b, n1, w, style) {
    var ax = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    var n2 = [ax[1] * n1[2] - ax[2] * n1[1], ax[2] * n1[0] - ax[0] * n1[2], ax[0] * n1[1] - ax[1] * n1[0]];
    var m = Math.hypot(n2[0], n2[1], n2[2]) || 1;
    n2 = [n2[0] / m, n2[1] / m, n2[2] / m];
    var corners = [[1, 1], [1, -1], [-1, -1], [-1, 1]], A = [], B = [];
    for (var k = 0; k < 4; k++) {
      var off = v3(v3([0, 0, 0], n1, corners[k][0] * w), n2, corners[k][1] * w);
      A.push(v3(a, off, 1)); B.push(v3(b, off, 1));
    }
    add(sh, A, style, true);
    add(sh, B, style, true);
    for (k = 0; k < 4; k++) add(sh, [A[k], B[k]], style);
  }

  function modelArm(t, sh, dots) {
    var g = -0.55, te = t - 0.3, i, tau, pts;
    var q = armPose(te), J = armJoints(q);
    var n1 = [-Math.sin(q.q0), 0, Math.cos(q.q0)];
    add(sh, ring3(0, g, 0, 0.4, 24), 1, true);
    add(sh, ring3(0, -0.38, 0, 0.24, 18), 1, true);
    for (i = 0; i < 4; i++) {
      var a = i * Math.PI / 2 + q.q0;
      add(sh, [[0.4 * Math.cos(a), g, 0.4 * Math.sin(a)], [0.24 * Math.cos(a), -0.38, 0.24 * Math.sin(a)]], 1);
    }
    prism(sh, J[0], J[1], n1, 0.065, 1);
    prism(sh, J[1], J[2], n1, 0.05, 1);
    add(sh, [v3(J[3], n1, 0.075), v3(J[2], n1, 0.075), v3(J[2], n1, -0.075), v3(J[3], n1, -0.075)], 1);
    dots.push({ p: J[1], r: 2.6, s: 3 }, { p: J[2], r: 2.2, s: 3 }, { p: J[3], r: 3, s: 3 });
    add(sh, armJoints(armPose(te + 0.85)), 2);             // the pose imagined for a moment ahead
    pts = [];
    for (tau = 0; tau <= 1.81; tau += 0.15) pts.push(armJoints(armPose(te + tau))[3]);
    add(sh, pts, 2);                                       // imagined path of the hand
    pts = [];
    for (tau = -1.8; tau <= 0.001; tau += 0.15) {
      var p = armJoints(armPose(te + tau))[3];
      pts.push([p[0], p[1] + 0.04 * Math.sin(5 * (te + tau)) * Math.min(1, -tau / 0.45), p[2]]);
    }
    add(sh, pts, 3);                                       // the path it actually took
  }

  // 03 One planner, three different bodies.
  function modelTeam(t, sh, dots) {
    var g = -0.55, top = [0, 0.82, 0], up = [0, 1, 0], mids = [], i;
    octa(sh, top, 0.15, 3);
    add(sh, ring3(0, 0.82, 0, 0.3, 20), 0, true);
    for (i = 0; i < 3; i++) {
      var a = i * TWO_PI / 3 + Math.PI / 2, c = Math.cos(a), s = Math.sin(a);
      var bp = [0.7 * c, g, 0.7 * s], mid = [0.4 * c, 0.22, 0.4 * s];
      var inw = [-c, 0, -s], tan = [-s, 0, c], head;
      add(sh, ring3(bp[0], g, bp[2], 0.24, 14), 0, true);
      if (i === 0) {                                       // arm
        var p1 = v3(bp, up, 0.26);
        var p2 = v3(v3(p1, inw, 0.15), up, 0.13);
        var p3 = v3(v3(p2, inw, 0.1), up, -0.07);
        add(sh, [bp, p1, p2, p3], 1);
        add(sh, ring3(bp[0], g, bp[2], 0.07, 8), 1, true);
        head = p2;
      } else if (i === 1) {                                // quadruped
        var c0 = v3(bp, up, 0.2), lo = [], hi = [], k;
        var sx = [1, 1, -1, -1], sz = [1, -1, -1, 1];
        for (k = 0; k < 4; k++) {
          var corner = v3(v3(c0, tan, 0.16 * sx[k]), inw, 0.07 * sz[k]);
          lo.push(v3(corner, up, -0.045)); hi.push(v3(corner, up, 0.045));
          add(sh, [lo[k], [lo[k][0], g, lo[k][2]]], 1);
          add(sh, [lo[k], hi[k]], 1);
        }
        add(sh, lo, 1, true);
        add(sh, hi, 1, true);
        var nose = v3(v3(c0, tan, 0.16), up, 0.045);
        add(sh, [nose, v3(v3(nose, tan, 0.08), up, 0.07)], 1);
        head = v3(c0, up, 0.045);
      } else {                                             // humanoid
        var hip = v3(bp, up, 0.26), neck = v3(bp, up, 0.5), sho = v3(bp, up, 0.45), hc = v3(bp, up, 0.58);
        add(sh, [v3(bp, tan, 0.08), hip, v3(bp, tan, -0.08)], 1);
        add(sh, [hip, neck], 1);
        add(sh, [v3(v3(sho, tan, 0.14), up, -0.17), sho, v3(v3(sho, tan, -0.14), up, -0.17)], 1);
        add(sh, [v3(hc, up, 0.06), v3(hc, tan, 0.05), v3(hc, up, -0.06), v3(hc, tan, -0.05)], 1, true);
        head = v3(bp, up, 0.64);
      }
      add(sh, [top, mid], 1);
      add(sh, [mid, head], 1);
      octa(sh, mid, 0.065, 1);
      mids.push(mid);
      // Plans come down slowly, control signals quickly.
      dots.push({ p: mix3(top, mid, frac(t / 2.6 + i / 3)), r: 2.8, s: 3 });
      dots.push({ p: mix3(mid, head, frac(t / 0.7 + i * 0.37)), r: 1.9, s: 3 });
    }
    add(sh, mids, 2, true);
  }

  // 04 A policy climbs a reward landscape.
  function height(x, z) {
    return -0.55 +
      1.15 * Math.exp(-((x - 0.25) * (x - 0.25) + (z - 0.1) * (z - 0.1)) / 0.5) +
      0.5 * Math.exp(-((x + 0.5) * (x + 0.5) + (z + 0.5) * (z + 0.5)) / 0.07);
  }
  function climb(x, z, swirl) {
    var pts = [], e = 0.01;
    for (var i = 0; i < 80; i++) {
      pts.push([x, height(x, z) + 0.02, z]);
      var gx = (height(x + e, z) - height(x - e, z)) / (2 * e);
      var gz = (height(x, z + e) - height(x, z - e)) / (2 * e);
      var m = Math.hypot(gx, gz);
      if (m < 0.08) break;
      var step = 0.045 * Math.min(1, m / 0.6);
      x += (gx - gz * swirl) / m * step;
      z += (gz + gx * swirl) / m * step;
    }
    return pts;
  }
  var PATHS = null;
  var LAND = 0.78;                                       // shrink the landscape to sit inside the ring
  function land(p) { return [p[0] * LAND, p[1], p[2] * LAND]; }

  function modelReward(t, sh, dots) {
    var i, j, pts;
    if (!PATHS) {
      PATHS = [climb(-0.8, 0.78, 0.35), climb(0.82, -0.78, -0.3), climb(-0.85, -0.7, 0.1)].map(function (path) {
        return path.map(land);
      });
    }
    for (i = 0; i <= 10; i++) {
      var c = -0.9 + 0.18 * i, along = [], across = [];
      for (j = 0; j <= 10; j++) {
        var d = -0.9 + 0.18 * j;
        along.push(land([c, height(c, d), d]));
        across.push(land([d, height(d, c), c]));
      }
      add(sh, along, 0);
      add(sh, across, 0);
    }
    add(sh, PATHS[1], 2);                                  // earlier attempts
    add(sh, PATHS[2], 2);
    dots.push({ p: PATHS[1][PATHS[1].length - 1], r: 2, s: 1 });
    dots.push({ p: PATHS[2][PATHS[2].length - 1], r: 2, s: 1 });
    var main = PATHS[0];
    var n = Math.max(2, Math.round(Math.min(1, frac(t / 6.5) * 1.3) * (main.length - 1)) + 1);
    pts = main.slice(0, n);
    add(sh, pts, 3);                                       // the current policy
    dots.push({ p: pts[n - 1], r: 3.2, s: 3 });
    var peak = land([0.25, height(0.25, 0.1), 0.1]);
    add(sh, [peak, [peak[0], peak[1] + 0.3, peak[2]]], 1);
    octa(sh, [peak[0], peak[1] + 0.36, peak[2]], 0.055, 1);
  }

  var MODELS = [modelWorld, modelArm, modelTeam, modelReward];
  var STYLES = [
    { c: 'holo', a: 0.3, w: 1, d: null, glow: false },
    { c: 'holo', a: 0.95, w: 1.35, d: null, glow: true },
    { c: 'holo', a: 0.75, w: 1.2, d: [4, 4], glow: false },
    { c: 'gold', a: 1, w: 1.7, d: null, glow: true },
    { c: 'gold', a: 0.75, w: 1.2, d: [3, 4], glow: false }
  ];

  function project(p) {
    var x1 = p[0] * cyw + p[2] * syw, z1 = -p[0] * syw + p[2] * cyw;
    var y1 = p[1] * cp - z1 * sp, z2 = p[1] * sp + z1 * cp;
    var s = FOCAL / (FOCAL + z2);
    return [holoC.x + x1 * R * s, holoC.y - (y1 - 0.2) * R * s, z2, s];
  }

  // --------------------------------------------------------------- drawing

  function label(str, x, y, px, color, align, alpha) {
    ctx.font = '500 ' + Math.max(px, 9.5 / u) + 'px "IBM Plex Mono", ui-monospace, Menlo, Consolas, monospace';
    ctx.textAlign = align || 'left';
    ctx.textBaseline = 'middle';
    ctx.globalAlpha = alpha == null ? 1 : alpha;
    ctx.fillStyle = color;
    ctx.fillText(str, x, y);
    ctx.globalAlpha = 1;
  }

  function drawBench() {
    var x, i;
    ctx.strokeStyle = colors.line;
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(0, bench); ctx.lineTo(VW, bench); ctx.stroke();
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (x = 8, i = 0; x < VW; x += 16, i++) {
      ctx.moveTo(x, bench + 4); ctx.lineTo(x, bench + (i % 5 ? 8 : 12));
    }
    ctx.stroke();
    for (i = 0; i < N; i++) {
      ctx.strokeStyle = rgba(colors.holo, 0.5);
      ctx.lineWidth = 1.2;
      ctx.strokeRect(slots[i] - 11, bench - 3, 22, 3);
      label(pad2(i + 1), slots[i], bench + 27, 10.5, i === want ? colors.gold : colors.muted, 'center');
    }
    label('PROJECTOR', pad.x, bench + 27, 10.5, colors.muted, 'center');
  }

  function drawPad() {
    var px = pad.x, top = bench - 9, k = holo.k;
    ctx.fillStyle = colors.panel;
    ctx.strokeStyle = rgba(colors.holo, 0.6);
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(px - 52, bench); ctx.lineTo(px - 45, top); ctx.lineTo(px + 45, top); ctx.lineTo(px + 52, bench);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = rgba(colors.holo, 0.1 + 0.5 * k);
    ctx.beginPath(); ctx.ellipse(px, top, 34, 3.5, 0, 0, TWO_PI); ctx.fill(); ctx.stroke();
  }

  function drawCore(x, y, lit, carried) {
    var r = 10.5, i;
    if (lit) {
      var g = ctx.createRadialGradient(x, y, 0, x, y, 26);
      g.addColorStop(0, rgba(colors.gold, 0.45));
      g.addColorStop(1, rgba(colors.gold, 0));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, 26, 0, TWO_PI); ctx.fill();
    }
    ctx.beginPath();
    for (i = 0; i < 6; i++) {
      var a = -Math.PI / 2 + i * Math.PI / 3;
      ctx[i ? 'lineTo' : 'moveTo'](x + r * Math.cos(a), y + r * Math.sin(a));
    }
    ctx.closePath();
    ctx.fillStyle = colors.bg;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = lit || carried ? colors.gold : rgba(colors.holo, 0.85);
    ctx.stroke();
    ctx.fillStyle = lit || carried ? colors.gold : rgba(colors.holo, 0.6);
    ctx.beginPath(); ctx.arc(x, y, 3.2, 0, TWO_PI); ctx.fill();
  }

  function drawCone(ring, rx) {
    var k = holo.k, top = bench - 9, px = pad.x;
    if (k <= 0.001) return;
    var g = ctx.createLinearGradient(0, top, 0, ring[1]);
    g.addColorStop(0, rgba(colors.holo, 0.24 * k));
    g.addColorStop(1, rgba(colors.holo, 0.03 * k));
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(px - 32, top); ctx.lineTo(px + 32, top); ctx.lineTo(ring[0] + rx, ring[1]); ctx.lineTo(ring[0] - rx, ring[1]);
    ctx.closePath();
    ctx.fillStyle = g;
    ctx.fill();
    if (easy()) { ctx.restore(); return; }               // lighter levels keep the beam and drop its detail
    ctx.clip();
    ctx.strokeStyle = rgba(colors.holo, 0.07 * k);       // scan lines drifting up the beam
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (var y = top - frac(time * 2.4) * 6; y > ring[1]; y -= 6) {
      ctx.moveTo(px - holoC.r, y); ctx.lineTo(px + holoC.r, y);
    }
    ctx.stroke();
    ctx.restore();
    // Dust in the beam.
    ctx.fillStyle = colors.holo;
    for (var i = 0; i < 10; i++) {
      var f = frac(i * 0.37 + time * (0.11 + 0.013 * i));
      var half = lerp(32, rx, f) * 0.85;
      ctx.globalAlpha = Math.sin(Math.PI * f) * 0.55 * k;
      ctx.beginPath();
      ctx.arc(px + Math.sin(i * 12.9898) * half, lerp(top, ring[1], f), 1.1, 0, TWO_PI);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    var halo = ctx.createRadialGradient(holoC.x, holoC.y, 0, holoC.x, holoC.y, holoC.r * 1.25);
    halo.addColorStop(0, rgba(colors.holo, 0.1 * k));
    halo.addColorStop(1, rgba(colors.holo, 0));
    ctx.fillStyle = halo;
    ctx.beginPath(); ctx.arc(holoC.x, holoC.y, holoC.r * 1.25, 0, TWO_PI); ctx.fill();
  }

  function strokeShape(pts, closed) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    if (closed) ctx.closePath();
    ctx.stroke();
  }

  function drawHologram() {
    var k = holo.k;
    cyw = Math.cos(yaw); syw = Math.sin(yaw);
    var ring = project([0, -0.58, 0]), rx = 1.03 * R * ring[3];
    drawCone(ring, rx);
    if (k <= 0.001) return;

    drawDial(k);
    var shapes = [], dots = [], i, j;
    ringShapes(shapes);
    MODELS[holo.index % MODELS.length](time, shapes, dots);

    var flicker = 1;
    if (!reduceQuery.matches) {
      flicker = 0.94 + 0.06 * Math.sin(time * 31) * Math.sin(time * 4.7);
      if (k < 1) flicker *= 0.72 + 0.28 * Math.sin(time * 85);
    }
    ctx.lineJoin = 'round';
    ctx.lineCap = 'butt';
    for (i = 0; i < shapes.length; i++) {
      var sh = shapes[i], st = STYLES[sh.s], pts = [], depth = 0, ymin = 9;
      for (j = 0; j < sh.p.length; j++) {
        var q = project(sh.p[j]);
        pts.push(q); depth += q[2];
        if (sh.p[j][1] < ymin) ymin = sh.p[j][1];
      }
      depth /= pts.length;
      // The model draws itself from the floor up while the projector starts.
      var reveal = clamp((k - (ymin + 0.6) / 1.7 * 0.75) / 0.25, 0, 1);
      var alpha = st.a * clamp(1 - (depth + 1) * 0.28, 0.42, 1) * reveal * flicker;
      if (alpha <= 0.004) continue;
      ctx.strokeStyle = colors[st.c];
      if (st.glow && !easy()) {                           // the soft second stroke is the costly half
        ctx.globalAlpha = alpha * 0.16;
        ctx.lineWidth = st.w + 3.4;
        strokeShape(pts, sh.c);
      }
      ctx.globalAlpha = alpha;
      ctx.lineWidth = st.w;
      if (st.d) ctx.setLineDash(st.d);
      strokeShape(pts, sh.c);
      if (st.d) ctx.setLineDash([]);
    }
    for (i = 0; i < dots.length; i++) {
      var dp = project(dots[i].p), dr = dots[i].r * dp[3];
      ctx.fillStyle = colors[STYLES[dots[i].s].c];
      ctx.globalAlpha = 0.22 * k * flicker;
      ctx.beginPath(); ctx.arc(dp[0], dp[1], dr * 2.6, 0, TWO_PI); ctx.fill();
      ctx.globalAlpha = k * flicker;
      ctx.beginPath(); ctx.arc(dp[0], dp[1], dr, 0, TWO_PI); ctx.fill();
    }
    ctx.globalAlpha = 1;

    if (holo.on && k < 1) {                                // scan bar while starting up
      ctx.strokeStyle = colors.holo;
      ctx.globalAlpha = (1 - k) * 0.9;
      ctx.lineWidth = 1.5;
      var sy = lerp(ring[1], holoC.y - R * 0.9, k);
      ctx.beginPath(); ctx.moveTo(holoC.x - R, sy); ctx.lineTo(holoC.x + R, sy); ctx.stroke();
      ctx.globalAlpha = 1;
    }
    var card = cards[holo.index];
    var tag = (card && card.getAttribute('data-tag')) || '';
    label(tag.toUpperCase(), VW - 14, 17.5, 11, colors.holo, 'right', k);
  }

  // Gauge rings turning slowly behind the projection.
  function drawDial(k) {
    var cx = holoC.x, cy = holoC.y + 12, r1 = holoC.r * 1.16, r2 = holoC.r * 1.08, i, a;
    var still = reduceQuery.matches;
    var a0 = still ? 0.4 : time * 0.12, b0 = still ? -0.9 : -time * 0.2;
    ctx.strokeStyle = colors.holo;
    ctx.lineWidth = 1.2;
    ctx.globalAlpha = 0.32 * k;
    for (i = 0; i < 3; i++) {
      ctx.beginPath();
      ctx.arc(cx, cy, r1, a0 + i * TWO_PI / 3, a0 + i * TWO_PI / 3 + 1.25);
      ctx.stroke();
    }
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.45 * k;
    ctx.beginPath();
    for (i = 0; i < 25; i++) {
      a = b0 + i * 0.07;
      var inner = r2 - (i % 4 ? 4 : 9);
      ctx.moveTo(cx + r2 * Math.cos(a), cy + r2 * Math.sin(a));
      ctx.lineTo(cx + inner * Math.cos(a), cy + inner * Math.sin(a));
    }
    ctx.stroke();
    ctx.fillStyle = colors.gold;
    ctx.globalAlpha = 0.9 * k;
    for (i = 0; i < 3; i++) {
      a = a0 + i * TWO_PI / 3 + 1.25;
      ctx.beginPath(); ctx.arc(cx + r1 * Math.cos(a), cy + r1 * Math.sin(a), 2.2, 0, TWO_PI); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function bar(x1, y1, x2, y2, w) {
    ctx.lineCap = 'round';
    ctx.strokeStyle = colors.gold;
    ctx.lineWidth = w + 3.2;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    ctx.strokeStyle = colors.red;
    ctx.lineWidth = w;
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    var len = Math.hypot(x2 - x1, y2 - y1) || 1;
    var nx = (y2 - y1) / len * w * 0.24, ny = -(x2 - x1) / len * w * 0.24;
    ctx.strokeStyle = 'rgba(255,255,255,0.2)';
    ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(x1 + nx, y1 + ny); ctx.lineTo(x2 + nx, y2 + ny); ctx.stroke();
    ctx.lineCap = 'butt';
  }

  function joint(x, y, r) {
    ctx.fillStyle = colors.panel;
    ctx.strokeStyle = colors.gold;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, r, 0, TWO_PI); ctx.fill(); ctx.stroke();
    var g = ctx.createRadialGradient(x, y, 0, x, y, r * 0.95);
    g.addColorStop(0, rgba(colors.holo, 0.9));
    g.addColorStop(0.35, rgba(colors.holo, 0.35));
    g.addColorStop(1, rgba(colors.holo, 0));
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(x, y, r * 0.95, 0, TWO_PI); ctx.fill();
  }

  function drawArm() {
    var idle = !busy && !reduceQuery.matches ? 1 : 0;
    var a1 = arm.a1 + idle * 0.02 * Math.sin(time * 0.9);
    var a2 = arm.a2 + idle * 0.04 * Math.sin(time * 0.7 + 1);
    var ex = S.x + L1 * Math.cos(a1), ey = S.y + L1 * Math.sin(a1);
    var wx = ex + L2 * Math.cos(a2), wy = ey + L2 * Math.sin(a2);

    ctx.fillStyle = colors.panel;
    ctx.strokeStyle = colors.gold;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(S.x - 31, bench); ctx.lineTo(S.x - 18, S.y + 9); ctx.lineTo(S.x + 18, S.y + 9); ctx.lineTo(S.x + 31, bench);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.strokeStyle = rgba(colors.gold, 0.4);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(S.x - 22, bench - 12); ctx.lineTo(S.x + 22, bench - 12);
    ctx.moveTo(S.x - 25, bench - 6); ctx.lineTo(S.x + 25, bench - 6);
    ctx.stroke();

    bar(S.x, S.y, ex, ey, 14);
    bar(ex, ey, wx, wy, 10);
    joint(S.x, S.y, 11);
    joint(ex, ey, 8.5);

    if (arm.holding >= 0) drawCore(wx, wy + GRIP, false, true);
    var o = lerp(15.5, 10.2, arm.grip);
    ctx.strokeStyle = colors.steel;
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(wx, wy + 4); ctx.lineTo(wx, wy + 12);
    ctx.moveTo(wx - 16, wy + 12); ctx.lineTo(wx + 16, wy + 12);
    ctx.moveTo(wx - o, wy + 12); ctx.lineTo(wx - o, wy + GRIP + 7); ctx.lineTo(wx - o + 3.5, wy + GRIP + 10);
    ctx.moveTo(wx + o, wy + 12); ctx.lineTo(wx + o, wy + GRIP + 7); ctx.lineTo(wx + o - 3.5, wy + GRIP + 10);
    ctx.stroke();
    ctx.lineCap = 'butt';
    joint(wx, wy, 6);
  }

  function drawStatus() {
    var word = phase === 'project' ? 'PROJECTING ' : phase === 'return' ? 'RETURNING ' : 'FETCHING ';
    var color = phase === 'project' ? colors.holo : colors.gold;
    ctx.fillStyle = color;
    ctx.fillRect(12, 14, 6, 6);
    label(word + pad2(phaseIdx + 1), 25, 17.5, 11, color, 'left');
    if (narrow) return;
    // The arm's own joint angles, as it moves.
    function deg(a) {
      var d = wrap(a) * 180 / Math.PI;
      return (d < 0 ? '-' : '+') + Math.abs(d).toFixed(1).padStart(5, '0') + '\u00B0';
    }
    var hand = arm.holding >= 0 ? 'HOLD ' + pad2(arm.holding + 1) : arm.grip > 0.5 ? 'CLOSED' : 'OPEN';
    label('J1   ' + deg(arm.a1), 25, 37, 10.5, colors.muted, 'left');
    label('J2   ' + deg(arm.a2), 25, 52, 10.5, colors.muted, 'left');
    label('GRIP ' + hand, 25, 67, 10.5, colors.muted, 'left');
  }

  // At the lite and off levels (factory/boot.js) this scene runs at half the frame rate.
  function easy() { return !!window.__fx && window.__fx.level !== 'full'; }

  // What the 3D overlay (factory/main.js) needs to stand a real arm in this scene.
  var shared = { where: where };
  function share() {
    var idle = !busy && !reduceQuery.matches && !easy() ? 1 : 0;
    shared.canvas = canvas; shared.u = u; shared.where = where; shared.slots = slots;
    shared.Sx = S.x; shared.Sy = S.y; shared.L1 = L1; shared.L2 = L2; shared.GRIP = GRIP;
    shared.a1 = arm.a1 + idle * 0.02 * Math.sin(time * 0.9);
    shared.a2 = arm.a2 + idle * 0.04 * Math.sin(time * 0.7 + 1);
    shared.grip = arm.grip; shared.slotY = slotY(); shared.padX = pad.x; shared.padY = padY(); shared.bench = bench;
    shared.holoK = holo.k; shared.holoOn = holo.on;
    window.__workshop = shared;
    window.dispatchEvent(new Event('workshop:change'));
  }

  function draw() {
    if (!S) return;
    // With the overlay running, the arm, the cores and the projector are real 3D objects.
    var solid = !(window.__factory3d && window.__factory3d.active);
    var dpr = canvas.width / W;
    ctx.setTransform(dpr * u, 0, 0, dpr * u, 0, 0);
    ctx.clearRect(0, 0, VW, VH);
    drawBench();
    if (solid) drawPad();
    drawHologram();
    if (solid) {
      for (var i = 0; i < N; i++) {
        if (where[i] === 'slot') drawCore(slots[i], slotY(), false, false);
        else if (where[i] === 'pad') drawCore(pad.x, padY(), holo.on, false);
      }
      drawArm();
    }
    drawStatus();
    share();
  }

  // ------------------------------------------------------------------ loop

  function update(dt) {
    time += dt;
    advanceArm(dt);
    holo.k = holo.on ? Math.min(1, holo.k + dt / 0.9) : Math.max(0, holo.k - dt / 0.25);
    if (!dragging) {
      yawVel += (0.32 - yawVel) * Math.min(1, dt * 1.2);
      yaw += yawVel * dt;
    }
    // Left alone, the arm works through the four areas in turn.
    if (!busy && holo.on && time - holo.since > (easy() ? 30 : 12) && time - lastUser > 30) select((onPad + 1) % N, false);
  }

  function frame(now) {
    rafId = 0;
    if (!lastFrame) lastFrame = now;
    if (easy() && now - lastFrame < 45) { schedule(); return; }      // about 20 frames a second
    var dt = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;
    update(dt);
    draw();
    schedule();
  }

  // At the off level the scene holds still until something happens: a selection, a drag, or the
  // pointer resting on it. Nothing is drawn in between.
  function resting() {
    return !!window.__fx && window.__fx.level === 'off' && !busy && !cur && !queue.length && !dragging && !hovering &&
      (holo.on ? holo.k >= 1 : holo.k <= 0) && Math.abs(yawVel - 0.32) < 0.03;
  }

  function schedule() {
    if (rafId || reduceQuery.matches || !visible || document.hidden || !S) return;
    if (resting()) { lastFrame = 0; return; }
    rafId = requestAnimationFrame(frame);
  }

  function stop() {
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    lastFrame = 0;
  }

  function resize() {
    var w = Math.round(canvas.getBoundingClientRect().width);
    if (!w || (w === W && S)) return;
    var first = !S, wasNarrow = narrow;
    W = w;
    layout();
    var h = Math.round(W * VH / VW);
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.style.height = h + 'px';
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(h * dpr);
    if (first) snapTo(0, reduceQuery.matches ? 1 : 0);
    else if (wasNarrow !== narrow) snapTo(want, 1);
    draw();
    schedule();
  }

  // ----------------------------------------------------------- interaction

  function toScene(e) {
    var r = canvas.getBoundingClientRect();
    return { x: (e.clientX - r.left) / u, y: (e.clientY - r.top) / u };
  }
  function slotAt(p) {
    if (p.y < bench - 46 || p.y > bench + 40) return -1;
    for (var i = 0; i < N; i++) if (where[i] === 'slot' && Math.abs(p.x - slots[i]) < 20) return i;
    return -1;
  }
  function overHologram(p) {
    return Math.abs(p.x - holoC.x) < holoC.r + 12 && p.y < bench - 50 && p.y > holoC.y - holoC.r - 16;
  }

  canvas.addEventListener('pointerdown', function (e) {
    if (!S) return;
    var p = toScene(e), i = slotAt(p);
    if (i >= 0) { select(i, true); return; }
    if (overHologram(p) && holo.k > 0.5) {
      dragging = true; dragX = e.clientX; dragV = 0;
      lastUser = time;
      schedule();
      if (canvas.setPointerCapture) canvas.setPointerCapture(e.pointerId);
      canvas.style.cursor = 'grabbing';
    }
  });
  canvas.addEventListener('pointerenter', function () { hovering = true; schedule(); });
  canvas.addEventListener('pointerleave', function () { hovering = false; });
  window.addEventListener('fx:level', function () {
    // After the overlay has reacted: it decides whether the arm here is drawn in 2D.
    setTimeout(function () { lastFrame = 0; draw(); schedule(); }, 0);
  });
  canvas.addEventListener('pointermove', function (e) {
    if (!S) return;
    if (dragging) {
      var dx = e.clientX - dragX;
      dragX = e.clientX;
      yaw -= dx * 0.012;
      dragV = lerp(dragV, -dx * 0.72, 0.5);
      if (reduceQuery.matches) draw();
      return;
    }
    var p = toScene(e);
    canvas.style.cursor = slotAt(p) >= 0 ? 'pointer' : overHologram(p) && holo.k > 0.5 ? 'grab' : '';
  });
  function endDrag() {
    if (!dragging) return;
    dragging = false;
    yawVel = clamp(dragV, -5, 5);
    canvas.style.cursor = '';
  }
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  cards.forEach(function (card, i) {
    card._state = card.querySelector('.state');
    card._pick = card.querySelector('.pick');
    if (card._pick) card._pick.addEventListener('click', function () { select(i, true); });
  });

  function applyMotionPreference() {
    root.classList.toggle('is-static', reduceQuery.matches);
    if (!S) return;
    if (reduceQuery.matches) { stop(); snapTo(want, 1); draw(); } else { schedule(); }
  }
  if (reduceQuery.addEventListener) reduceQuery.addEventListener('change', applyMotionPreference);
  else if (reduceQuery.addListener) reduceQuery.addListener(applyMotionPreference);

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
  root.classList.toggle('is-static', reduceQuery.matches);
  resize();
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () { draw(); });
  }
})();
