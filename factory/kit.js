// Parts kit for the factory overlay: procedural textures, materials and the robot arm model.
// Everything is built from code, so there are no model or image files to load.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/BufferGeometryUtils.js';

// ------------------------------------------------------------------ textures

function mulberry(seed) {
  return function () {
    seed = (seed + 0x6D2B79F5) | 0;
    let r = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

// Tileable fractal value noise in [0, 1].
function fbm(size, seed) {
  const rand = mulberry(seed);
  const out = new Float32Array(size * size);
  let amp = 1, total = 0;
  for (let cells = 4; cells <= 64; cells *= 2) {
    const grid = new Float32Array(cells * cells);
    for (let i = 0; i < grid.length; i++) grid[i] = rand();
    const step = cells / size;
    for (let y = 0; y < size; y++) {
      const gy = y * step, y0 = Math.floor(gy), fy = gy - y0, y1 = (y0 + 1) % cells;
      const sy = fy * fy * (3 - 2 * fy);
      for (let x = 0; x < size; x++) {
        const gx = x * step, x0 = Math.floor(gx), fx = gx - x0, x1 = (x0 + 1) % cells;
        const sx = fx * fx * (3 - 2 * fx);
        const a = grid[y0 * cells + x0], b = grid[y0 * cells + x1];
        const c = grid[y1 * cells + x0], d = grid[y1 * cells + x1];
        out[y * size + x] += amp * (a + (b - a) * sx + (c - a + (a - b + d - c) * sx) * sy);
      }
    }
    total += amp;
    amp *= 0.5;
  }
  for (let i = 0; i < out.length; i++) out[i] /= total;
  return out;
}

function canvasOf(size) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  return c;
}

function hazardTexture() {
  const size = 256, c = canvasOf(size), g = c.getContext('2d');
  g.fillStyle = '#d9a316'; g.fillRect(0, 0, size, size);
  g.fillStyle = '#121212';
  for (let i = -size; i < size * 2; i += 64) {
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 32, 0); g.lineTo(i + 32 - size, size); g.lineTo(i - size, size); g.closePath(); g.fill();
  }
  const rand = mulberry(7), n = fbm(size, 5);
  const img = g.getImageData(0, 0, size, size);
  for (let i = 0; i < size * size; i++) {                // grime and chipped paint
    const k = 0.62 + 0.38 * n[i], chip = n[i] < 0.3 && rand() > 0.5 ? 0.55 : 1;
    img.data[i * 4] *= k * chip; img.data[i * 4 + 1] *= k * chip; img.data[i * 4 + 2] *= k * chip;
  }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function softDot(inner, mid) {
  const size = 128, c = canvasOf(size), g = c.getContext('2d');
  const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(inner, 'rgba(255,255,255,' + mid + ')');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, size, size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Plating: panel seams, rivets and stencil marks, drawn once and shared by the colour,
// roughness and bump maps so the three line up.
function plateTextures() {
  const size = 512, rand = mulberry(41);
  const n1 = fbm(size, 11), n2 = fbm(size, 29), n3 = fbm(size, 53);
  const col = canvasOf(size), rgh = canvasOf(size), bmp = canvasOf(size);
  const gc = col.getContext('2d'), gr = rgh.getContext('2d'), gb = bmp.getContext('2d');
  const base = (ctx, f) => {
    const img = ctx.createImageData(size, size);
    for (let i = 0; i < size * size; i++) {
      const v = Math.max(0, Math.min(255, f(i) * 255));
      img.data[i * 4] = img.data[i * 4 + 1] = img.data[i * 4 + 2] = v; img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
  };
  base(gc, i => 0.6 + 0.4 * Math.min(1, n1[i] * 1.3) - (n2[i] > 0.64 ? 0.12 : 0));
  base(gr, i => 0.36 + 0.42 * n2[i] + (n3[i] > 0.62 ? 0.14 : 0));
  base(gb, i => 0.5 + (n3[i] - 0.5) * 0.5);

  // Split the tile into panels.
  const panels = [];
  (function split(x, y, w, h, depth) {
    const canSplit = depth < 5 && (w > 150 || h > 150 || (rand() > 0.35 && w > 70 && h > 70));
    if (!canSplit) { panels.push([x, y, w, h]); return; }
    if (w > h) { const k = Math.round(w * (0.35 + rand() * 0.3)); split(x, y, k, h, depth + 1); split(x + k, y, w - k, h, depth + 1); }
    else { const k = Math.round(h * (0.35 + rand() * 0.3)); split(x, y, w, k, depth + 1); split(x, y + k, w, h - k, depth + 1); }
  })(0, 0, size, size, 0);

  for (const [x, y, w, h] of panels) {
    const shade = rand();
    gc.fillStyle = 'rgba(' + (shade > 0.5 ? '255,255,255' : '0,0,0') + ',' + (0.03 + rand() * 0.07) + ')';
    gc.fillRect(x, y, w, h);
    gr.fillStyle = 'rgba(' + (rand() > 0.5 ? '255,255,255' : '0,0,0') + ',' + (0.05 + rand() * 0.14) + ')';
    gr.fillRect(x, y, w, h);
    // seam: dark in colour, a groove in the bump map, dusty in roughness
    gc.strokeStyle = 'rgba(0,0,0,0.55)'; gc.lineWidth = 1.6; gc.strokeRect(x + 0.5, y + 0.5, w, h);
    gb.strokeStyle = 'rgba(0,0,0,0.9)'; gb.lineWidth = 2.4; gb.strokeRect(x + 0.5, y + 0.5, w, h);
    gb.strokeStyle = 'rgba(255,255,255,0.35)'; gb.lineWidth = 1; gb.strokeRect(x + 3, y + 3, w - 5, h - 5);
    gr.strokeStyle = 'rgba(255,255,255,0.5)'; gr.lineWidth = 2; gr.strokeRect(x + 0.5, y + 0.5, w, h);
    // rivets along the edges of the larger panels
    if (w > 60 && h > 60) {
      const pts = [];
      for (let px = x + 12; px < x + w - 6; px += 22) pts.push([px, y + 9], [px, y + h - 9]);
      for (let py = y + 31; py < y + h - 25; py += 22) pts.push([x + 9, py], [x + w - 9, py]);
      for (const [px, py] of pts) {
        gb.fillStyle = 'rgba(255,255,255,0.95)'; gb.beginPath(); gb.arc(px, py, 2.6, 0, 7); gb.fill();
        gc.fillStyle = 'rgba(0,0,0,0.4)'; gc.beginPath(); gc.arc(px + 0.6, py + 0.8, 3, 0, 7); gc.fill();
        gc.fillStyle = 'rgba(255,255,255,0.22)'; gc.beginPath(); gc.arc(px - 0.4, py - 0.5, 1.6, 0, 7); gc.fill();
      }
    }
    // the odd louvre or stencil mark
    const pick = rand();
    if (pick < 0.16 && w > 70 && h > 50) {
      for (let ly = y + 16; ly < y + h - 14; ly += 7) {
        gb.fillStyle = 'rgba(0,0,0,0.85)'; gb.fillRect(x + 16, ly, w - 32, 3);
        gc.fillStyle = 'rgba(0,0,0,0.6)'; gc.fillRect(x + 16, ly, w - 32, 3);
      }
    } else if (pick < 0.3 && w > 80 && h > 40) {
      gc.fillStyle = 'rgba(255,255,255,0.3)';
      gc.font = '700 ' + Math.min(22, h * 0.34) + 'px Arial, sans-serif';
      gc.fillText(['PI-0' + (1 + (rand() * 8 | 0)), 'J' + (1 + (rand() * 6 | 0)), 'AXIS', '24V', 'LOCK'][rand() * 5 | 0], x + 14, y + h * 0.62);
    } else if (pick < 0.38 && w > 60 && h > 60) {
      gc.strokeStyle = 'rgba(255,255,255,0.26)'; gc.lineWidth = 3;
      for (let k = 0; k < 3; k++) { gc.beginPath(); gc.moveTo(x + 18 + k * 12, y + h - 18); gc.lineTo(x + 26 + k * 12, y + h / 2); gc.lineTo(x + 18 + k * 12, y + 18); gc.stroke(); }
    }
  }
  // wear: scratches and a few runs of grime
  for (let i = 0; i < 260; i++) {
    const x = rand() * size, y = rand() * size, a = rand() * Math.PI, l = 5 + rand() * 60, light = rand() > 0.45;
    for (const ctx of [gc, gr]) {
      ctx.strokeStyle = 'rgba(' + (light ? '255,255,255' : '0,0,0') + ',' + (0.05 + rand() * 0.2) + ')';
      ctx.lineWidth = 0.5 + rand() * 0.9;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); ctx.stroke();
    }
  }
  for (let i = 0; i < 26; i++) {
    const x = rand() * size, y = rand() * size, l = 30 + rand() * 90, grad = gc.createLinearGradient(0, y, 0, y + l);
    grad.addColorStop(0, 'rgba(0,0,0,' + (0.12 + rand() * 0.2) + ')'); grad.addColorStop(1, 'rgba(0,0,0,0)');
    gc.fillStyle = grad; gc.fillRect(x, y, 2 + rand() * 7, l);
  }
  const wrap = (c, srgb) => {
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = 8;
    return t;
  };
  return { grime: wrap(col, true), rough: wrap(rgh, false), bump: wrap(bmp, false) };
}

export function makeTextures() {
  return Object.assign(plateTextures(), { hazard: hazardTexture(), glow: softDot(0.25, 0.35), puff: softDot(0.5, 0.45) });
}

// A dark hall with a few bright fixtures. Baked into the reflection map, it is what puts
// strip-light streaks and warm and cool edges on the metal.
export function makeEnvironment(renderer) {
  const scene = new THREE.Scene();
  const room = new THREE.Mesh(new THREE.BoxGeometry(40, 40, 40), new THREE.MeshBasicMaterial({ color: 0x06080b, side: THREE.BackSide }));
  scene.add(room);
  const lamp = (color, power, w, h, x, y, z) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power), side: THREE.DoubleSide }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); scene.add(m);
  };
  lamp(0xcfe2ff, 34, 16, 1.6, -5, 12, 9);       // overhead strips
  lamp(0xcfe2ff, 26, 16, 1.6, 6, 13, 4);
  lamp(0xffffff, 16, 5, 5, -13, 3, 12);          // soft key, front left
  lamp(0xff8a3a, 22, 6, 4, 14, -6, 8);           // sodium lamp, low right
  lamp(0x4fd8ff, 5, 3, 4, 3, -15, 4);            // cool glow from below
  lamp(0x9a9c9e, 2.2, 30, 30, 0, 0, 19);         // weak fill from the viewer's side
  const pmrem = new THREE.PMREMGenerator(renderer);
  const tex = pmrem.fromScene(scene, 0.035).texture;
  pmrem.dispose();
  return tex;
}

