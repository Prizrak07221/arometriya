// Қолды тану: MediaPipe Hand Landmarker.
//
// Модель мен wasm репозиторийде сақталмайды — олар бірге 26 МБ-тан асады,
// сондықтан CDN-нен жүктеледі. Демек песочницаны бірінші қосқанда интернет
// қажет; бір рет жүктелген соң браузердің кэшінде қалады. Бейне ешқайда
// жіберілмейді: тану толығымен құрылғының ішінде жүреді.

const VERSION = "0.10.18";
const BUNDLE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSION}/vision_bundle.mjs`;
const WASM = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSION}/wasm`;
const MODEL =
  "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";

// 21 нүктенің қаңқасы — саусақтарды сызу үшін
export const BONES = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

const TIPS = [8, 12, 16, 20]; // сұқ, ортаңғы, аты жоқ, шынашақ
const PIPS = [6, 10, 14, 18];

// Ым-ишара шектері. Әр ымның қосылатын және өшетін шегі бөлек —
// бұл гистерезис: шек дәл маңында тұрған қол «қосылды-өшті» деп
// дірілдемейді. Бір рет шымшыған саусақ сәл ашылса да ұстап тұрады.
const PINCH_ON = 0.50;
const PINCH_OFF = 0.74;
// Жұдырықта да бас бармақ сұқ саусақтың ұшына жақын тұрады. Шымшу мен
// жұдырықты ажырататын белгі — сұқ саусақтың білектен қаншалық алыс
// созылғаны: шымшығанда ол алға шығады, жұдырықта алақанға бүгіледі.
const PINCH_REACH = 1.15;
const FINGER_ON = 1.12; // ұшы буыннан осынша есе алыс болса — саусақ жазылған
const FINGER_OFF = 1.02;
const THUMB_ON = 1.3;
const THUMB_OFF = 1.1;
const FIST_ON = 4; // бүгілген саусақ саны
const FIST_OFF = 3;
const HISTORY = 7; // саусақ саны осынша кадрдың көпшілігімен алынады

