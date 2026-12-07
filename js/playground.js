// Басты беттегі ым-ишара песочницасы.
//
// Әр дене — голограмма: жарқыраған сым қаңқа, төбелерінде ақ түйіндер,
// ішінде екінші фигура және айналасында орбиталық сақиналар. Камера кескіні
// canvas-тың артында тұрады, сондықтан рендерер мөлдір.
//
// Қол танылмаса да бәрі жұмыс істейді: денелерді тінтуірмен сүйреуге болады.

import * as THREE from "three";
import { BONES } from "./hands.js";

const FOG = 0x060b12;

/** Голограмманың түстері — төменгі панельдегі төрт нүкте */
export const PALETTE = {
  cyan: { edge: 0x7fe3ff, inner: 0xeaf6ff, face: 0x2ea8d8 },
  green: { edge: 0x8ff0a4, inner: 0xeafff0, face: 0x35b36a },
  red: { edge: 0xff6b7a, inner: 0xffecef, face: 0xd14455 },
  yellow: { edge: 0xffd93d, inner: 0xfff8e0, face: 0xd4a81f },
};

/** Саусақ саны → қандай дене жасалады */
export const SHAPES = [
  null,
  { id: "cone", name: "Конус", make: () => new THREE.ConeGeometry(0.62, 1.25, 22) },
  { id: "cylinder", name: "Цилиндр", make: () => new THREE.CylinderGeometry(0.55, 0.55, 1.2, 22) },
  { id: "tetra", name: "Үшбұрышты пирамида", make: () => new THREE.TetrahedronGeometry(0.82) },
  { id: "cube", name: "Куб", make: () => new THREE.BoxGeometry(1.1, 1.1, 1.1) },
  { id: "sphere", name: "Шар", make: () => new THREE.SphereGeometry(0.68, 16, 10) },
];

const MAX_BODIES = 8;
const HOLD_CREATE = 620; // ашық алақанды қанша ұстау керек, мс
const HOLD_DELETE = 520; // жұдырықты қанша ұстау керек, мс