// ----------------------------------------------------------------- materials

export function makeMaterials(tex, bodyColor = 0x4b5866) {
  const paint = new THREE.MeshPhysicalMaterial({
    color: bodyColor, map: tex.grime, roughness: 1, roughnessMap: tex.rough, metalness: 0.55,
    bumpMap: tex.bump, bumpScale: 2.2, clearcoat: 0.22, clearcoatRoughness: 0.5
  });
  const accent = new THREE.MeshPhysicalMaterial({
    color: 0xd08a0c, map: tex.grime, roughness: 1, roughnessMap: tex.rough, metalness: 0.12,
    bumpMap: tex.bump, bumpScale: 1.6, clearcoat: 0.3, clearcoatRoughness: 0.4
  });
  const dark = new THREE.MeshStandardMaterial({
    color: 0x15181c, map: tex.grime, roughness: 0.95, roughnessMap: tex.rough, metalness: 0.85,
    bumpMap: tex.bump, bumpScale: 1.8
  });
  const gun = new THREE.MeshStandardMaterial({
    color: 0x2b323a, map: tex.grime, roughness: 1, roughnessMap: tex.rough, metalness: 0.75,
    bumpMap: tex.bump, bumpScale: 2.2
  });
  const steel = new THREE.MeshStandardMaterial({ color: 0xa3a9af, roughness: 0.34, metalness: 1 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xe6eaee, roughness: 0.1, metalness: 1 });
  const copper = new THREE.MeshStandardMaterial({ color: 0xb8703a, roughness: 0.5, roughnessMap: tex.rough, metalness: 1 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 0.8, metalness: 0 });
  const hazard = new THREE.MeshStandardMaterial({ map: tex.hazard, roughness: 0.9, roughnessMap: tex.rough, metalness: 0.15, bumpMap: tex.bump, bumpScale: 1 });
  const led = c => new THREE.MeshBasicMaterial({ color: c, toneMapped: false });
  return { paint, accent, dark, gun, steel, chrome, copper, rubber, hazard, ledRed: led(0xff3020), ledAmber: led(0xffa020), ledCyan: led(0x6fe3ff) };
}

