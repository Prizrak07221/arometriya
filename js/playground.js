// Басты беттегі ым-ишара песочницасы: қараңғы тұманда қалқып тұрған
// геометриялық денелерді қолмен жасауға, ұстауға, лақтыруға, үлкейтуге
// және айналдыруға болады.
//
// Камера кескіні canvas-тың артында тұрады, сондықтан рендерер мөлдір.
// Қол танылмаса да бәрі жұмыс істейді: денелерді тінтуірмен/саусақпен
// сүйреуге болады.

import * as THREE from "three";
import { BONES } from "./hands.js";

const FOG = 0x060b12;

/** Саусақ саны → қандай дене жасалады */
export const SHAPES = [
  null,
  { id: "cone", name: "Конус", make: () => new THREE.ConeGeometry(0.62, 1.25, 40), color: 0x4e9bd4 },
  { id: "cylinder", name: "Цилиндр", make: () => new THREE.CylinderGeometry(0.55, 0.55, 1.2, 40), color: 0x52b788 },
  { id: "tetra", name: "Үшбұрышты пирамида", make: () => new THREE.TetrahedronGeometry(0.8), color: 0xe0a45f },
  { id: "cube", name: "Куб", make: () => new THREE.BoxGeometry(1.1, 1.1, 1.1), color: 0x9a7bb0 },
  { id: "sphere", name: "Шар", make: () => new THREE.SphereGeometry(0.68, 36, 24), color: 0x5bc0be },
];

const MAX_BODIES = 14;
const HOLD_CREATE = 620; // ашық алақанды қанша ұстау керек, мс
const HOLD_DELETE = 520; // жұдырықты қанша ұстау керек, мс

