// Pooled GPU particles (single draw call): exhaust flame + smoke, docking bursts, orbital glow pulses.

import * as THREE from 'three';
import { createGlowTexture } from './ProceduralTextures.js';

const VERT = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
attribute vec3 aColor;
uniform float uPixelScale;
varying float vAlpha;
varying vec3 vColor;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = aSize * uPixelScale / max(0.01, -mv.z);
  vAlpha = aAlpha;
  vColor = aColor;
  gl_Position = projectionMatrix * mv;
}
`;
const FRAG = /* glsl */ `
uniform sampler2D uMap;
varying float vAlpha;
varying vec3 vColor;
void main() {
  vec4 t = texture2D(uMap, gl_PointCoord);
  float a = t.a * vAlpha;
  if (a < 0.003) discard;
  gl_FragColor = vec4(vColor * a, a);
}
`;

const _c = new THREE.Color();

export class Effects {
  constructor(scene, { max = 1200 } = {}) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max).fill(1);
    this.grow = new Float32Array(max);
    this.drag = new Float32Array(max);
    this.cursor = 0;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    this.material = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: createGlowTexture('255,255,255', 64) }, uPixelScale: { value: 900 } },
      vertexShader: VERT,
      fragmentShader: FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(g, this.material);
    this.points.frustumCulled = false;
    this.points.name = 'particles';
    this.points.renderOrder = 20;
    scene.add(this.points);

    // Orbital glow pulse rings (sprite pool)
    this.pulseTex = createGlowTexture('120,240,255', 128);
    this.pulses = [];
    for (let i = 0; i < 6; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.pulseTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0 }));
      s.visible = false;
      s.userData = { t: 1, dur: 1, scale: 0.05 };
      scene.add(s);
      this.pulses.push(s);
    }
  }

  setPixelScale(v) {
    this.material.uniforms.uPixelScale.value = v;
  }

  emit(p, v, color, life, size, { grow = 0, drag = 0 } = {}) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    this.pos.set([p.x, p.y, p.z], i * 3);
    this.vel.set([v.x, v.y, v.z], i * 3);
    _c.set(color);
    this.col.set([_c.r, _c.g, _c.b], i * 3);
    this.size[i] = size;
    this.alpha[i] = 1;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.grow[i] = grow;
    this.drag[i] = drag;
  }

  /** Flame + smoke at a nozzle (world), exhaust direction `dir` (world, unit), `scale` ~ rocket size. */
  exhaust(p, dir, scale = 1, intensity = 1, { vacuum = false, smokeOnly = false } = {}) {
    const n = smokeOnly ? 0 : Math.round(3 * intensity);
    for (let k = 0; k < n; k++) {
      const j = 0.25;
      const v = { x: (dir.x + (Math.random() - 0.5) * j) * 0.25 * scale, y: (dir.y + (Math.random() - 0.5) * j) * 0.25 * scale, z: (dir.z + (Math.random() - 0.5) * j) * 0.25 * scale };
      const col = vacuum ? (Math.random() < 0.5 ? 0xbff6ff : 0xffffff) : Math.random() < 0.5 ? 0xffd27a : 0xff7a2a;
      this.emit(p, v, col, 0.35 + Math.random() * 0.2, (vacuum ? 0.009 : 0.012) * scale, { grow: 0.01 * scale, drag: 1.5 });
    }
    if (!vacuum && Math.random() < 0.8 * intensity) {
      const v = { x: (dir.x + (Math.random() - 0.5) * 0.8) * 0.06 * scale, y: (dir.y + (Math.random() - 0.5) * 0.4) * 0.06 * scale + 0.01 * scale, z: (dir.z + (Math.random() - 0.5) * 0.8) * 0.06 * scale };
      this.emit(p, v, 0x6a6e78, 1.6 + Math.random(), 0.02 * scale, { grow: 0.05 * scale, drag: 0.6 });
    }
  }

  /** Celebratory cyan/gold burst. */
  burst(p, { count = 220, speed = 0.12, colors = [0x22e6ff, 0xffd54a, 0xffffff], size = 0, life = 0, drag = 1.2 } = {}) {
    for (let k = 0; k < count; k++) {
      const u = Math.random() * 2 - 1;
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(1 - u * u);
      const s = speed * (0.3 + Math.random() * 0.7);
      this.emit(p, { x: r * Math.cos(a) * s, y: u * s, z: r * Math.sin(a) * s }, colors[k % colors.length], life || 0.9 + Math.random() * 0.9, size || 0.006 + Math.random() * 0.006, { drag, grow: size ? size * 0.6 : 0 });
    }
  }

  /** Expanding glow pulse at a world position. */
  pulse(p, { scale = 0.06, dur = 1.0, color = 0x7ff6ff } = {}) {
    const s = this.pulses.find((x) => !x.visible) ?? this.pulses[0];
    s.position.set(p.x, p.y, p.z);
    s.material.color.set(color);
    s.userData = { t: 0, dur, scale };
    s.visible = true;
  }

  update(dt) {
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) {
        if (this.alpha[i] !== 0) this.alpha[i] = 0;
        continue;
      }
      this.life[i] -= dt;
      const k = Math.exp(-this.drag[i] * dt);
      const i3 = i * 3;
      this.vel[i3] *= k;
      this.vel[i3 + 1] *= k;
      this.vel[i3 + 2] *= k;
      this.pos[i3] += this.vel[i3] * dt;
      this.pos[i3 + 1] += this.vel[i3 + 1] * dt;
      this.pos[i3 + 2] += this.vel[i3 + 2] * dt;
      this.size[i] += this.grow[i] * dt;
      const f = Math.max(0, this.life[i] / this.maxLife[i]);
      this.alpha[i] = f * f;
    }
    const a = this.points.geometry.attributes;
    a.position.needsUpdate = a.aSize.needsUpdate = a.aAlpha.needsUpdate = a.aColor.needsUpdate = true;
    for (const s of this.pulses) {
      if (!s.visible) continue;
      s.userData.t += dt / s.userData.dur;
      const t = s.userData.t;
      if (t >= 1) {
        s.visible = false;
        continue;
      }
      s.scale.setScalar(s.userData.scale * (0.3 + t * 1.7));
      s.material.opacity = 0.9 * (1 - t);
    }
  }

  dispose() {
    this.points.geometry.dispose();
    this.material.dispose();
    this.points.removeFromParent();
    for (const s of this.pulses) {
      s.material.dispose();
      s.removeFromParent();
    }
  }
}