// ------------------------------------------------------------ geometry tools

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = new THREE.Vector3(1, 1, 1);

export function at(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz)).clone(), _s);
}

// Collects geometry per material and merges it, so a whole link is a handful of draw calls.
export class Bin {
  constructor() { this.map = new Map(); }
  add(geo, key, m) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
    if (m) g.applyMatrix4(m);
    if (!this.map.has(key)) this.map.set(key, []);
    this.map.get(key).push(g);
    return this;
  }
  build(mats) {
    const group = new THREE.Group();
    for (const [key, list] of this.map) {
      const mesh = new THREE.Mesh(mergeGeometries(list, false), mats[key]);
      mesh.castShadow = true; mesh.receiveShadow = true;
      group.add(mesh);
    }
    return group;
  }
}

// Rescale UVs so one texture tile covers about TILE scene units on every part.
const TILE = 170;
function tileUV(g, u, v) {
  const uv = g.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * u / TILE, uv.getY(i) * v / TILE);
  return g;
}
function cyl(r, r2, len, seg) {
  const g = new THREE.CylinderGeometry(r2, r, len, seg), uv = g.attributes.uv, n = g.attributes.normal;
  const around = Math.PI * 2 * Math.max(r, r2);
  for (let i = 0; i < uv.count; i++) {
    const cap = Math.abs(n.getY(i)) > 0.9;
    uv.setXY(i, uv.getX(i) * (cap ? 2 * r : around) / TILE, uv.getY(i) * (cap ? 2 * r : len) / TILE);
  }
  return g;
}
export const cylZ = (r, depth, seg = 36) => cyl(r, r, depth, seg).rotateX(Math.PI / 2);
export const cylX = (r, len, seg = 24, r2 = r) => cyl(r, r2, len, seg).rotateZ(-Math.PI / 2);
export const box = (w, h, d, r = 0) => tileUV(r > 0 ? new RoundedBoxGeometry(w, h, d, 3, r) : new THREE.BoxGeometry(w, h, d), Math.max(w, d), Math.max(h, d));