function dist(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

/** Соңғы кадрлардағы ең жиі кездескен саусақ саны */
function mode(list) {
  const count = new Map();
  let best = list[list.length - 1];
  let bestN = 0;
  for (const v of list) {
    const n = (count.get(v) || 0) + 1;
    count.set(v, n);
    if (n > bestN || (n === bestN && v === best)) { best = v; bestN = n; }
  }
  return best;
}

/**
 * Бір қолдың нүктелерінен ым-ишараны оқу.
 * Барлық координата [0..1] аралығында, x айна бойынша аударылған
 * (экранда қол қай жаққа қозғалса, фигура да сол жаққа жылжуы үшін).
 *
 * @param prev осы қолдың алдыңғы кадрдағы оқылымы — тегістеу мен
 *   гистерезис соған сүйенеді; бірінші кадрда null.
 */
export function readHand(lm, handedness, prev) {
  const raw = lm.map((p) => ({ x: 1 - p.x, y: p.y, z: p.z }));

  // Нүктелерді тегістеу. Қол жылдам қозғалса — тегістеу әлсірейді,
  // баяу тұрса — күшейеді: сол кезде дірілі көзге көбірек түседі.
  let points = raw;
  if (prev && prev.points && prev.points.length === raw.length) {
    let move = 0;
    for (let i = 0; i < raw.length; i++) move += dist(raw[i], prev.points[i]);
    move /= raw.length;
    const a = Math.min(0.3 + move * 24, 1);
    points = raw.map((p, i) => ({
      x: prev.points[i].x + (p.x - prev.points[i].x) * a,
      y: prev.points[i].y + (p.y - prev.points[i].y) * a,
      z: prev.points[i].z + (p.z - prev.points[i].z) * a,
    }));
  }
  const pt = (i) => points[i];

  const wrist = pt(0);
  const middleMcp = pt(9);
  // қолдың экрандағы өлшемі: жақындаған сайын үлкейеді, тереңдік осыдан
  const size = Math.max(dist(wrist, middleMcp), 0.02);

  const thumb = pt(4);
  const index = pt(8);
  const pinchGap = dist(thumb, index) / size;
  const indexReach = dist(index, wrist) / size;
  const pinch =
    indexReach > PINCH_REACH &&
    (prev && prev.pinch ? pinchGap < PINCH_OFF : pinchGap < PINCH_ON);
  const pinchPoint = {
    x: (thumb.x + index.x) / 2,
    y: (thumb.y + index.y) / 2,
    size,
  };

  // Саусақ жазылған ба: ұшы буынға қарағанда білектен алысырақ жатыр ма
  const wasOut = (prev && prev.out) || [];
  const out = [];
  let open4 = 0;
  let curled = 0;
  for (let i = 0; i < TIPS.length; i++) {
    const k = dist(pt(TIPS[i]), wrist) / Math.max(dist(pt(PIPS[i]), wrist), 1e-4);
    const o = k > (wasOut[i] ? FINGER_OFF : FINGER_ON);
    out.push(o);
    if (o) open4++; else curled++;
  }
  // бас бармақ бүйірге қарай ашылған
  const thumbK = dist(thumb, pt(17)) / size;
  const thumbOut = thumbK > (prev && prev.thumbOut ? THUMB_OFF : THUMB_ON);
  const rawFingers = open4 + (thumbOut ? 1 : 0);

  // Санды бірден емес, соңғы кадрлардың көпшілігімен аламыз: бір кадрлық
  // қателік фигураның түрін ауыстырып жібермейді.
  const history = ((prev && prev.history) || []).concat(rawFingers).slice(-HISTORY);
  const fingers = mode(history);

  // Жұдырық: төрт саусақ та бүгілген әрі бас бармақ алақанға жабысқан
  const fist = curled >= (prev && prev.fist ? FIST_OFF : FIST_ON) && !thumbOut;

  const palm = { x: 0, y: 0 };
  for (const i of [0, 5, 9, 13, 17]) {
    const p = pt(i);
    palm.x += p.x / 5;
    palm.y += p.y / 5;
  }

  // алақанның бұрылысы: сұқ пен шынашақ буындарының арасындағы бұрыш
  const a = pt(5);
  const b = pt(17);
  const roll = Math.atan2(b.y - a.y, b.x - a.x);

  return {
    hand: handedness,
    points,
    size,
    pinch,
    pinchGap,
    pinchPoint,
    fingers,
    rawFingers,
    history,
    out,
    thumbOut,
    open: fingers >= 4 && !pinch,
    fist,
    palm,
    roll,
  };
}

export class HandTracker {
  /**
   * @param {HTMLVideoElement} video камера кескіні салынатын элемент
   * @param {{onStatus?: (text: string, kind?: string) => void}} opts
   */
  constructor(video, { onStatus } = {}) {
    this.video = video;
    this.onStatus = onStatus || (() => {});
    this.landmarker = null;
    this.stream = null;
    this.running = false;
    this.hands = [];
    this._loop = this._loop.bind(this);
    this._lastAt = -1;
    this._prev = new Map();
    this._next = new Map();
  }

  get active() {
    return this.running;
  }

  /** Камераны сұрап, модельді жүктеп, тану циклін бастау */
  async start() {
    if (this.running) return;

    this.onStatus("Камераға рұқсат сұралуда…");
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "user", width: { ideal: 960 }, height: { ideal: 720 } },
        audio: false,
      });
    } catch (err) {
      this.onStatus("Камера қосылмады: " + (err && err.name === "NotAllowedError"
        ? "рұқсат берілмеді"
        : (err && err.message) || "белгісіз қате"), "bad");
      throw err;
    }

    this.video.srcObject = this.stream;
    this.video.playsInline = true;
    this.video.muted = true;
    await this.video.play().catch(() => {});

    if (!this.landmarker) {
      this.onStatus("Қолды тану моделі жүктелуде (бір рет, ~17 МБ)…");
      try {
        const vision = await import(/* @vite-ignore */ BUNDLE);
        const fileset = await vision.FilesetResolver.forVisionTasks(WASM);
        const opts = (delegate) => ({
          baseOptions: { modelAssetPath: MODEL, delegate },
          runningMode: "VIDEO",
          numHands: 2,
          minHandDetectionConfidence: 0.5,
          minHandPresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
        try {
          this.landmarker = await vision.HandLandmarker.createFromOptions(fileset, opts("GPU"));
        } catch {
          // кейбір телефондарда GPU-делегат көтерілмейді — процессорға көшеміз
          this.landmarker = await vision.HandLandmarker.createFromOptions(fileset, opts("CPU"));
        }
      } catch (err) {
        this.stopCamera();
        this.onStatus(
          "Модель жүктелмеді — интернетті тексер. Фигураларды тінтуірмен де жылжытуға болады.",
          "bad",
        );
        throw err;
      }
    }

    this.running = true;
    this.onStatus("");
    this._schedule();
  }

  _schedule() {
    if (!this.running) return;
    if (this.video.requestVideoFrameCallback) {
      this.video.requestVideoFrameCallback(this._loop);
    } else {
      requestAnimationFrame(this._loop);
    }
  }

  _loop() {
    if (!this.running) return;
    const v = this.video;
    if (v.readyState >= 2 && v.currentTime !== this._lastAt) {
      this._lastAt = v.currentTime;
      try {
        const res = this.landmarker.detectForVideo(v, performance.now());
        const names = res.handedness || res.handednesses || [];
        const seen = new Map();
        this.hands = (res.landmarks || []).map((lm, i) => {
          const h = names[i] && names[i][0] ? names[i][0].categoryName : "Right";
          // камера айна болғандықтан MediaPipe-тің «оң/сол» жағы керісінше
          const hand = h === "Right" ? "Left" : "Right";
          const n = seen.get(hand) || 0;
          seen.set(hand, n + 1);
          const key = hand + (n || "");
          // алдыңғы кадрдағы сол қол: тегістеу мен гистерезис содан жалғасады
          const out = readHand(lm, hand, this._prev.get(key));
          this._next.set(key, out);
          return out;
        });
        const swap = this._prev;
        swap.clear();
        this._prev = this._next;
        this._next = swap;
      } catch {
        this.hands = [];
        this._prev.clear();
      }
    }
    this._schedule();
  }

  stopCamera() {
    if (this.stream) {
      for (const t of this.stream.getTracks()) t.stop();
      this.stream = null;
    }
    this.video.srcObject = null;
  }

  stop() {
    this.running = false;
    this.hands = [];
    this._prev.clear();
    this._next.clear();
    this.stopCamera();
  }
}
