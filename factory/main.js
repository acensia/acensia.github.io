/* Factory overlay.
   A transparent WebGL canvas sits over the page. Its camera is set up so that the page plane
   (z = 0) lines up with the page pixel for pixel, which lets real 3D machinery work on DOM
   elements: arms on side rails weld the heading rules and drive bolts into the panels, and a
   floor arm carries the cores of the Research interests scene (workshop.js stays its brain).
   boot.js decides whether this file is loaded at all, and at which level it runs. */
import * as THREE from 'three';
import { makeTextures, makeMaterials, makeEnvironment, buildArm, Bin, box, at } from './kit.js';
import { Sparks, Seams, Smoke, Glows, Bolts } from './fx.js';

const reduce = window.matchMedia('(prefers-reduced-motion: reduce)');
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, k) => a + (b - a) * k;
const ease = k => k * k * (3 - 2 * k);
const FOV = 35, HOVER = 54, SHANK = 17, LEN1 = 150, LEN2 = 128;

/* Two ways to run.
   full: four arms, shadows, haze, 60 frames a second, arms never quite still.
   lite: one arm a side working one at a time, no shadows or haze, 30 frames a second at screen
         resolution, 10 while a seam is only cooling, and nothing drawn at all while the arms rest. */
const PROFILES = {
  full: { ratio: 1.75, shadows: true, lanes: 2, fps: 60, haze: true, sway: true, rest: [0.25, 0.7], sparks: 1, cool: 1, slow: 0.037 },
  lite: { ratio: 1, shadows: false, lanes: 1, fps: 30, haze: false, sway: false, solo: true, rest: [3, 4], sparks: 0.45, cool: 2.2, slow: 0.07 }
};