// A ring of hex bolts facing +z.
function boltRing(bin, radius, count, z, size, key = 'steel', phase = 0) {
  for (let i = 0; i < count; i++) {
    const a = phase + i / count * Math.PI * 2;
    bin.add(new THREE.CylinderGeometry(size, size, size * 0.9, 6).rotateX(Math.PI / 2), key, at(Math.cos(a) * radius, Math.sin(a) * radius, z));
  }
}

// A cast link: a tapered bar with rounded ends, running along +x from the origin.
function linkGeometry(len, w0, w1, depth, bevel) {
  const s = new THREE.Shape();
  s.moveTo(0, w0 / 2);
  s.lineTo(len, w1 / 2);
  s.absarc(len, 0, w1 / 2, Math.PI / 2, -Math.PI / 2, true);
  s.lineTo(0, -w0 / 2);
  s.absarc(0, 0, w0 / 2, -Math.PI / 2, Math.PI / 2, true);
  const g = new THREE.ExtrudeGeometry(s, {
    depth: depth - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 20
  });
  g.translate(0, 0, -(depth - bevel * 2) / 2);
  return tileUV(g, 1, 1);                                // extrude UVs come in scene units
}

// A flexible cable: a tube along a quadratic curve whose vertices are rewritten each frame.
function makeCable(material, radius, segs = 12, sides = 6) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array((segs + 1) * sides * 3), nor = new Float32Array(pos.length), idx = [];
  for (let i = 0; i < segs; i++) for (let j = 0; j < sides; j++) {
    const a = i * sides + j, b = i * sides + (j + 1) % sides, c = a + sides, d = b + sides;
    idx.push(a, c, b, b, c, d);
  }
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setIndex(idx);
  const mesh = new THREE.Mesh(geo, material);
  mesh.castShadow = true; mesh.frustumCulled = false;
  const c = new THREE.Vector3(), tan = new THREE.Vector3(), n = new THREE.Vector3(), b = new THREE.Vector3();
  mesh.userData.update = function (p0, p1, p2, face) {
    for (let i = 0; i <= segs; i++) {
      const k = i / segs, m = 1 - k;
      c.set(0, 0, 0).addScaledVector(p0, m * m).addScaledVector(p1, 2 * m * k).addScaledVector(p2, k * k);
      tan.set(0, 0, 0).addScaledVector(p0, -2 * m).addScaledVector(p1, 2 * m - 2 * k).addScaledVector(p2, 2 * k).normalize();
      n.crossVectors(tan, face).normalize(); b.crossVectors(tan, n);
      for (let j = 0; j < sides; j++) {
        const a = j / sides * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a), o = (i * sides + j) * 3;
        const nx = n.x * ca + b.x * sa, ny = n.y * ca + b.y * sa, nz = n.z * ca + b.z * sa;
        nor[o] = nx; nor[o + 1] = ny; nor[o + 2] = nz;
        pos[o] = c.x + nx * radius; pos[o + 1] = c.y + ny * radius; pos[o + 2] = c.z + nz * radius;
      }
    }
    geo.attributes.position.needsUpdate = true; geo.attributes.normal.needsUpdate = true;
  };
  return mesh;
}