export class Playground {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{onHud?: (state: object) => void}} opts
   */
  constructor(canvas, { onHud } = {}) {
    this.canvas = canvas;
    this.onHud = onHud || (() => {});

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(FOG, 0.085);

    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
    this.camera.position.set(0, 0, 7);

    this.scene.add(new THREE.AmbientLight(0x9fc4e4, 0.55));
    const key = new THREE.DirectionalLight(0xffffff, 1.15);
    key.position.set(3, 4, 6);
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0x6fa8d6, 0.7);
    rim.position.set(-4, -2, -3);
    this.scene.add(rim);

    this.bodies = [];
    this.group = new THREE.Group();
    this.scene.add(this.group);

    this._buildMotes();
    this._buildHands();

    this.tracker = null;
    this.hold = new Map(); // қол → {create, delete} таймерлері
    this.grabs = new Map(); // қол → дене
    this.twoHand = null;

    this._pointer = { active: false, body: null, last: null, vel: new THREE.Vector3() };
    this._raycaster = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();

    this._resize = this._resize.bind(this);
    this._frame = this._frame.bind(this);
    this._onDown = this._onDown.bind(this);
    this._onMove = this._onMove.bind(this);
    this._onUp = this._onUp.bind(this);

    window.addEventListener("resize", this._resize);
    canvas.addEventListener("pointerdown", this._onDown);
    window.addEventListener("pointermove", this._onMove);
    window.addEventListener("pointerup", this._onUp);
    window.addEventListener("pointercancel", this._onUp);

    this.running = false;
    this._last = performance.now();
    this._resize();
  }

  /** Тұман бөлшектері: камера кескінінің үстінде «түтін» сезімін береді */
  _buildMotes() {
    const N = 420;
    const pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 16;
      pos[i * 3 + 1] = (Math.random() - 0.5) * 10;
      pos[i * 3 + 2] = (Math.random() - 0.5) * 12 - 2;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    this.motes = new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        color: 0x8fb6d8,
        size: 0.075,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: true,
      }),
    );
    this.scene.add(this.motes);
  }

  /** Қолдың қаңқасы мен шымшу нүктелері */
  _buildHands() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(2 * BONES.length * 2 * 3), 3));
    this.handLines = new THREE.LineSegments(
      geo,
      new THREE.LineBasicMaterial({ color: 0x7fd4ff, transparent: true, opacity: 0.55, fog: false }),
    );
    this.handLines.frustumCulled = false;
    this.scene.add(this.handLines);

    this.cursors = [0, 1].map(() => {
      const m = new THREE.Mesh(
        new THREE.SphereGeometry(0.1, 20, 14),
        new THREE.MeshBasicMaterial({ color: 0x9fe4ff, transparent: true, opacity: 0.85, fog: false }),
      );
      m.visible = false;
      this.scene.add(m);
      return m;
    });
  }

  attachTracker(tracker) {
    this.tracker = tracker;
  }

  start() {
    if (this.running) return;
    this.running = true;
    this._last = performance.now();
    this.renderer.setAnimationLoop(this._frame);
  }

  stop() {
    this.running = false;
    this.renderer.setAnimationLoop(null);
  }

  dispose() {
    this.stop();
    window.removeEventListener("resize", this._resize);
    this.canvas.removeEventListener("pointerdown", this._onDown);
    window.removeEventListener("pointermove", this._onMove);
    window.removeEventListener("pointerup", this._onUp);
    window.removeEventListener("pointercancel", this._onUp);
    for (const b of this.bodies.slice()) this._removeBody(b, true);
    this.renderer.dispose();
  }

  _resize() {
    const el = this.canvas.parentElement;
    if (!el) return;
    const w = el.clientWidth || 1;
    const h = el.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();

    this.tanHalf = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const halfH = this.tanHalf * this.camera.position.z;
    this.half = { x: halfH * this.camera.aspect, y: halfH };
    this.bounds = { zMin: -3, zMax: 1.4 };
  }

  /**
   * Кадрдың шеті дене тұрған тереңдікте қайда екенін есептеу.
   * Камераға жақын дене үлкенірек көрінеді, сондықтан шекара да тарлау.
   */
  _limitAt(z) {
    const d = Math.max(this.camera.position.z - z, 0.5);
    const y = this.tanHalf * d;
    return { x: y * this.camera.aspect, y };
  }

  /* ------------------------------------------------------------ */
  /*  Денелер                                                       */
  /* ------------------------------------------------------------ */

  /** @param {number} kind 1..5 — саусақ саны */
  spawn(kind, at) {
    const spec = SHAPES[Math.min(Math.max(kind, 1), 5)];
    if (!spec) return null;

    const geo = spec.make();
    geo.computeBoundingSphere();
    const mesh = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({
        color: spec.color,
        roughness: 0.32,
        metalness: 0.12,
        emissive: new THREE.Color(spec.color).multiplyScalar(0.18),
        transparent: true,
        opacity: 0.92,
      }),
    );
    mesh.position.copy(at || new THREE.Vector3(0, 0, 0));
    mesh.scale.setScalar(0.01);
    mesh.rotation.set(Math.random() * 3, Math.random() * 3, 0);

    const body = {
      spec,
      mesh,
      base: geo.boundingSphere ? geo.boundingSphere.radius : 0.8,
      scale: 1,
      grow: 1, // көрінуге арналған анимация
      vel: new THREE.Vector3((Math.random() - 0.5) * 0.4, 0.12, 0),
      spin: new THREE.Vector3((Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 0.7, 0),
      phase: Math.random() * 6.28,
      dying: 0,
    };
    this.group.add(mesh);
    this.bodies.push(body);

    while (this.bodies.length > MAX_BODIES) {
      const old = this.bodies.find((b) => !this._isGrabbed(b));
      if (!old) break;
      this._removeBody(old);
    }
    return body;
  }

  /** Бастапқыда бірнеше дене қойып қою — бос сахна көңілсіз */
  seed(count = 2) {
    for (let i = 0; i < count; i++) {
      const z = (Math.random() - 0.5) * 1.4;
      const lim = this._limitAt(z);
      const at = new THREE.Vector3(
        (Math.random() - 0.5) * 2 * Math.max(lim.x - 1.1, 0.4),
        (Math.random() - 0.5) * 2 * Math.max(lim.y - 1.1, 0.4),
        z,
      );
      const b = this.spawn(1 + Math.floor(Math.random() * 5), at);
      if (b) b.grow = 1;
    }
  }

  _isGrabbed(body) {
    for (const b of this.grabs.values()) if (b === body) return true;
    return this._pointer.body === body;
  }

  _removeBody(body, now = false) {
    if (now) {
      this.group.remove(body.mesh);
      body.mesh.geometry.dispose();
      body.mesh.material.dispose();
      this.bodies = this.bodies.filter((b) => b !== body);
      return;
    }
    body.dying = body.dying || 1;
  }

  radiusOf(body) {
    return body.base * body.scale * body.grow;
  }

  /** Нүктеге ең жақын дене (ұстау үшін) */
  _nearest(point, reach = 1.0) {
    let best = null;
    let bestD = Infinity;
    for (const b of this.bodies) {
      if (b.dying) continue;
      const d = b.mesh.position.distanceTo(point) - this.radiusOf(b);
      if (d < reach && d < bestD) {
        best = b;
        bestD = d;
      }
    }
    return best;
  }

  /* ------------------------------------------------------------ */
  /*  Координаталар                                                 */
  /* ------------------------------------------------------------ */

  /** Қалыпталған [0..1] нүктені сахна координатасына аудару */
  toWorld(nx, ny, size) {
    // қол неғұрлым үлкен көрінсе, соғұрлым жақын
    const t = THREE.MathUtils.clamp((size - 0.08) / 0.17, 0, 1);
    return new THREE.Vector3(
      (nx - 0.5) * 2 * this.half.x,
      (0.5 - ny) * 2 * this.half.y,
      THREE.MathUtils.lerp(-2.2, 1.4, t),
    );
  }

  /* ------------------------------------------------------------ */
  /*  Ым-ишараларды өңдеу                                           */
  /* ------------------------------------------------------------ */

  _handState(key) {
    if (!this.hold.has(key)) {
      this.hold.set(key, { create: 0, del: 0, lastPalm: null, lastRoll: null, track: [] });
    }
    return this.hold.get(key);
  }

  _processHands(dt) {
    const hands = (this.tracker && this.tracker.active ? this.tracker.hands : []) || [];
    const seen = new Set();
    const hud = { hands: hands.length, create: 0, del: 0, label: "", bodies: this.bodies.length };

    const pinching = [];

    hands.forEach((h, i) => {
      const key = h.hand + (hands.filter((o, j) => j < i && o.hand === h.hand).length || "");
      seen.add(key);
      const st = this._handState(key);
      const world = this.toWorld(h.pinchPoint.x, h.pinchPoint.y, h.size);

      // ---- шымшу: ұстау, жылжыту, лақтыру ----
      if (h.pinch) {
        let body = this.grabs.get(key);
        if (!body) {
          body = this._nearest(world, 1.1);
          if (body) {
            this.grabs.set(key, body);
            st.track = [];
            st.lastRoll = h.roll;
          }
        }
        if (body && !body.dying) {
          const prev = body.mesh.position.clone();
          body.mesh.position.lerp(world, 0.45);
          const v = body.mesh.position.clone().sub(prev).divideScalar(Math.max(dt, 1 / 120));
          st.track.push(v);
          if (st.track.length > 5) st.track.shift();
          body.vel.set(0, 0, 0);

          // бір қолмен ұстап тұрып алақанды бұрсаң — дене де бұрылады
          if (st.lastRoll != null) {
            let d = h.roll - st.lastRoll;
            while (d > Math.PI) d -= 2 * Math.PI;
            while (d < -Math.PI) d += 2 * Math.PI;
            body.mesh.rotateZ(d);
            body.spin.z = d / Math.max(dt, 1 / 120) * 0.25;
          }
          st.lastRoll = h.roll;
          pinching.push({ key, hand: h, body, world });
        }
        st.create = 0;
        st.del = 0;
        hud.label = hud.label || "Ұстап тұр";
      } else {
        const body = this.grabs.get(key);
        if (body) {
          // жіберген сәттегі жылдамдық — лақтыру
          const v = new THREE.Vector3();
          for (const s of st.track) v.add(s);
          if (st.track.length) v.divideScalar(st.track.length);
          body.vel.copy(v.clampLength(0, 18));
          this.grabs.delete(key);
          st.track = [];
          st.lastRoll = null;
        }

        // ---- ашық алақан: жаңа дене ----
        if (h.open && h.fingers >= 1) {
          const palmW = this.toWorld(h.palm.x, h.palm.y, h.size);
          const moved = st.lastPalm ? palmW.distanceTo(st.lastPalm) : 0;
          if (moved < 0.35) {
            st.create += dt * 1000;
          } else {
            st.create = 0;
          }
          st.lastPalm = palmW;
          hud.create = Math.min(st.create / HOLD_CREATE, 1);
          const spec = SHAPES[Math.min(h.fingers, 5)];
          if (spec) hud.label = `${h.fingers} саусақ — ${spec.name}`;
          if (st.create >= HOLD_CREATE) {
            st.create = -900; // қайта жасамас үшін кідіріс
            this.spawn(h.fingers, palmW);
          }
        } else {
          st.create = Math.min(st.create + dt * 1000, 0);
          st.lastPalm = null;
        }

        // ---- жұдырық: денені өшіру ----
        if (h.fist) {
          const target = this._nearest(this.toWorld(h.palm.x, h.palm.y, h.size), 1.0);
          if (target) {
            st.del += dt * 1000;
            hud.del = Math.min(st.del / HOLD_DELETE, 1);
            hud.label = "Өшіру…";
            if (st.del >= HOLD_DELETE) {
              st.del = 0;
              this._removeBody(target);
            }
          } else {
            st.del = 0;
          }
        } else {
          st.del = 0;
        }
      }
    });

    // жоғалған қолдардың ұстағанын жіберу
    for (const key of Array.from(this.grabs.keys())) {
      if (!seen.has(key)) this.grabs.delete(key);
    }

    // ---- екі қол бір денені ұстаса: үлкейту және бұру ----
    if (pinching.length === 2 && pinching[0].body === pinching[1].body) {
      const [a, b] = pinching;
      const body = a.body;
      const gap = a.world.distanceTo(b.world);
      const ang = Math.atan2(b.world.y - a.world.y, b.world.x - a.world.x);
      if (this.twoHand && this.twoHand.body === body) {
        const k = gap / Math.max(this.twoHand.gap, 0.2);
        body.scale = THREE.MathUtils.clamp(body.scale * k, 0.35, 3.2);
        let d = ang - this.twoHand.ang;
        while (d > Math.PI) d -= 2 * Math.PI;
        while (d < -Math.PI) d += 2 * Math.PI;
        body.mesh.rotateZ(d);
        hud.label = "Үлкейту / бұру";
      }
      this.twoHand = { body, gap, ang };
      // дене екі шымшудың ортасында тұрады
      body.mesh.position.lerp(a.world.clone().add(b.world).multiplyScalar(0.5), 0.5);
    } else {
      this.twoHand = null;
    }

    // ---- қолды сызу ----
    this._drawHands(hands);
    this.onHud(hud);
  }

  _drawHands(hands) {
    const attr = this.handLines.geometry.getAttribute("position");
    const arr = attr.array;
    let k = 0;
    for (const h of hands.slice(0, 2)) {
      for (const [i, j] of BONES) {
        const p = this.toWorld(h.points[i].x, h.points[i].y, h.size);
        const q = this.toWorld(h.points[j].x, h.points[j].y, h.size);
        arr[k++] = p.x; arr[k++] = p.y; arr[k++] = p.z;
        arr[k++] = q.x; arr[k++] = q.y; arr[k++] = q.z;
      }
    }
    while (k < arr.length) arr[k++] = 0;
    attr.needsUpdate = true;
    this.handLines.visible = hands.length > 0;

    this.cursors.forEach((c, i) => {
      const h = hands[i];
      c.visible = !!h;
      if (!h) return;
      c.position.copy(this.toWorld(h.pinchPoint.x, h.pinchPoint.y, h.size));
      const tight = THREE.MathUtils.clamp(1 - h.pinchGap / 1.2, 0, 1);
      c.scale.setScalar(0.7 + tight * 0.9);
      c.material.opacity = 0.35 + tight * 0.55;
    });
  }

  /* ------------------------------------------------------------ */
  /*  Тінтуірмен де жұмыс істейді                                   */
  /* ------------------------------------------------------------ */

  _pick(ev) {
    const r = this.canvas.getBoundingClientRect();
    this._ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    this._raycaster.setFromCamera(this._ndc, this.camera);
    const hit = this._raycaster.intersectObjects(this.group.children, false)[0];
    if (!hit) return null;
    return this.bodies.find((b) => b.mesh === hit.object) || null;
  }

  _planePoint(ev, z) {
    const r = this.canvas.getBoundingClientRect();
    this._ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    this._raycaster.setFromCamera(this._ndc, this.camera);
    const plane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -z);
    const out = new THREE.Vector3();
    return this._raycaster.ray.intersectPlane(plane, out) ? out : null;
  }

  _onDown(ev) {
    const body = this._pick(ev);
    if (!body) return;
    this._pointer.active = true;
    this._pointer.body = body;
    this._pointer.last = body.mesh.position.clone();
    this._pointer.vel.set(0, 0, 0);
    body.vel.set(0, 0, 0);
    this.canvas.setPointerCapture?.(ev.pointerId);
  }

  _onMove(ev) {
    const p = this._pointer;
    if (!p.active || !p.body) return;
    const target = this._planePoint(ev, p.body.mesh.position.z);
    if (!target) return;
    const prev = p.body.mesh.position.clone();
    p.body.mesh.position.lerp(target, 0.6);
    p.vel.copy(p.body.mesh.position.clone().sub(prev).multiplyScalar(45));
  }

  _onUp() {
    const p = this._pointer;
    if (p.body) p.body.vel.copy(p.vel.clampLength(0, 18));
    p.active = false;
    p.body = null;
  }

  /* ------------------------------------------------------------ */
  /*  Физика және кадр                                              */
  /* ------------------------------------------------------------ */

  _step(dt) {
    const B = this.bounds;

    for (const b of this.bodies.slice()) {
      // пайда болу / жоғалу анимациясы
      if (b.dying) {
        b.grow -= dt * 3.4;
        if (b.grow <= 0.02) {
          this._removeBody(b, true);
          continue;
        }
      } else if (b.grow < 1) {
        b.grow = Math.min(1, b.grow + dt * 3.2);
      }
      b.mesh.scale.setScalar(Math.max(b.scale * b.grow, 0.001));

      if (this._isGrabbed(b)) continue;

      b.mesh.position.addScaledVector(b.vel, dt);
      b.vel.multiplyScalar(1 - Math.min(dt * 0.55, 0.4));
      // баяу қалқу
      b.vel.y += Math.sin(performance.now() / 1400 + b.phase) * dt * 0.16;

      b.mesh.rotation.x += b.spin.x * dt;
      b.mesh.rotation.y += b.spin.y * dt;
      b.spin.multiplyScalar(1 - Math.min(dt * 0.3, 0.3));

      const r = this.radiusOf(b);
      const p = b.mesh.position;
      const lim = this._limitAt(p.z);
      const bx = Math.max(lim.x - r * 1.15, 0.4);
      const by = Math.max(lim.y - r * 1.15, 0.4);
      if (p.x < -bx) { p.x = -bx; b.vel.x = Math.abs(b.vel.x) * 0.68; }
      if (p.x > bx) { p.x = bx; b.vel.x = -Math.abs(b.vel.x) * 0.68; }
      if (p.y < -by) { p.y = -by; b.vel.y = Math.abs(b.vel.y) * 0.68; }
      if (p.y > by) { p.y = by; b.vel.y = -Math.abs(b.vel.y) * 0.68; }

      // Шетке жабысып қалмасын: шекараның 60 пайызынан асса, ортаға қарай
      // әлсіз күш әсер етеді. Онсыз қалқу күші денелерді жиекке тықсырады.
      const soft = 0.6;
      if (Math.abs(p.x) > bx * soft) b.vel.x -= Math.sign(p.x) * (Math.abs(p.x) - bx * soft) * dt * 1.4;
      if (Math.abs(p.y) > by * soft) b.vel.y -= Math.sign(p.y) * (Math.abs(p.y) - by * soft) * dt * 1.4;
      if (p.z < B.zMin + r) { p.z = B.zMin + r; b.vel.z = Math.abs(b.vel.z) * 0.68; }
      if (p.z > B.zMax - r) { p.z = B.zMax - r; b.vel.z = -Math.abs(b.vel.z) * 0.68; }
    }

    // денелердің бір-бірімен соқтығысуы
    for (let i = 0; i < this.bodies.length; i++) {
      const a = this.bodies[i];
      if (a.dying) continue;
      for (let j = i + 1; j < this.bodies.length; j++) {
        const c = this.bodies[j];
        if (c.dying) continue;
        const d = new THREE.Vector3().subVectors(c.mesh.position, a.mesh.position);
        const min = this.radiusOf(a) + this.radiusOf(c);
        const len = d.length();
        if (len > min || len < 1e-5) continue;
        d.divideScalar(len);
        const push = (min - len) / 2;
        const aFree = !this._isGrabbed(a);
        const cFree = !this._isGrabbed(c);
        if (aFree) a.mesh.position.addScaledVector(d, -push);
        if (cFree) c.mesh.position.addScaledVector(d, push);
        const rel = new THREE.Vector3().subVectors(c.vel, a.vel).dot(d);
        if (rel < 0) {
          const imp = d.clone().multiplyScalar(rel * 0.7);
          if (aFree) a.vel.add(imp);
          if (cFree) c.vel.sub(imp);
        }
      }
    }
  }

  _frame() {
    const now = performance.now();
    const dt = Math.min((now - this._last) / 1000, 1 / 20);
    this._last = now;

    this._processHands(dt);
    this._step(dt);

    this.motes.rotation.y += dt * 0.012;
    this.motes.position.y = Math.sin(now / 5200) * 0.35;

    this.renderer.render(this.scene, this.camera);
  }
}
