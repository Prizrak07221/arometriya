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

function dist(a, b) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

/**
 * Бір қолдың нүктелерінен ым-ишараны оқу.
 * Барлық координата [0..1] аралығында, x айна бойынша аударылған
 * (экранда қол қай жаққа қозғалса, фигура да сол жаққа жылжуы үшін).
 */
function readHand(lm, handedness) {
  const pt = (i) => ({ x: 1 - lm[i].x, y: lm[i].y, z: lm[i].z });

  const wrist = pt(0);
  const middleMcp = pt(9);
  // қолдың экрандағы өлшемі: жақындаған сайын үлкейеді, тереңдік осыдан
  const size = Math.max(dist(wrist, middleMcp), 0.02);

  const thumb = pt(4);
  const index = pt(8);
  const pinchGap = dist(thumb, index) / size;
  // 0.55-тен кіші — саусақтар түйіскен
  const pinch = pinchGap < 0.55;
  const pinchPoint = {
    x: (thumb.x + index.x) / 2,
    y: (thumb.y + index.y) / 2,
    size,
  };

  // Саусақ жазылған ба: ұшы буынға қарағанда білектен алысырақ жатыр ма
  let fingers = 0;
  for (let i = 0; i < TIPS.length; i++) {
    if (dist(pt(TIPS[i]), wrist) > dist(pt(PIPS[i]), wrist) * 1.08) fingers++;
  }
  // бас бармақ бүйірге қарай ашылған
  const thumbOut = dist(thumb, pt(17)) / size > 1.25;
  if (thumbOut) fingers++;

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
    points: lm.map((_, i) => pt(i)),
    size,
    pinch,
    pinchGap,
    pinchPoint,
    fingers,
    open: fingers >= 4 && !pinch,
    fist: fingers === 0,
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
        this.hands = (res.landmarks || []).map((lm, i) => {
          const h = names[i] && names[i][0] ? names[i][0].categoryName : "Right";
          // камера айна болғандықтан MediaPipe-тің «оң/сол» жағы керісінше
          return readHand(lm, h === "Right" ? "Left" : "Right");
        });
      } catch {
        this.hands = [];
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
    this.stopCamera();
  }
}