// ----------------------------------------------------------------- the arm

const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
const _p0 = new THREE.Vector3(), _p1 = new THREE.Vector3(), _pd = new THREE.Vector3();
const _basis = new THREE.Matrix4();

// Point a group's +x along `dir` with its face (+z) as close to `face` as it can be.
function aim(group, origin, dir, face) {
  _x.copy(dir).normalize();
  _y.crossVectors(face, _x).normalize();
  _z.crossVectors(_x, _y);
  group.quaternion.setFromRotationMatrix(_basis.makeBasis(_x, _y, _z));
  group.position.copy(origin);
}

/* opts: { L1, L2, s, tool: 'weld' | 'drive' | 'grip', toolLen, side: 1 | -1, floor: bool }
   side is +1 when the arm reaches toward +x. A floor arm stands on a pedestal below its shoulder;
   the others hang off a carriage behind the shoulder. */
export function buildArm(mats, opts) {
  const { L1, L2, s, tool, side = 1 } = opts, toolZ = opts.toolZ || 0;
  const root = new THREE.Group();
  const arm = { root, L1, L2, s, tool, side, toolLen: opts.toolLen || (tool === 'weld' ? 96 : tool === 'drive' ? 92 : 44) * s };

  // Base: stays square to the world, origin at the shoulder.
  let bin = new Bin();
  if (opts.floor) {
    const h = opts.floorDrop;                            // shoulder height above the floor
    bin.add(new THREE.CylinderGeometry(30 * s, 46 * s, h - 20 * s, 28), 'dark', at(0, -h / 2 - 6 * s, 0));
    bin.add(new THREE.CylinderGeometry(52 * s, 56 * s, 14 * s, 28), 'gun', at(0, -h + 7 * s, 0));
    bin.add(new THREE.CylinderGeometry(33 * s, 33 * s, 6 * s, 28), 'hazard', at(0, -h * 0.42, 0));
    for (let i = 0; i < 8; i++) {
      const a = i / 8 * Math.PI * 2;
      bin.add(new THREE.CylinderGeometry(4 * s, 4 * s, 5 * s, 6), 'steel', at(Math.cos(a) * 45 * s, -h + 15 * s, Math.sin(a) * 45 * s));
    }
  } else {
    bin.add(cylZ(50 * s, 44 * s), 'dark', at(0, 0, -44 * s));
    bin.add(box(150 * s, 200 * s, 34 * s, 8 * s), 'gun', at(-side * 26 * s, 0, -82 * s));
    bin.add(box(26 * s, 200 * s, 37 * s, 3 * s), 'hazard', at(-side * 86 * s, 0, -82 * s));
    for (const y of [-78, 78]) for (const x of [-58, 6]) {
      bin.add(new THREE.CylinderGeometry(6 * s, 6 * s, 5 * s, 6).rotateX(Math.PI / 2), 'steel', at(x * side * s, y * s, -63 * s));
    }
  }
  arm.base = bin.build(mats); root.add(arm.base);

  // Shoulder housing: follows the tilt of the arm's working plane.
  bin = new Bin();
  bin.add(cylZ(42 * s, 70 * s), 'paint');
  bin.add(cylZ(43.5 * s, 9 * s), 'accent', at(0, 0, 24 * s));
  bin.add(cylZ(33 * s, 10 * s), 'dark', at(0, 0, 38 * s));
  bin.add(cylZ(24 * s, 26 * s), 'dark', at(0, 0, 52 * s));
  for (let i = 0; i < 4; i++) bin.add(cylZ(26.5 * s, 2 * s), 'steel', at(0, 0, (44 + i * 5.5) * s));
  bin.add(cylZ(13 * s, 3 * s), 'chrome', at(0, 0, 66 * s));
  boltRing(bin, 37 * s, 10, 36 * s, 3.4 * s);
  arm.shoulder = bin.build(mats); root.add(arm.shoulder);
  const beacon = new THREE.Mesh(cylZ(5 * s, 4 * s, 16), mats.ledAmber);
  beacon.position.set(0, 0, 68 * s); arm.shoulder.add(beacon);

  // Upper arm.
  bin = new Bin();
  bin.add(linkGeometry(L1, 70 * s, 52 * s, 46 * s, 5 * s), 'paint');
  bin.add(box(L1 * 0.44, 22 * s, 48.5 * s, 3 * s), 'gun', at(L1 * 0.47, 0, 0));
  for (const fx of [0.28, 0.66]) for (const fy of [-1, 1]) {
    bin.add(new THREE.CylinderGeometry(2.6 * s, 2.6 * s, 50.5 * s, 6).rotateX(Math.PI / 2), 'steel', at(L1 * fx, fy * 7 * s, 0));
  }
  bin.add(box(13 * s, 55 * s, 47.5 * s, 1.5 * s), 'hazard', at(L1 * 0.8, 0, 0));
  for (const z of [-9, 9]) {
    bin.add(cylX(4.2 * s, L1 * 0.62, 10), 'rubber', at(L1 * 0.47, 37 * s, z * s, 0, 0, -0.045));
    for (const f of [0.22, 0.47, 0.72]) bin.add(box(7 * s, 7 * s, 12 * s, 1 * s), 'steel', at(L1 * f, (38.5 - (f - 0.47) * 8) * s, z * s));
  }
  arm.upper = bin.build(mats); root.add(arm.upper);

  // Elbow.
  bin = new Bin();
  bin.add(cylZ(34 * s, 58 * s), 'dark');
  bin.add(cylZ(27 * s, 63 * s), 'accent');
  bin.add(cylZ(15 * s, 67 * s), 'steel');
  boltRing(bin, 21 * s, 8, 32 * s, 2.8 * s);
  arm.elbow = bin.build(mats); root.add(arm.elbow);

  // Forearm, with an actuator along its back.
  bin = new Bin();
  bin.add(linkGeometry(L2, 50 * s, 36 * s, 36 * s, 4 * s), 'paint');
  bin.add(box(L2 * 0.38, 15 * s, 38 * s, 2.5 * s), 'gun', at(L2 * 0.5, 0, 0));
  bin.add(cylX(10 * s, L2 * 0.46, 20), 'dark', at(L2 * 0.42, 31 * s, 0, 0, 0, -0.04));
  bin.add(cylX(11.5 * s, 5 * s, 20), 'steel', at(L2 * 0.2, 32 * s, 0));
  bin.add(cylX(5 * s, L2 * 0.26, 14), 'chrome', at(L2 * 0.76, 28.5 * s, 0, 0, 0, -0.04));
  bin.add(cylX(3.4 * s, L2 * 0.6, 10), 'rubber', at(L2 * 0.45, -27 * s, 6 * s, 0, 0, 0.04));
  arm.fore = bin.build(mats); root.add(arm.fore);

  // Wrist.
  bin = new Bin();
  bin.add(cylZ(22 * s, 44 * s), 'dark');
  bin.add(cylZ(15 * s, 48 * s), 'accent');
  boltRing(bin, 17.5 * s, 6, 22.5 * s, 2.3 * s);
  arm.wrist = bin.build(mats); root.add(arm.wrist);

  // Tool, running along +x from the wrist to the tip at toolLen.
  const T = arm.toolLen;
  arm.toolGroup = new THREE.Group(); root.add(arm.toolGroup);
  bin = new Bin();
  bin.add(cylX(13 * s, 9 * s), 'steel', at(22 * s, 0, 0));
  if (tool === 'weld') {
    bin.add(cylX(9.5 * s, T * 0.34), 'dark', at(26 * s + T * 0.17, 0, 0));
    bin.add(cylX(11 * s, 4 * s), 'hazard', at(26 * s + T * 0.34, 0, 0));
    bin.add(cylX(4.6 * s, T * 0.3, 14), 'copper', at(T * 0.7, 0, 0));
    bin.add(cylX(6.4 * s, 16 * s, 18, 3.4 * s), 'copper', at(T - 12 * s, 0, 0));
    bin.add(cylX(1.5 * s, 9 * s, 8), 'chrome', at(T - 2.5 * s, 0, 0));
    bin.add(cylX(3 * s, T * 0.5, 10), 'rubber', at(T * 0.42, 13 * s, 0, 0, 0, -0.12));
  } else if (tool === 'drive') {
    bin.add(cylX(16 * s, T * 0.44), 'dark', at(26 * s + T * 0.22, 0, 0));
    for (let i = 0; i < 4; i++) bin.add(cylX(17.6 * s, 2.2 * s), 'steel', at(34 * s + i * 7 * s, 0, 0));
    bin.add(cylX(11 * s, 13 * s, 20, 13 * s), 'steel', at(T * 0.72, 0, 0));
    const socket = new THREE.Mesh(cylX(7.6 * s, T * 0.2, 6), mats.dark);
    socket.position.x = T * 0.89; socket.castShadow = true;
    arm.socket = socket; arm.toolGroup.add(socket);
  } else {
    bin.add(box(14 * s, 52 * s, 30 * s, 3 * s), 'dark', at(20 * s, 0, 0));
    bin.add(cylX(5 * s, 46 * s, 12), 'chrome', at(20 * s, 0, 0, 0, 0, Math.PI / 2));
    const f0 = 27 * s, f1 = T + (opts.fingerReach || 10 * s);     // fingers run past the grasp point
    arm.fingers = [1, -1].map(sign => {
      const fb = new Bin();
      fb.add(box(f1 - f0, 6.5 * s, 22 * s, 1.5 * s), 'steel', at((f0 + f1) / 2, 0, 0));
      fb.add(box((f1 - f0) * 0.5, 3 * s, 20 * s, 1 * s), 'rubber', at(f1 - (f1 - f0) * 0.25, -sign * 3.6 * s, 0));
      const f = fb.build(mats); f.userData.sign = sign; arm.toolGroup.add(f); return f;
    });
  }
  arm.toolGroup.add(bin.build(mats));

  // Hydraulic strut between the base and the upper arm.
  const sleeveLen = L1 * 0.36, rodLen = L1 * 0.42;
  bin = new Bin();
  bin.add(cylX(9.5 * s, sleeveLen, 18), 'dark', at(sleeveLen / 2, 0, 0));
  bin.add(cylX(11 * s, 5 * s, 18), 'steel', at(sleeveLen - 2.5 * s, 0, 0));
  bin.add(cylZ(8 * s, 16 * s, 14), 'steel');
  arm.sleeve = bin.build(mats); root.add(arm.sleeve);
  bin = new Bin();
  bin.add(cylX(4.6 * s, rodLen, 14), 'chrome', at(rodLen / 2, 0, 0));
  bin.add(cylZ(7 * s, 14 * s, 14), 'steel');
  arm.rod = bin.build(mats); root.add(arm.rod);

  arm.cable = makeCable(mats.rubber, 3.6 * s); root.add(arm.cable);
  const k0 = new THREE.Vector3(), k1 = new THREE.Vector3(), k2 = new THREE.Vector3(), ku = new THREE.Vector3(), kf = new THREE.Vector3();

  arm.E = new THREE.Vector3(); arm.W = new THREE.Vector3(); arm.tip = new THREE.Vector3();
  arm.S = new THREE.Vector3(); arm.face = new THREE.Vector3(0, 0, 1);

  /* Place every part. S is the shoulder; `up` picks the elbow side and the tilt of the
     working plane; the tool's tip lands on `tip`, pointing along `axis`. */
  arm.reach = function (S, tip, axis, up) {
    arm.S.copy(S); arm.tip.copy(tip);
    arm.W.copy(tip).addScaledVector(axis, -arm.toolLen);
    _a.subVectors(arm.W, S);
    let d = _a.length();
    const max = L1 + L2 - 2, min = Math.abs(L1 - L2) + 6;
    if (d > max || d < min) {                            // out of reach: go as far as the arm allows
      const k = Math.max(min, Math.min(max, d)) / (d || 1);
      arm.W.copy(S).addScaledVector(_a, k); _a.multiplyScalar(k); d *= k;
      arm.tip.copy(arm.W).addScaledVector(axis, arm.toolLen);
    }
    _a.divideScalar(d);
    _b.copy(up).addScaledVector(_a, -up.dot(_a)).normalize();     // in-plane direction for the elbow
    const along = (L1 * L1 - L2 * L2 + d * d) / (2 * d);
    arm.E.copy(S).addScaledVector(_a, along).addScaledVector(_b, Math.sqrt(Math.max(0, L1 * L1 - along * along)));
    arm.face.crossVectors(_a, _b);
    if (arm.face.z < 0) arm.face.negate();
    arm.place(axis);
  };

  // Planar pose for the floor arm: absolute link angles in the screen plane (y up).
  arm.angles = function (S, a1, a2, axis) {
    arm.S.copy(S);
    arm.E.set(S.x + L1 * Math.cos(a1), S.y + L1 * Math.sin(a1), S.z);
    arm.W.set(arm.E.x + L2 * Math.cos(a2), arm.E.y + L2 * Math.sin(a2), S.z);
    arm.tip.copy(arm.W).addScaledVector(axis, arm.toolLen);
    arm.tip.z += toolZ;                                  // the hand hangs in front of the forearm
    arm.face.set(0, 0, 1);
    arm.place(axis);
  };

  arm.place = function (axis) {
    const S = arm.S, f = arm.face;
    arm.base.position.copy(S);
    _c.set(side, 0, 0);
    aim(arm.shoulder, S, _c, f);
    aim(arm.upper, S, _a.subVectors(arm.E, S), f);
    aim(arm.elbow, arm.E, _a, f);
    aim(arm.fore, arm.E, _b.subVectors(arm.W, arm.E), f);
    aim(arm.wrist, arm.W, _b, f);
    aim(arm.toolGroup, arm.W, axis, f);
    arm.toolGroup.position.z += toolZ;
    // Strut: from a lug under the shoulder to a lug under the upper arm.
    const down = arm.upper.quaternion, lug = _c.set(0, 1, 0).applyQuaternion(down);
    const sign = lug.y > 0 ? -1 : 1;
    const p1 = _p1.copy(S).addScaledVector(_a.subVectors(arm.E, S).normalize(), L1 * 0.5).addScaledVector(lug, sign * 30 * s);
    const p0 = _p0.copy(S); p0.x -= side * 16 * s; p0.y -= (opts.floor ? 0.55 * opts.floorDrop : 74 * s);
    if (!opts.floor) p0.z -= 30 * s;
    const dir = _pd.subVectors(p1, p0);
    aim(arm.sleeve, p0, dir, f);
    aim(arm.rod, p1, dir.negate(), f);
    // Cable: off the back of the upper arm, slack round the elbow, onto the forearm.
    ku.set(0, 1, 0).applyQuaternion(arm.upper.quaternion); kf.set(0, 1, 0).applyQuaternion(arm.fore.quaternion);
    k0.copy(S).addScaledVector(_a.subVectors(arm.E, S).normalize(), L1 * 0.78).addScaledVector(ku, 37 * s).addScaledVector(f, 9 * s);
    k2.copy(arm.E).addScaledVector(_b.subVectors(arm.W, arm.E).normalize(), L2 * 0.2).addScaledVector(kf, 31 * s).addScaledVector(f, 9 * s);
    k1.copy(arm.E).addScaledVector(ku.add(kf).normalize(), 78 * s).addScaledVector(f, 16 * s);
    arm.cable.userData.update(k0, k1, k2, f);
  };

  arm.setGrip = function (g) {                           // 0 open, 1 closed on a core
    if (!arm.fingers) return;
    const open = opts.gripOpen || 16 * s, closed = opts.gripClosed || 11 * s;
    for (const fgr of arm.fingers) fgr.position.y = fgr.userData.sign * (open + (closed - open) * g);
  };
  arm.setGrip(0);
  return arm;
}