function start() {
  const fx = window.__fx || { level: 'full' };
  if (fx.level === 'off') return;
  // Ask the browser first: three.js logs errors of its own when it cannot get a context.
  const gl = window.WebGL2RenderingContext ? document.createElement('canvas').getContext('webgl2') : null;
  if (!gl) return;
  // No graphics chip, only a software renderer: unless the visitor asked for 3D, leave it off.
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const chip = info ? String(gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) : '';
  if (fx.guessed && /swiftshader|llvmpipe|software|basic render/i.test(chip)) { if (fx.note) fx.note('off'); return; }
  const canvas = document.createElement('canvas');
  canvas.className = 'factory';
  canvas.setAttribute('aria-hidden', 'true');
  let Q = PROFILES[fx.level === 'lite' ? 'lite' : 'full'];
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: Q === PROFILES.full, alpha: true, powerPreference: Q === PROFILES.full ? 'high-performance' : 'low-power' });
  } catch (e) { return; }
  document.body.appendChild(canvas);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  scene.environment = makeEnvironment(renderer);
  scene.environmentIntensity = 1;
  const camera = new THREE.PerspectiveCamera(FOV, 1, 20, 5000);
  const tex = makeTextures(), mats = makeMaterials(tex);

  const key = new THREE.DirectionalLight(0xdce8ff, 2.4);
  key.shadow.bias = -0.0006; key.shadow.normalBias = 1.5; key.shadow.radius = 5;
  const rim = new THREE.DirectionalLight(0xff9450, 0.9);
  scene.add(key, key.target, rim, rim.target);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.42, depthWrite: false }));
  floor.receiveShadow = true;
  scene.add(floor);

  const sparks = new Sparks(scene, tex), seams = new Seams(scene, tex), smoke = new Smoke(scene, tex);
  const glows = new Glows(scene, tex);
  const bolts = new Bolts(scene, new THREE.MeshStandardMaterial({ color: 0x7f868d, metalness: 1, roughness: 0.3 }));

  const V = { vw: 0, vh: 0, docH: 0, scrollY: 0, s: 1, left: 0, right: 0, colL: 0, colR: 0, out: 160, mobile: false };
  const perf = { acc: 0, n: 0, since: 0, streak: false, warm: performance.now() + 4000 };
  const stats = { rendered: 0, skipped: 0, calls: 0, triangles: 0, level: fx.level };
  let boltItems = [], seamItems = [], rails = null, t = 0, last = 0, raf = 0, armScale = 0, steamAt = 2.5;
  let off = false, force = 4, hotAt = -99, drawnScroll = -1, drawnAt = -99, nextJobAt = 0, scrolledAt = -1e9;
  const tmp = new THREE.Vector3(), tmp2 = new THREE.Vector3();

  // ------------------------------------------------------------ side arms

  const sideArms = [['L', 'weld', 0], ['L', 'drive', 1], ['R', 'drive', 0], ['R', 'weld', 1]].map(([side, tool, lane]) => ({
    side, tool, lane, dir: side === 'L' ? 1 : -1, arm: null, cy: null, vy: 0, active: true,
    tip: new THREE.Vector3(), from: new THREE.Vector3(), to: new THREE.Vector3(), S: new THREE.Vector3(),
    up: new THREE.Vector3(0, lane ? -0.92 : 0.92, 0.38).normalize(),
    axis: new THREE.Vector3(), state: 'idle', k: 0, dur: 1, lift: 0, wait: 0.4 + Math.random() * 1.6, task: null,
    spin: 0, bead: new THREE.Vector2(1e9, 1e9), smokeAt: 0, phase: Math.random() * 6,
    light: tool === 'weld' ? new THREE.PointLight(0xffb070, 0, 0, 2) : null
  }));
  for (const A of sideArms) if (A.light) scene.add(A.light);
  const working = A => A.lane < Q.lanes && !(V.mobile && A.side === 'L');

  function buildSideArms() {
    armScale = V.s;
    for (const A of sideArms) {
      if (A.arm) scene.remove(A.arm.root);
      A.arm = buildArm(mats, { L1: LEN1 * V.s, L2: LEN2 * V.s, s: V.s * 0.7, tool: A.tool, side: A.dir });
      A.axis.set(A.tool === 'weld' ? A.dir * 0.5 : 0, A.tool === 'weld' ? (A.lane ? 0.3 : -0.3) : 0, A.tool === 'weld' ? -0.81 : -1).normalize();
      scene.add(A.arm.root);
    }
  }

  function buildRails() {
    if (rails) { scene.remove(rails); rails.traverse(o => o.geometry && o.geometry.dispose()); }
    rails = new THREE.Group();
    const s = V.s, H = V.docH + V.vh * 2;
    for (const dir of V.mobile ? [-1] : [1, -1]) {
      const bin = new Bin();
      bin.add(box(60 * s, H, 22 * s), 'gun', at(0, 0, 11 * s));
      for (const x of [-17, 17]) bin.add(box(7 * s, H, 8 * s), 'steel', at(x * s, 0, 25 * s));
      for (let y = -H / 2 + 130; y < H / 2; y += 300) {
        bin.add(box(78 * s, 20 * s, 27 * s, 3 * s), 'dark', at(0, y, 13.5 * s));
        bin.add(box(78.5 * s, 5 * s, 27.5 * s, 1 * s), 'hazard', at(0, y + 15 * s, 13.5 * s));
        for (const x of [-30, 30]) bin.add(new THREE.CylinderGeometry(4 * s, 4 * s, 4 * s, 6).rotateX(Math.PI / 2), 'steel', at(x * s, y, 28 * s));
      }
      const g = bin.build(mats);
      g.position.set((dir > 0 ? V.colL : V.colR) - dir * 22 * s, -V.docH / 2, 0);
      for (const m of g.children) m.castShadow = false;
      rails.add(g);
    }
    scene.add(rails);
  }

  function moveTip(A, x, y, z, dur, lift, next) {
    A.from.copy(A.tip); A.to.set(x, y, z);
    A.dur = dur; A.lift = lift; A.k = 0; A.state = next;
  }

  function pick(A) {
    const top = V.scrollY + 40, bot = V.scrollY + V.vh - 40;
    const colX = A.side === 'L' ? V.colL : V.colR, reach = (LEN1 + LEN2) * V.s * 0.9;
    const laneY = V.scrollY + V.vh * (Q.lanes === 1 ? 0.5 : A.lane ? 0.68 : 0.32);
    let best = null, bestScore = 1e9;
    for (const it of A.tool === 'drive' ? boltItems : seamItems) {
      if (it.side !== A.side || it.busy) continue;
      const y = it.seam ? (it.y0 + it.y1) / 2 : it.y;
      const far = it.seam ? Math.max(Math.abs(it.x0 - colX), Math.abs(it.x1 - colX)) : Math.abs(it.x - colX);
      if (y < top || y > bot || far > reach) continue;
      if (it.doneAt != null && t - it.doneAt < (it.seam ? 13 : 22)) continue;
      const score = Math.abs(y - A.cy) + Math.abs(y - laneY) * 0.6 + (it.seated ? 2500 : 0) + Math.random() * 60;
      if (score < bestScore) { bestScore = score; best = it; }
    }
    return best;
  }

  function updateSide(A, dt) {
    const s = V.s, colX = A.side === 'L' ? V.colL : V.colR, it = A.task;
    // The carriage rides its rail to stay with the job, or with the viewport when there is none.
    const park = V.scrollY + V.vh * (Q.lanes === 1 ? 0.4 : A.lane ? 0.72 : 0.27);
    const want = clamp(it ? (it.seam ? (it.y0 + it.y1) / 2 : it.y) + (A.lane ? 80 : -80) * s : park, V.scrollY - 80, V.scrollY + V.vh + 80);
    if (A.cy === null) { A.cy = park; A.tip.set(colX + A.dir * V.out, -(park + (A.lane ? -40 : 40) * s), 56 * s); }
    A.vy += (70 * (want - A.cy) - 16 * A.vy) * dt;
    A.cy += A.vy * dt;
    A.S.set(colX, -A.cy, 92 * s);
    A.active = A.state !== 'idle' || Math.abs(A.vy) > 2 || Math.abs(want - A.cy) > 0.5;

    if (A.state === 'idle') {
      const sway = Q.sway ? t * 0.7 + A.phase : 0, on = Q.sway ? 1 : 0;
      tmp.set(colX + A.dir * (V.out + 12 * s * Math.sin(sway) * on), -(A.cy + (A.lane ? -40 : 40) * s) + 12 * s * Math.sin(sway * 1.3) * on, (56 + 9 * Math.sin(sway * 0.9) * on) * s);
      if (A.tip.distanceToSquared(tmp) > 0.2) { A.tip.lerp(tmp, 1 - Math.exp(-dt * 3.2)); A.active = true; }
      A.wait -= dt;
      if (A.wait <= 0) {
        const held = Q.solo && (t < nextJobAt || sideArms.some(B => B.task));
        const job = held ? null : pick(A);
        if (!job) { A.wait = 0.5; }
        else {
          job.busy = true; A.task = job;
          const x = job.seam ? job.x0 : job.x, y = job.seam ? job.y0 : job.y;
          const d = Math.hypot(x - A.tip.x, -y - A.tip.y);
          moveTip(A, x, -y, HOVER, clamp(d / 620, 0.5, 1.05), 26, 'approach');
        }
      }
    } else {
      A.k = Math.min(1, A.k + dt / A.dur);
      const e = ease(A.k);
      if (A.state !== 'weld') {
        A.tip.lerpVectors(A.from, A.to, e);
        A.tip.z += Math.sin(Math.PI * e) * A.lift;
      }
      if (A.state === 'approach' && A.k >= 1) {
        // Wait for the carriage before going down.
        if (A.arm.tip.distanceTo(A.tip) < 6) {
          const z = it.seam ? 3 : it.seated ? 6 : 6 + SHANK;
          moveTip(A, A.to.x, A.to.y, z, 0.22, 0, 'lower');
        }
      } else if (A.state === 'lower' && A.k >= 1) {
        if (it.seam) { A.state = 'weld'; A.k = 0; A.dur = Math.hypot(it.x1 - it.x0, it.y1 - it.y0) / (88 * s); A.bead.set(1e9, 1e9); }
        else moveTip(A, A.to.x, A.to.y, 6, it.seated ? 0.4 : 0.85, 0, 'drive');
      } else if (A.state === 'weld') {
        A.tip.set(lerp(it.x0, it.x1, A.k), -lerp(it.y0, it.y1, A.k), 3);
        if (A.k >= 1) { it.doneAt = t; moveTip(A, A.tip.x, A.tip.y, HOVER, 0.28, 0, 'lift'); }
      } else if (A.state === 'drive') {
        const turn = dt * 34 * (0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, A.k * 1.1)));
        A.spin += turn;
        if (it.seated) it.spin += turn * 0.12;             // a last quarter turn on a bolt that is already in
        if (A.k >= 1) {
          sparks.emit(A.to.x, A.to.y, 7, 0, 0.2, 1, Math.round((it.seated ? 5 : 16) * Q.sparks), 330, 1.3);
          if (!it.seated && it.el && it.el.animate && !reduce.matches) {
            it.el.animate([{ transform: 'translateY(0)' }, { transform: 'translateY(1.5px)' }, { transform: 'translateY(0)' }], { duration: 150, easing: 'ease-out' });
          }
          it.seated = true; it.doneAt = t;
          moveTip(A, A.to.x, A.to.y, HOVER, 0.26, 0, 'lift');
        }
      } else if (A.state === 'lift' && A.k >= 1) {
        it.busy = false; A.task = null; A.state = 'idle'; A.wait = Q.rest[0] + Math.random() * Q.rest[1];
        nextJobAt = t + Q.rest[0] + Math.random() * Q.rest[1];
      }
    }

    A.arm.reach(A.S, A.tip, A.axis, A.up);
    const tip = A.arm.tip;
    // Amber beacon on the shoulder: steady at rest, bright while the carriage is travelling.
    const hurry = Math.min(1, Math.abs(A.vy) / 500), pulse = 0.5 + 0.5 * Math.sin(t * 14 + A.phase);
    const amber = 0.28 + hurry * (0.5 + 0.9 * pulse);
    glows.add(A.S.x, A.S.y, A.S.z + 52 * s, 30 + 56 * hurry, amber, amber * 0.52, amber * 0.08);

    if (A.arm.socket) A.arm.socket.rotation.x = A.spin;
    if (it && !it.seam) {                                // the driver carries the bolt in its socket
      const i = it.index, size = it.size;
      if (A.state === 'lift' || it.seated) bolts.bolt(i, it.x, -it.y, 0, it.spin, size);
      else { it.spin = A.spin; bolts.bolt(i, tip.x, tip.y, Math.max(0, tip.z - 6), A.spin, size); }
    }

    if (A.light) {
      if (A.state === 'weld') {
        const flick = 0.55 + 0.45 * Math.random();
        A.light.position.set(tip.x, tip.y, 26);
        A.light.intensity = 150000 * flick * s * s;
        glows.add(tip.x, tip.y, 9, 250 * flick, 0.55, 0.3, 0.12);
        glows.add(tip.x, tip.y, 10, 64, 1.1 * flick, 0.95 * flick, 0.75 * flick);
        glows.add(tip.x, tip.y, 11, 20, 2.2, 2.2, 2.1);
        const tx = it.x1 - it.x0, ty = -(it.y1 - it.y0), tl = Math.hypot(tx, ty) || 1;
        sparks.emit(tip.x, tip.y, 4, -tx / tl * 0.5 + (Math.random() - 0.5) * 0.4, -ty / tl * 0.5 + 0.35, 0.6, Math.round(210 * dt * Q.sparks + Math.random()), 520, 0.95);
        if (A.bead.distanceToSquared(tmp2.set(tip.x, tip.y, 0)) > 5.5) { seams.add(tip.x, tip.y, t); A.bead.set(tip.x, tip.y); hotAt = t; }
        if (Q.haze && t - A.smokeAt > 0.16) { smoke.emit(tip.x, tip.y, 8); A.smokeAt = t; }
      } else {
        A.light.intensity = 0;
      }
    }
  }

  // --------------------------------------------- research interests scene

  const rig = { arm: null, u: 0, n: 0, group: new THREE.Group(), cores: [], light: new THREE.PointLight(0x6fe3ff, 0, 0, 2), S: new THREE.Vector3(), down: new THREE.Vector3(0, -1, 0), sig: '' };
  scene.add(rig.group, rig.light);
  const coreBody = new THREE.MeshStandardMaterial({ color: 0x20262d, metalness: 0.9, roughness: 0.35 });
  const coreIdle = new THREE.MeshBasicMaterial({ color: 0x2f9fbd, toneMapped: false });
  const coreLit = new THREE.MeshBasicMaterial({ color: 0xffb743, toneMapped: false });

  function buildRig(w, u) {
    rig.group.clear();
    rig.u = u; rig.n = w.where.length;
    const s = 0.7 * u;
    rig.arm = buildArm(mats, {
      L1: w.L1 * u, L2: w.L2 * u, s, tool: 'grip', toolLen: w.GRIP * u, side: 1, floor: true, floorDrop: (w.bench - w.Sy) * u,
      fingerReach: 11 * u, gripOpen: 16.5 * u, gripClosed: 11.6 * u, toolZ: 21 * u
    });
    rig.group.add(rig.arm.root);
    rig.cores = w.where.map(() => {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.CylinderGeometry(10.5 * u, 10.5 * u, 15 * u, 6).rotateX(Math.PI / 2), coreBody);
      const ring = new THREE.Mesh(new THREE.CylinderGeometry(7.6 * u, 7.6 * u, 15.6 * u, 6).rotateX(Math.PI / 2), mats.dark);
      const lamp = new THREE.Mesh(new THREE.CylinderGeometry(3.6 * u, 3.6 * u, 16.4 * u, 20).rotateX(Math.PI / 2), coreIdle);
      body.castShadow = true;
      g.add(body, ring, lamp); g.userData.lamp = lamp;
      rig.group.add(g);
      return g;
    });
    // Bench furniture: a cradle under each core and the projector itself.
    const bin = new Bin();
    w.slots.forEach(x => bin.add(box(26 * u, 5 * u, 26 * u, 1.5 * u), 'gun', at(x * u, -(w.bench - 2.5) * u, 0)));
    bin.add(new THREE.CylinderGeometry(46 * u, 54 * u, 9 * u, 40), 'gun', at(w.padX * u, -(w.bench - 4.5) * u, 0));
    bin.add(new THREE.CylinderGeometry(49 * u, 49 * u, 2.4 * u, 40), 'hazard', at(w.padX * u, -(w.bench - 1.2) * u, 0));
    bin.add(new THREE.CylinderGeometry(36 * u, 36 * u, 10 * u, 40), 'chrome', at(w.padX * u, -(w.bench - 5.2) * u, 0));
    rig.furniture = bin.build(mats);
    rig.lens = new THREE.Mesh(new THREE.CylinderGeometry(33 * u, 33 * u, 10.6 * u, 40), new THREE.MeshBasicMaterial({ color: 0x0b2a36, toneMapped: false }));
    rig.furniture.add(rig.lens);
    rig.lens.position.set(w.padX * u, -(w.bench - 5.2) * u, 0);
    rig.group.add(rig.furniture);
  }

  // Returns true when anything in the scene changed since the last call.
  function updateRig() {
    const w = window.__workshop;
    const r = w && w.canvas && w.canvas.isConnected ? w.canvas.getBoundingClientRect() : null;
    if (!r || r.width < 20) { rig.group.visible = false; rig.light.intensity = 0; return false; }
    rig.group.visible = true;
    const u = w.u, ox = r.left + window.scrollX, oy = r.top + V.scrollY, z = 26 * u;
    if (!rig.arm || Math.abs(rig.u - u) > 0.004 || rig.n !== w.where.length) buildRig(w, u);
    rig.furniture.position.set(ox, -oy, z);
    rig.arm.angles(rig.S.set(ox + w.Sx * u, -(oy + w.Sy * u), z), -w.a1, -w.a2, rig.down);
    rig.arm.setGrip(w.grip);
    for (let i = 0; i < rig.cores.length; i++) {
      const c = rig.cores[i], where = w.where[i];
      if (where === 'held') c.position.copy(rig.arm.tip);
      else if (where === 'pad') c.position.set(ox + w.padX * u, -(oy + w.padY * u), z + 21 * u);
      else c.position.set(ox + w.slots[i] * u, -(oy + w.slotY * u), z + 21 * u);
      c.userData.lamp.material = where === 'held' || (where === 'pad' && w.holoOn) ? coreLit : coreIdle;
    }
    const k = w.holoK;
    rig.lens.material.color.setRGB(0.04 + 0.5 * k, 0.16 + 1.3 * k, 0.21 + 1.6 * k);
    rig.light.position.set(ox + w.padX * u, -(oy + (w.bench - 120) * u), 110 * u);
    rig.light.intensity = 52000 * k * u * u;
    if (k > 0.02) glows.add(ox + w.padX * u, -(oy + (w.bench - 12) * u), z + 20 * u, 150 * u, 0.1 * k, 0.4 * k, 0.5 * k);
    const sig = [w.a1.toFixed(3), w.a2.toFixed(3), w.grip.toFixed(2), k.toFixed(2), w.where.join(''), ox | 0, oy | 0].join();
    const changed = sig !== rig.sig;
    rig.sig = sig;
    return changed;
  }

  // --------------------------------------------------------------- layout

  function collect() {
    const sx = window.scrollX, sy = window.scrollY;
    const R = el => { const r = el.getBoundingClientRect(); return { l: r.left + sx, t: r.top + sy, r: r.right + sx, b: r.bottom + sy, w: r.width, h: r.height }; };
    const was = boltItems, list = [];
    document.querySelectorAll('.workshop, .interest, .intro-photo').forEach(el => {
      const q = R(el);
      if (q.w < 20) return;
      const photo = el.classList.contains('intro-photo'), inset = photo ? 5 : 10;
      const sides = [];
      if (!V.mobile && !photo && q.l - V.left < 60) sides.push(['L', q.l + inset]);
      if (photo || V.right - q.r < 60) sides.push(['R', q.r - inset]);
      for (const [side, x] of sides) for (const y of [q.t + inset, q.b - inset]) list.push({ el, side, x, y });
    });
    // End caps in the gutters, so the drivers have work beside every section: one bolt past the
    // end of each heading rule and one at each end of a section's welded spine.
    document.querySelectorAll('main h2').forEach(h => { const q = R(h); list.push({ el: null, side: 'R', x: q.r + 13, y: q.t + q.h / 2 }); });
    if (!V.mobile) document.querySelectorAll('main section').forEach(sec => {
      const q = R(sec), x = V.left - 22;
      list.push({ el: null, side: 'L', x, y: q.t - 8 }, { el: null, side: 'L', x, y: q.t + 16 + Math.min(q.h - 8, 140) });
    });
    const drivers = new Set(sideArms.filter(A => A.tool === 'drive' && working(A)).map(A => A.side));
    list.forEach((it, i) => {
      const old = was[i];
      it.index = i; it.size = 5.6 * clamp(V.s * 1.08, 0.85, 1);
      it.seated = old ? old.seated : Math.random() < 0.4; it.doneAt = old ? old.doneAt : null; it.spin = old ? old.spin : Math.random() * 6;
      if (!drivers.has(it.side)) it.seated = true;       // nobody to drive it at this level: it is already in
      bolts.hole(i, it.x, -it.y, it.size);
      bolts.bolt(i, it.x, -it.y, 0, it.spin, it.seated ? it.size : 0);
    });
    bolts.setCount(list.length);
    boltItems = list;

    const lines = [];
    document.querySelectorAll('main h2').forEach(h => {
      const q = R(h), len = clamp(q.w * 0.2, 56, 170), y = q.t + q.h / 2;
      lines.push({ seam: true, side: 'R', x0: q.r - len, y0: y, x1: q.r - 3, y1: y });
    });
    if (!V.mobile) document.querySelectorAll('main section').forEach(sec => {
      const q = R(sec), x = V.left - 22;
      lines.push({ seam: true, side: 'L', x0: x, y0: q.t + 4, x1: x, y1: q.t + 4 + Math.min(q.h - 8, 140) });
    });
    lines.forEach((it, i) => { const old = seamItems[i]; it.doneAt = old ? old.doneAt : null; });
    seamItems = lines;
    for (const A of sideArms) if (A.task) { A.task = null; A.state = 'idle'; A.wait = 0.3; }
  }

  function layout() {
    const de = document.documentElement, page = document.querySelector('.page');
    if (!page) return;
    V.vw = de.clientWidth; V.vh = window.innerHeight; V.docH = de.scrollHeight; V.scrollY = window.scrollY;
    const pr = page.getBoundingClientRect(), cs = getComputedStyle(page);
    V.left = pr.left + window.scrollX + parseFloat(cs.paddingLeft);
    V.right = pr.right + window.scrollX - parseFloat(cs.paddingRight);
    V.mobile = V.vw < 900;
    V.s = clamp(V.vw / 1500, 0.6, 1);
    const off = Math.max(V.left * 0.58, 120 * V.s);     // narrow gutters push the rails off-screen
    V.colL = V.left - off; V.colR = V.right + off;
    V.out = off - 16 * V.s;

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, V.mobile ? Math.min(1.5, Q.ratio) : Q.ratio));
    renderer.setSize(V.vw, V.vh, false);
    camera.aspect = V.vw / V.vh;
    camera.position.set(V.vw / 2, -(V.scrollY + V.vh / 2), (V.vh / 2) / Math.tan(FOV * Math.PI / 360));
    camera.far = camera.position.z + 1200;
    camera.updateProjectionMatrix();
    key.castShadow = Q.shadows; floor.visible = Q.shadows;
    const sc = key.shadow.camera;
    sc.left = -V.vw / 2 - 320; sc.right = V.vw / 2 + 320; sc.top = V.vh / 2 + 320; sc.bottom = -V.vh / 2 - 320; sc.near = 200; sc.far = 3200;
    sc.updateProjectionMatrix();
    key.shadow.mapSize.setScalar(V.mobile ? 1024 : 2048);
    if (key.shadow.map) { key.shadow.map.dispose(); key.shadow.map = null; }
    floor.scale.set(V.vw + 900, V.vh + 900, 1);

    if (Math.abs(armScale - V.s) > 0.02) buildSideArms();
    buildRails();
    collect();
    for (const A of sideArms) {
      A.arm.root.visible = working(A); A.cy = null;
      if (!working(A) && A.light) A.light.intensity = 0;
    }
    force = 4;
  }

  // ----------------------------------------------------------------- loop

  function render() {
    V.scrollY = window.scrollY;
    const cx = V.vw / 2, cy = -(V.scrollY + V.vh / 2);
    camera.position.x = cx; camera.position.y = cy;
    key.position.set(cx - 140, cy + 900, 1150); key.target.position.set(cx, cy, 0);
    rim.position.set(cx + 700, cy - 500, 500); rim.target.position.set(cx, cy, 0);
    floor.position.set(cx, cy, 0);
    renderer.render(scene, camera);
    drawnScroll = V.scrollY;
    stats.rendered++; stats.calls = renderer.info.render.calls; stats.triangles = renderer.info.render.triangles;
  }

  // Too slow for the level it is running at: full drops to lite, and lite turns the overlay off,
  // which hands the Research interests scene back to its 2D drawing. The switch shows the new
  // level but the visitor's saved choice is left alone.
  function degrade() {
    const next = Q === PROFILES.full ? 'lite' : 'off';
    if (window.__fx && window.__fx.note) { window.__fx.note(next); window.dispatchEvent(new Event('fx:level')); }
    else setLevel(next);
  }
  const frozen = () => reduce.matches;

  function frame(now) {
    raf = 0;
    // Frame cap: at 30 a second every other display frame is left alone.
    if (Q.fps < 60 && last && now - last < 1000 / Q.fps - 4 && now - scrolledAt > 160) { schedule(); return; }
    const raw = (now - (last || now)) / 1000, dt = Math.min(0.05, raw);
    last = now; t += dt;
    V.scrollY = window.scrollY;
    glows.begin();
    let busy = false;
    for (const A of sideArms) if (A.arm.root.visible) { updateSide(A, dt); busy = busy || A.active; }
    // Two carriages share a rail: keep them apart.
    if (Q.lanes > 1) for (const side of ['L', 'R']) {
      const [a, b] = sideArms.filter(A => A.side === side), gap = 250 * V.s;
      if (a.cy !== null && b.cy !== null && a.cy > b.cy - gap) { const mid = (a.cy + b.cy) / 2; a.cy = mid - gap / 2; b.cy = mid + gap / 2; }
    }
    const rigMoved = updateRig();
    // Now and then a rail vents steam toward the page.
    if (Q.haze && t > steamAt) {
      steamAt = t + 3.5 + Math.random() * 5;
      const dir = V.mobile || Math.random() < 0.5 ? -1 : 1, x = (dir > 0 ? V.colL : V.colR) + dir * 10 * V.s;
      const y = -(V.scrollY + V.vh * (0.15 + 0.7 * Math.random()));
      for (let i = 0; i < 9; i++) {
        const far = Math.random();                         // spread along the jet so it reads as a wisp, not a ball
        smoke.emit(x + dir * far * 70, y + (Math.random() - 0.5) * 10, 20, dir * (60 + far * 150), (Math.random() - 0.5) * 40, 0.75);
      }
    }
    sparks.update(dt); smoke.update(dt); seams.update(t, Q.cool);
    glows.end();
    // Draw only when something on screen changed. At the full level the arms never stop swaying,
    // so that is every frame; at lite it is while an arm works, a seam cools or the page scrolls.
    const moving = Q.sway || busy || rigMoved || force > 0 || sparks.n > 0 || smoke.n > 0 || V.scrollY !== drawnScroll;
    const cooling = t - hotAt < 7.5 / Q.cool && t - drawnAt > 0.095;     // a cooling seam is fine at 10 a second
    if (moving || cooling) {
      drawnAt = t;
      render();
      if (force > 0) force--;
      // Time back-to-back frames of real motion only; a seam cooling at 10 a second says nothing.
      if (perf.streak && moving && raw > 0 && raw < 2 && now > perf.warm) {
        if (!perf.since) perf.since = now;
        perf.acc += raw; perf.n++;
        if (now - perf.since > 2500 && perf.n >= 6) {
          const slow = perf.acc / perf.n > Q.slow;
          perf.acc = 0; perf.n = 0; perf.since = 0;
          if (slow) degrade();
        }
      }
      perf.streak = moving;
    } else {
      stats.skipped++; perf.streak = false;
    }
    schedule();
  }

  // A still version for visitors who ask for reduced motion: everything bolted, arms at rest.
  function still() {
    V.scrollY = window.scrollY;
    glows.begin();
    for (const it of boltItems) { it.seated = true; bolts.bolt(it.index, it.x, -it.y, 0, it.spin, it.size); }
    for (const A of sideArms) {
      if (!A.arm.root.visible) continue;
      const s = V.s, colX = A.side === 'L' ? V.colL : V.colR, cy = V.scrollY + V.vh * (Q.lanes === 1 ? 0.4 : A.lane ? 0.72 : 0.27);
      A.S.set(colX, -cy, 92 * s);
      A.tip.set(colX + A.dir * V.out, -(cy + (A.lane ? -40 : 40) * s), 56 * s);
      A.arm.reach(A.S, A.tip, A.axis, A.up);
      if (A.light) A.light.intensity = 0;
    }
    updateRig();
    sparks.update(0); smoke.update(0); seams.update(t, Q.cool);
    glows.end();
    render();
  }

  function schedule() {
    if (raf || document.hidden || off) return;
    if (frozen()) { raf = requestAnimationFrame(() => { raf = 0; still(); }); return; }
    raf = requestAnimationFrame(frame);
  }

  // Switch between full, lite and off while the page is open.
  function setLevel(level) {
    stats.level = level;
    if (level === 'off') {
      off = true;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      canvas.style.display = 'none';
      window.__factory3d.active = false;
      document.documentElement.classList.remove('fx-3d');
      return;
    }
    off = false;
    Q = PROFILES[level === 'lite' ? 'lite' : 'full'];
    canvas.style.display = '';
    window.__factory3d.active = true;
    document.documentElement.classList.add('fx-3d');
    for (const A of sideArms) { if (A.task) A.task.busy = false; A.task = null; A.state = 'idle'; A.wait = 0.3 + Math.random(); }
    perf.acc = 0; perf.n = 0; perf.since = 0; perf.streak = false; perf.warm = performance.now() + 4000; last = 0;
    layout();
    schedule();
  }

  let relayout = 0;
  function queueLayout() {
    clearTimeout(relayout);
    relayout = setTimeout(() => { if (!off) { layout(); last = 0; schedule(); } }, 140);
  }
  window.addEventListener('resize', queueLayout);
  window.addEventListener('load', queueLayout);
  if ('ResizeObserver' in window) new ResizeObserver(queueLayout).observe(document.body);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(queueLayout);
  window.addEventListener('scroll', () => { scrolledAt = performance.now(); if (frozen()) schedule(); }, { passive: true });
  window.addEventListener('workshop:change', () => { if (frozen()) schedule(); });
  window.addEventListener('fx:level', () => setLevel(window.__fx.level));
  document.addEventListener('visibilitychange', () => { last = 0; schedule(); });
  if (reduce.addEventListener) reduce.addEventListener('change', () => { last = 0; schedule(); });
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); canvas.style.display = 'none'; off = true; window.__factory3d.active = false; });

  layout();
  window.__factory3d = { active: true, stats };
  document.documentElement.classList.add('fx-3d');
  schedule();
}

window.__fxStart = start;      // boot.js calls this if the overlay was skipped at load and is asked for later
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
else start();
