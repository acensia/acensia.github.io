// Effects for the factory overlay: sparks, weld seams that cool, smoke, glows and bolts.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/BufferGeometryUtils.js';

// Adds light to whatever is behind the canvas without changing its alpha, so the page
// underneath brightens the way it would under a real flash.
function additive(map) {
  return new THREE.MeshBasicMaterial({
    map, transparent: true, depthWrite: false, toneMapped: false,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
    blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor
  });
}

// A pool of flat quads facing the viewer, each with its own size, direction and colour.
class Quads {
  constructor(scene, material, max, order = 0) {
    this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), material, max);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.renderOrder = order;
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3);
    this.m = this.mesh.instanceMatrix.array;
    this.c = this.mesh.instanceColor.array;
    this.max = max;
    scene.add(this.mesh);
  }
  put(i, x, y, z, ax, ay, len, wid, r, g, b) {
    const o = i * 16, m = this.m, k = i * 3;
    m[o] = ax * len; m[o + 1] = ay * len; m[o + 2] = 0; m[o + 3] = 0;
    m[o + 4] = -ay * wid; m[o + 5] = ax * wid; m[o + 6] = 0; m[o + 7] = 0;
    m[o + 8] = 0; m[o + 9] = 0; m[o + 10] = 1; m[o + 11] = 0;
    m[o + 12] = x; m[o + 13] = y; m[o + 14] = z; m[o + 15] = 1;
    this.c[k] = r; this.c[k + 1] = g; this.c[k + 2] = b;
  }
  commit(n) {
    this.mesh.count = n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor.needsUpdate = true;
  }
}

export class Sparks {
  constructor(scene, tex, max = 900) {
    this.q = new Quads(scene, additive(tex.glow), max, 3);
    this.p = new Float32Array(max * 8);                  // x y z vx vy vz life ttl
    this.n = 0; this.max = max;
  }
  emit(x, y, z, dx, dy, dz, count, speed, spread) {
    const p = this.p;
    for (let i = 0; i < count && this.n < this.max; i++) {
      const o = this.n++ * 8;
      let vx = dx + (Math.random() * 2 - 1) * spread, vy = dy + (Math.random() * 2 - 1) * spread, vz = dz + (Math.random() * 2 - 1) * spread;
      const k = speed * (0.25 + Math.random() * Math.random() * 1.3) / (Math.hypot(vx, vy, vz) || 1);
      p[o] = x; p[o + 1] = y; p[o + 2] = z;
      p[o + 3] = vx * k; p[o + 4] = vy * k; p[o + 5] = vz * k;
      p[o + 6] = p[o + 7] = 0.3 + Math.random() * Math.random() * 1.1;
    }
  }
  update(dt) {
    const p = this.p;
    let i = 0;
    while (i < this.n) {
      const o = i * 8;
      p[o + 6] -= dt;
      if (p[o + 6] <= 0) {
        const last = --this.n * 8;
        for (let k = 0; k < 8; k++) p[o + k] = p[last + k];
        continue;
      }
      const drag = 1 - 0.9 * dt;
      p[o + 3] *= drag; p[o + 4] = p[o + 4] * drag - 1250 * dt; p[o + 5] *= drag;   // gravity runs down the screen
      p[o] += p[o + 3] * dt; p[o + 1] += p[o + 4] * dt; p[o + 2] += p[o + 5] * dt;
      if (p[o + 2] < 1.5) {                              // bounce off the page
        p[o + 2] = 1.5; p[o + 5] = Math.abs(p[o + 5]) * 0.32; p[o + 3] *= 0.72; p[o + 4] *= 0.72;
      }
      i++;
    }
    for (i = 0; i < this.n; i++) {
      const o = i * 8, vx = p[o + 3], vy = p[o + 4], sp = Math.hypot(vx, vy) || 1;
      const f = p[o + 6] / p[o + 7], len = Math.min(46, Math.max(3, sp * 0.034)), ax = vx / sp, ay = vy / sp;
      // white-hot, then yellow, orange and a dull red as it burns out
      const r = 0.5 + 1.3 * f, g = 0.12 + 1.25 * f * f, b = 0.02 + 0.85 * f * f * f;
      this.q.put(i, p[o] - ax * len * 0.45, p[o + 1] - ay * len * 0.45, p[o + 2], ax, ay, len, 2.7, r, g, b);
    }
    this.q.commit(this.n);
  }
}

// The bead a torch leaves behind: it glows, cools through orange and red, and stays as a grey line.
export class Seams {
  constructor(scene, tex, max = 900) {
    this.hot = new Quads(scene, additive(tex.glow), max, 2);
    this.bead = new Quads(scene, new THREE.MeshBasicMaterial({ map: tex.glow, color: 0x59626c, transparent: true, depthWrite: false, opacity: 0.85 }), max, 1);
    this.d = new Float32Array(max * 3);                  // x y born
    this.max = max; this.head = 0; this.count = 0;
  }
  add(x, y, t) {
    const o = this.head * 3;
    this.d[o] = x; this.d[o + 1] = y; this.d[o + 2] = t;
    this.head = (this.head + 1) % this.max;
    this.count = Math.min(this.max, this.count + 1);
  }
  update(t, cool = 1) {                                // cool > 1 shortens the glow
    let nh = 0, nb = 0;
    for (let i = 0; i < this.count; i++) {
      const o = i * 3, age = t - this.d[o + 2], x = this.d[o], y = this.d[o + 1];
      if (age < 60) {
        const s = age > 54 ? (60 - age) / 6 : 1;
        this.bead.put(nb++, x, y, 0.6, 1, 0, 6.5 * s, 6.5 * s, 1, 1, 1);
      }
      if (age * cool < 7) {
        const k = Math.exp(-age * cool * 0.75), w = Math.exp(-age * cool * 5);
        this.hot.put(nh++, x, y, 0.9, 1, 0, 13 + 9 * w, 13 + 9 * w, 1.5 * k + w, 0.42 * k * k + 1.1 * w, 0.05 * k * k * k + 0.8 * w);
      }
    }
    this.hot.commit(nh);
    this.bead.commit(nb);
  }
}