/** Қайталанбайтын төбелер — олардың үстіне ақ түйіндер қойылады */
function uniqueVertices(geo) {
  const pos = geo.getAttribute("position");
  const seen = new Set();
  const out = [];
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const key = `${x.toFixed(3)},${y.toFixed(3)},${z.toFixed(3)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(x, y, z);
  }
  return new Float32Array(out);
}

/** Орбиталық сақина: голограмманы айналып тұратын жұқа шеңбер */
function ringGeometry(radius, segments = 72) {
  const pts = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push(Math.cos(a) * radius, 0, Math.sin(a) * radius);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(pts), 3));
  return g;
}

export class Playground {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{onHud?: (state: object) => void, labelLayer?: HTMLElement}} opts
   */
  constructor(canvas, { onHud, labelLayer } = {}) {
    this.canvas = canvas;
    this.onHud = onHud || (() => {});
    this.labelLayer = labelLayer || null;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: true,
      powerPreference: "high-performance",
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(FOG, 0.07);

    this.camera = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
    this.camera.position.set(0, 0, 7);

    this.color = "cyan";
    this.bodies = [];
    this.shards = [];
    this.counter = 0;
    this.group = new THREE.Group();
    this.scene.add(this.group);

    this._buildMotes();
    this._buildHands();

    this.tracker = null;
    this.hold = new Map();
    this.grabs = new Map();
    this.twoHand = null;
    this._clapGap = null;
    this._clapAt = 0;

    this._pointer = { active: false, body: null, vel: new THREE.Vector3() };
    this._raycaster = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this._proj = new THREE.Vector3();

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

  /** Ауадағы шаң: голограмманың айналасындағы ұсақ ұшқындар */
  _buildMotes() {
    const N = 520;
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
        color: 0xcfe9ff,
        size: 0.045,
        transparent: true,
        opacity: 0.5,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.scene.add(this.motes);
  }

  /** Екі қолдың қаңқасы: біреуі көгілдір, екіншісі сары */
  _buildHands() {
    this.handLines = [0x7fe3ff, 0xffd93d].map((color) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(BONES.length * 2 * 3), 3));
      const line = new THREE.LineSegments(
        geo,
        new THREE.LineBasicMaterial({
          color,
          transparent: true,
          opacity: 0.9,
          fog: false,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
        }),
      );
      line.frustumCulled = false;
      line.visible = false;
      this.scene.add(line);
      return line;
    });

    // буындардағы ақ нүктелер
    this.handDots = [0, 1].map(() => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(21 * 3), 3));
      const pts = new THREE.Points(
        geo,
        new THREE.PointsMaterial({
          color: 0xffffff,
          size: 0.1,
          transparent: true,
          opacity: 0.95,
          fog: false,
          depthWrite: false,
        }),
      );
      pts.frustumCulled = false;
      pts.visible = false;
      this.scene.add(pts);
      return pts;
    });
  }

  attachTracker(tracker) {
    this.tracker = tracker;
  }

  setColor(name) {
    if (!PALETTE[name]) return;
    this.color = name;
    for (const b of this.bodies) this._paint(b);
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

    this.view = { w, h };
    this.tanHalf = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2));
    const halfH = this.tanHalf * this.camera.position.z;
    this.half = { x: halfH * this.camera.aspect, y: halfH };
    this.bounds = { zMin: -3, zMax: 1.4 };
  }

  /** Кадрдың шеті берілген тереңдікте қайда: жақын дене үлкенірек көрінеді */
  _limitAt(z) {
    const d = Math.max(this.camera.position.z - z, 0.5);
    const y = this.tanHalf * d;
    return { x: y * this.camera.aspect, y };
  }

  /* ------------------------------------------------------------ */
  /*  Голограмма                                                    */
  /* ------------------------------------------------------------ */

  _paint(body) {
    const c = PALETTE[this.color];
    body.edges.material.color.setHex(c.edge);
    body.faces.material.color.setHex(c.face);
    body.inner.material.color.setHex(c.inner);
    for (const r of body.rings) r.material.color.setHex(c.edge);
  }

  /** @param {number} kind 1..5 — саусақ саны */
  spawn(kind, at) {
    const spec = SHAPES[Math.min(Math.max(kind, 1), 5)];
    if (!spec) return null;

    const geo = spec.make();
    geo.computeBoundingSphere();
    const R = geo.boundingSphere ? geo.boundingSphere.radius : 0.8;

    const root = new THREE.Group();

    // әрең көрінетін қырлар — көлем сезімін береді
    const faces = new THREE.Mesh(
      geo,
      new THREE.MeshBasicMaterial({
        transparent: true,
        opacity: 0.1,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
      }),
    );
    root.add(faces);

    // негізгі сым қаңқа
    const edgeGeo = new THREE.EdgesGeometry(geo, 18);
    const edges = new THREE.LineSegments(
      edgeGeo,
      new THREE.LineBasicMaterial({
        transparent: true,
        opacity: 0.95,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    root.add(edges);

    // төбелердегі ақ шаршы түйіндер
    const nodeGeo = new THREE.BufferGeometry();
    nodeGeo.setAttribute("position", new THREE.BufferAttribute(uniqueVertices(geo), 3));
    const nodes = new THREE.Points(
      nodeGeo,
      new THREE.PointsMaterial({ color: 0xffffff, size: 0.075, transparent: true, opacity: 0.95, depthWrite: false }),
    );
    root.add(nodes);

    // ішкі екінші фигура
    const innerGeo = new THREE.EdgesGeometry(new THREE.OctahedronGeometry(R * 0.52), 18);
    const inner = new THREE.LineSegments(
      innerGeo,
      new THREE.LineBasicMaterial({ transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false }),
    );
    root.add(inner);

    // орбиталық сақиналар
    const rings = [0, 1].map((i) => {
      const line = new THREE.Line(
        ringGeometry(R * 1.45),
        new THREE.LineBasicMaterial({ transparent: true, opacity: 0.38, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      line.rotation.x = i === 0 ? Math.PI / 2 : Math.PI / 2.6;
      line.rotation.z = i === 0 ? 0 : Math.PI / 3;
      root.add(line);
      return line;
    });

    root.position.copy(at || new THREE.Vector3());
    root.scale.setScalar(0.01);
    root.rotation.set(Math.random() * 3, Math.random() * 3, 0);

    const body = {
      spec,
      mesh: root,
      geo,
      faces,
      edges,
      nodes,
      inner,
      rings,
      no: ++this.counter,
      base: R,
      scale: 1,
      grow: 0.01,
      vel: new THREE.Vector3((Math.random() - 0.5) * 0.4, 0.12, 0),
      spin: new THREE.Vector3((Math.random() - 0.5) * 0.5, (Math.random() - 0.5) * 0.7, 0),
      phase: Math.random() * 6.28,
      dying: 0,
      label: null,
    };
    this._paint(body);
    this.group.add(root);
    this.bodies.push(body);

    while (this.bodies.length > MAX_BODIES) {
      const old = this.bodies.find((b) => !this._isGrabbed(b) && !b.dying);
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
      body.geo.dispose();
      body.faces.material.dispose();
      body.edges.geometry.dispose();
      body.edges.material.dispose();
      body.nodes.geometry.dispose();
      body.nodes.material.dispose();
      body.inner.geometry.dispose();
      body.inner.material.dispose();
      for (const r of body.rings) { r.geometry.dispose(); r.material.dispose(); }
      if (body.label) body.label.remove();
      this.bodies = this.bodies.filter((b) => b !== body);
      return;
    }
    body.dying = body.dying || 1;
  }

  /** Шапалақ: барлық голограмма ұшқынға шашырайды */
  shatter(target) {
    const list = target ? [target] : this.bodies.slice();
    for (const b of list) {
      if (b.dying) continue;
      this._burst(b);
      this._removeBody(b, true);
    }
  }

  _burst(body) {
    const src = body.nodes.geometry.getAttribute("position");
    const N = Math.max(src.count, 24) * 3;
    const pos = new Float32Array(N * 3);
    const vel = [];
    const s = body.scale * body.grow;
    for (let i = 0; i < N; i++) {
      const j = i % src.count;
      const p = new THREE.Vector3(src.getX(j), src.getY(j), src.getZ(j))
        .multiplyScalar(s)
        .applyEuler(body.mesh.rotation)
        .add(body.mesh.position);
      pos[i * 3] = p.x; pos[i * 3 + 1] = p.y; pos[i * 3 + 2] = p.z;
      vel.push(
        new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5)
          .normalize()
          .multiplyScalar(1.6 + Math.random() * 3.2),
      );
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const pts = new THREE.Points(
      geo,
      new THREE.PointsMaterial({
        color: PALETTE[this.color].edge,
        size: 0.09,
        transparent: true,
        opacity: 1,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    this.scene.add(pts);
    this.shards.push({ pts, vel, life: 1 });
  }

  radiusOf(body) {
    return body.base * body.scale * body.grow;
  }

  _nearest(point, reach = 1.0) {
    let best = null;
    let bestD = Infinity;
    for (const b of this.bodies) {
      if (b.dying) continue;
      const d = b.mesh.position.distanceTo(point) - this.radiusOf(b);
      if (d < reach && d < bestD) { best = b; bestD = d; }
    }
    return best;
  }

  /* ------------------------------------------------------------ */
  /*  Координаталар                                                 */
  /* ------------------------------------------------------------ */

  toWorld(nx, ny, size) {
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
      this.hold.set(key, {
        create: 0,
        createFingers: 0,
        del: 0,
        lastPalm: null,
        lastRoll: null,
        grabAt: 0,
        track: [],
      });
    }
    return this.hold.get(key);
  }

  _processHands(dt) {
    const hands = (this.tracker && this.tracker.active ? this.tracker.hands : []) || [];
    const seen = new Set();
    const hud = {
      hands: hands.length,
      create: 0,
      del: 0,
      label: "",
      bodies: this.bodies.filter((b) => !b.dying).length,
      scale: this.twoHand ? this.twoHand.scale : null,
      spread: null,
    };
    const pinching = [];

    hands.forEach((h, i) => {
      const key = h.hand + (hands.filter((o, j) => j < i && o.hand === h.hand).length || "");
      seen.add(key);
      const st = this._handState(key);
      const world = this.toWorld(h.pinchPoint.x, h.pinchPoint.y, h.size);

      if (h.pinch) {
        let body = this.grabs.get(key);
        if (!body) {
          body = this._nearest(world, 1.25);
          if (body) {
            this.grabs.set(key, body);
            st.track = [];
            st.lastRoll = h.roll;
            st.grabAt = performance.now();
          }
        }
        if (body && !body.dying) {
          const prev = body.mesh.position.clone();
          body.mesh.position.lerp(world, 0.45);
          const v = body.mesh.position.clone().sub(prev).divideScalar(Math.max(dt, 1 / 120));
          st.track.push(v);
          if (st.track.length > 5) st.track.shift();
          body.vel.set(0, 0, 0);

          if (st.lastRoll != null) {
            let d = h.roll - st.lastRoll;
            while (d > Math.PI) d -= 2 * Math.PI;
            while (d < -Math.PI) d += 2 * Math.PI;
            body.mesh.rotateZ(d);
            body.spin.z = (d / Math.max(dt, 1 / 120)) * 0.25;
          }
          st.lastRoll = h.roll;
          pinching.push({ key, hand: h, body, world });
        }
        st.create = 0;
        st.createFingers = 0;
        st.del = 0;
        // жақын маңда дене болмаса «ұстап тұр» деп алдамаймыз
        hud.label = hud.label || (body && !body.dying ? "ҰСТАП ТҰР" : "ШЫМШУ — ФИГУРАҒА ЖАҚЫНДА");
      } else {
        const body = this.grabs.get(key);
        if (body) {
          // Бір-екі кадрға ғана «үзілген» шымшу лақтыру емес: қысқа ұстаудан
          // кейін дене өз орнында қалады, әйтпесе ол кездейсоқ ұшып кетер еді.
          const held = performance.now() - (st.grabAt || 0);
          const v = new THREE.Vector3();
          for (const s of st.track) v.add(s);
          if (st.track.length) v.divideScalar(st.track.length);
          if (held > 160) body.vel.copy(v.clampLength(0, 18));
          this.grabs.delete(key);
          st.track = [];
          st.lastRoll = null;
          st.grabAt = 0;
        }

        // Жасау: жұдырық емес, шымшымаған қол — жазылған саусақ саны фигураны
        // таңдайды. Сан тұрақтап, қол бір орында ұсталса ғана есептейміз.
        if (!h.fist && h.fingers >= 1) {
          const palmW = this.toWorld(h.palm.x, h.palm.y, h.size);
          const moved = st.lastPalm ? palmW.distanceTo(st.lastPalm) : 0;
          if (st.createFingers !== h.fingers) {
            st.createFingers = h.fingers;
            st.create = Math.min(st.create, 0);
          }
          st.create = moved < 0.4 ? st.create + dt * 1000 : 0;
          st.lastPalm = palmW;
          hud.create = Math.min(st.create / HOLD_CREATE, 1);
          const spec = SHAPES[Math.min(h.fingers, 5)];
          if (spec) hud.label = `${h.fingers} САУСАҚ · ${spec.name.toUpperCase()}`;
          if (st.create >= HOLD_CREATE) {
            st.create = -900;
            this.spawn(h.fingers, palmW);
          }
        } else {
          st.create = Math.min(st.create + dt * 1000, 0);
          st.createFingers = 0;
          st.lastPalm = null;
        }

        if (h.fist) {
          const target = this._nearest(this.toWorld(h.palm.x, h.palm.y, h.size), 1.0);
          if (target) {
            st.del += dt * 1000;
            hud.del = Math.min(st.del / HOLD_DELETE, 1);
            hud.label = "ӨШІРУ…";
            if (st.del >= HOLD_DELETE) { st.del = 0; this._removeBody(target); }
          } else st.del = 0;
        } else st.del = 0;
      }
    });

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
        hud.label = "ҮЛКЕЙТУ / БҰРУ";
      }
      this.twoHand = { body, gap, ang, scale: body.scale };
      hud.scale = body.scale;
      body.mesh.position.lerp(a.world.clone().add(b.world).multiplyScalar(0.5), 0.5);
    } else {
      this.twoHand = null;
    }

    // ---- шапалақ: екі алақан жылдам түйіссе — голограммалар шашырайды ----
    if (hands.length === 2 && !hands[0].pinch && !hands[1].pinch) {
      const p0 = this.toWorld(hands[0].palm.x, hands[0].palm.y, hands[0].size);
      const p1 = this.toWorld(hands[1].palm.x, hands[1].palm.y, hands[1].size);
      const gap = p0.distanceTo(p1);
      hud.spread = gap;
      if (this._clapGap != null) {
        const closing = (this._clapGap - gap) / Math.max(dt, 1 / 120);
        const now = performance.now();
        if (gap < 1.9 && closing > 5.5 && now - this._clapAt > 1200 && this.bodies.length) {
          this._clapAt = now;
          this.shatter();
          hud.label = "ШАПАЛАҚ — ШАШЫРАУ";
        }
      }
      this._clapGap = gap;
    } else {
      this._clapGap = null;
    }

    this._drawHands(hands);
    this.onHud(hud);
  }

  _drawHands(hands) {
    for (let i = 0; i < 2; i++) {
      const h = hands[i];
      const line = this.handLines[i];
      const dots = this.handDots[i];
      line.visible = dots.visible = !!h;
      if (!h) continue;

      const la = line.geometry.getAttribute("position");
      let k = 0;
      for (const [a, b] of BONES) {
        const p = this.toWorld(h.points[a].x, h.points[a].y, h.size);
        const q = this.toWorld(h.points[b].x, h.points[b].y, h.size);
        la.array[k++] = p.x; la.array[k++] = p.y; la.array[k++] = p.z;
        la.array[k++] = q.x; la.array[k++] = q.y; la.array[k++] = q.z;
      }
      la.needsUpdate = true;

      const da = dots.geometry.getAttribute("position");
      for (let j = 0; j < 21; j++) {
        const p = this.toWorld(h.points[j].x, h.points[j].y, h.size);
        da.array[j * 3] = p.x; da.array[j * 3 + 1] = p.y; da.array[j * 3 + 2] = p.z;
      }
      da.needsUpdate = true;
    }
  }

  /* ------------------------------------------------------------ */
  /*  Голограмманың жапсырмалары (HTML қабаты)                      */
  /* ------------------------------------------------------------ */

  _updateLabels() {
    if (!this.labelLayer) return;
    // тек ұсталып тұрғандар мен ең соңғы екеуі белгіленеді — әйтпесе шұбалаң
    const live = this.bodies.filter((b) => !b.dying);
    const picked = new Set(live.filter((b) => this._isGrabbed(b)));
    for (const b of live.slice(-2)) picked.add(b);

    for (const b of this.bodies) {
      if (!picked.has(b)) {
        if (b.label) { b.label.remove(); b.label = null; }
        continue;
      }
      if (!b.label) {
        b.label = document.createElement("div");
        b.label.className = "hololabel";
        b.label.innerHTML = '<b></b><i></i>';
        this.labelLayer.appendChild(b.label);
      }
      this._proj.copy(b.mesh.position);
      this._proj.y += this.radiusOf(b) * 0.85;
      this._proj.project(this.camera);
      if (this._proj.z > 1) { b.label.style.display = "none"; continue; }
      b.label.style.display = "";
      b.label.style.left = ((this._proj.x * 0.5 + 0.5) * this.view.w).toFixed(1) + "px";
      b.label.style.top = ((-this._proj.y * 0.5 + 0.5) * this.view.h).toFixed(1) + "px";
      b.label.firstChild.textContent = "HOLO-" + String(b.no).padStart(2, "0");
      b.label.lastChild.textContent = "SCALE " + b.scale.toFixed(2) + "x";
    }
  }

  /* ------------------------------------------------------------ */
  /*  Тінтуірмен де жұмыс істейді                                   */
  /* ------------------------------------------------------------ */

  _pick(ev) {
    const r = this.canvas.getBoundingClientRect();
    this._ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    this._raycaster.setFromCamera(this._ndc, this.camera);
    // сым қаңқаны дәл басу қиын, сондықтан дене центріне жақындығы бойынша
    let best = null;
    let bestD = Infinity;
    for (const b of this.bodies) {
      if (b.dying) continue;
      const d = this._raycaster.ray.distanceToPoint(b.mesh.position);
      if (d < this.radiusOf(b) * 1.25 && d < bestD) { best = b; bestD = d; }
    }
    return best;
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

  _step(dt, now) {
    for (const b of this.bodies.slice()) {
      if (b.dying) {
        b.grow -= dt * 3.4;
        if (b.grow <= 0.02) { this._removeBody(b, true); continue; }
      } else if (b.grow < 1) {
        b.grow = Math.min(1, b.grow + dt * 3.2);
      }
      b.mesh.scale.setScalar(Math.max(b.scale * b.grow, 0.001));

      // сақиналар денемен бірге емес, өз бетінше айналады
      b.rings[0].rotation.y += dt * 0.6;
      b.rings[1].rotation.y -= dt * 0.42;
      b.inner.rotation.y += dt * 0.35;
      b.inner.rotation.x += dt * 0.2;

      if (this._isGrabbed(b)) continue;

      b.mesh.position.addScaledVector(b.vel, dt);
      b.vel.multiplyScalar(1 - Math.min(dt * 0.55, 0.4));
      b.vel.y += Math.sin(now / 1400 + b.phase) * dt * 0.16;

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
      if (p.z < this.bounds.zMin + r) { p.z = this.bounds.zMin + r; b.vel.z = Math.abs(b.vel.z) * 0.68; }
      if (p.z > this.bounds.zMax - r) { p.z = this.bounds.zMax - r; b.vel.z = -Math.abs(b.vel.z) * 0.68; }

      // шетке жабысып қалмасын
      const soft = 0.6;
      if (Math.abs(p.x) > bx * soft) b.vel.x -= Math.sign(p.x) * (Math.abs(p.x) - bx * soft) * dt * 1.4;
      if (Math.abs(p.y) > by * soft) b.vel.y -= Math.sign(p.y) * (Math.abs(p.y) - by * soft) * dt * 1.4;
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

    // шашыраған ұшқындар
    for (const s of this.shards.slice()) {
      s.life -= dt * 1.25;
      const pos = s.pts.geometry.getAttribute("position");
      for (let i = 0; i < s.vel.length; i++) {
        pos.array[i * 3] += s.vel[i].x * dt;
        pos.array[i * 3 + 1] += s.vel[i].y * dt;
        pos.array[i * 3 + 2] += s.vel[i].z * dt;
        s.vel[i].multiplyScalar(1 - Math.min(dt * 1.2, 0.5));
      }
      pos.needsUpdate = true;
      s.pts.material.opacity = Math.max(s.life, 0);
      if (s.life <= 0) {
        this.scene.remove(s.pts);
        s.pts.geometry.dispose();
        s.pts.material.dispose();
        this.shards = this.shards.filter((x) => x !== s);
      }
    }
  }

  _frame() {
    const now = performance.now();
    const dt = Math.min((now - this._last) / 1000, 1 / 20);
    this._last = now;

    this._processHands(dt);
    this._step(dt, now);
    this._updateLabels();

    this.motes.rotation.y += dt * 0.012;
    this.motes.position.y = Math.sin(now / 5200) * 0.35;

    this.renderer.render(this.scene, this.camera);
  }
}