export class Smoke {
  constructor(scene, tex, max = 140) {
    this.q = new Quads(scene, additive(tex.puff), max, 2);
    this.p = new Float32Array(max * 8);                  // x y z vx life ttl vy strength
    this.n = 0; this.max = max;
  }
  emit(x, y, z, vx = (Math.random() - 0.5) * 70, vy = 52, strength = 1) {
    if (this.n >= this.max) return;
    const o = this.n++ * 8;
    this.p[o] = x + (Math.random() - 0.5) * 14; this.p[o + 1] = y; this.p[o + 2] = z + 6;
    this.p[o + 3] = vx; this.p[o + 6] = vy; this.p[o + 7] = strength;
    this.p[o + 4] = this.p[o + 5] = 1.6 + Math.random() * 1.4;
  }
  update(dt) {
    const p = this.p;
    let i = 0;
    while (i < this.n) {
      const o = i * 8;
      p[o + 4] -= dt;
      if (p[o + 4] <= 0) {
        const last = --this.n * 8;
        for (let k = 0; k < 8; k++) p[o + k] = p[last + k];
        continue;
      }
      p[o + 3] = (p[o + 3] + (Math.random() - 0.5) * 220 * dt) * (1 - 0.9 * dt);
      p[o + 6] += (52 - p[o + 6]) * Math.min(1, dt * 1.5);          // it all ends up rising
      p[o] += p[o + 3] * dt; p[o + 1] += p[o + 6] * dt; p[o + 2] += 12 * dt;
      i++;
    }
    for (i = 0; i < this.n; i++) {
      const o = i * 8, f = 1 - p[o + 4] / p[o + 5], size = 26 + 150 * f, a = Math.sin(Math.PI * Math.min(1, f * 1.15)) * 0.02 * p[o + 7];
      this.q.put(i, p[o], p[o + 1], p[o + 2], 1, 0, size, size, a, a * 1.1, a * 1.25);
    }
    this.q.commit(this.n);
  }
}

// Soft light blooms, rebuilt every frame: torch arcs, lamps, the glow under a hologram.
export class Glows {
  constructor(scene, tex, max = 48) { this.q = new Quads(scene, additive(tex.glow), max, 4); this.n = 0; this.max = max; }
  begin() { this.n = 0; }
  add(x, y, z, size, r, g, b) { if (this.n < this.max) this.q.put(this.n++, x, y, z, 1, 0, size, size, r, g, b); }
  end() { this.q.commit(this.n); }
}

// Hex bolts with washers, and the holes they go into.
export class Bolts {
  constructor(scene, material, max = 64) {
    const head = new THREE.CylinderGeometry(0.74, 1, 0.78, 6).rotateX(Math.PI / 2).translate(0, 0, 0.59).toNonIndexed();
    const washer = new THREE.CylinderGeometry(1.2, 1.2, 0.2, 20).rotateX(Math.PI / 2).translate(0, 0, 0.1).toNonIndexed();
    const shank = new THREE.CylinderGeometry(0.5, 0.5, 2.6, 10).rotateX(Math.PI / 2).translate(0, 0, -1.3).toNonIndexed();
    this.mesh = new THREE.InstancedMesh(mergeGeometries([head, washer, shank]), material, max);
    this.mesh.castShadow = true; this.mesh.frustumCulled = false; this.mesh.count = 0;
    this.holes = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 18), new THREE.MeshBasicMaterial({ color: 0x010203 }), max);
    this.holes.frustumCulled = false; this.holes.count = 0;
    this.rim = new THREE.InstancedMesh(new THREE.RingGeometry(1, 1.32, 20), new THREE.MeshBasicMaterial({ color: 0x2b3440 }), max);
    this.rim.frustumCulled = false; this.rim.count = 0;
    scene.add(this.holes, this.rim, this.mesh);
    this.o = new THREE.Object3D();
  }
  setCount(n) { this.mesh.count = this.holes.count = this.rim.count = n; }
  hole(i, x, y, size) {
    const o = this.o;
    o.rotation.set(0, 0, 0); o.scale.setScalar(size * 0.62); o.position.set(x, y, 0.35);
    o.updateMatrix(); this.holes.setMatrixAt(i, o.matrix); this.rim.setMatrixAt(i, o.matrix);
    this.holes.instanceMatrix.needsUpdate = true; this.rim.instanceMatrix.needsUpdate = true;
  }
  bolt(i, x, y, z, spin, size) {                         // size 0 hides it
    const o = this.o;
    o.rotation.set(0, 0, spin); o.scale.setScalar(size); o.position.set(x, y, z);
    o.updateMatrix(); this.mesh.setMatrixAt(i, o.matrix);
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
