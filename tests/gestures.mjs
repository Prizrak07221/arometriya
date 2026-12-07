// Ым-ишара шектерін тексеру.
//
// Камерасыз тексереміз: қолдың 21 нүктесін синтетикалық түрде құрап,
// readHand арқылы өткіземіз. Шектерді өзгерткен соң іске қосу керек:
//
//   node tests/gestures.mjs
//
// hands.js-тің жоғарғы деңгейінде MediaPipe импорты жоқ (ол start() ішінде
// динамикалық жүктеледі), сондықтан файл Node-та да ашылады.
import { readHand } from "../js/hands.js";

const WRIST = { x: 0.5, y: 0.8 };
const MCPX = [0.44, 0.50, 0.535, 0.56]; // сұқ, ортаңғы, аты жоқ, шынашақ

/** ext: [bool x4] саусақтар жазылған ба; thumb: {x,y} бас бармақ ұшы */
function makeHand(ext, thumb) {
  const p = new Array(21);
  p[0] = { ...WRIST, z: 0 };
  // бас бармақ: 1,2,3 — жолда, 4 — ұшы
  for (let i = 1; i <= 4; i++) {
    const t = i / 4;
    p[i] = { x: 0.5 + (thumb.x - 0.5) * t, y: 0.8 + (thumb.y - 0.8) * t, z: 0 };
  }
  for (let f = 0; f < 4; f++) {
    const mx = MCPX[f];
    const base = 5 + f * 4;
    p[base] = { x: mx, y: 0.6, z: 0 };
    p[base + 1] = { x: mx, y: ext[f] ? 0.52 : 0.54, z: 0 };
    p[base + 2] = { x: mx, y: ext[f] ? 0.47 : 0.59, z: 0 };
    p[base + 3] = { x: mx, y: ext[f] ? 0.42 : 0.62, z: 0 };
  }
  // readHand x-ті айнаға аударады, сондықтан кері беріп қоямыз
  return p.map((q) => ({ x: 1 - q.x, y: q.y, z: q.z }));
}

const THUMB_OUT = { x: 0.30, y: 0.66 };
const THUMB_IN = { x: 0.46, y: 0.64 };
const THUMB_PINCH = { x: 0.44, y: 0.43 };
const THUMB_EDGE = { x: 0.44, y: 0.54 }; // шек маңы: gap ≈ 0.6

const ALL = [true, true, true, true];
const NONE = [false, false, false, false];

/** бірнеше кадр бойы бір ымды беру */
function run(frames, prev = null) {
  let r = prev;
  for (const [ext, thumb] of frames) r = readHand(makeHand(ext, thumb), "Right", r);
  return r;
}
const rep = (n, ext, thumb) => Array.from({ length: n }, () => [ext, thumb]);

let bad = 0;
const ok = (name, cond, got) => {
  if (!cond) bad++;
  console.log(`${cond ? "ok  " : "FAIL"}  ${name}${cond ? "" : "  → " + got}`);
};

// 1. Ашық алақан — бес саусақ
let h = run(rep(8, ALL, THUMB_OUT));
ok("ашық алақан = 5 саусақ", h.fingers === 5, h.fingers);
ok("ашық алақан: шымшу жоқ", h.pinch === false, h.pinch);
ok("ашық алақан: жұдырық емес", h.fist === false, h.fist);

// 2. Жұдырық
h = run(rep(8, NONE, THUMB_IN));
ok("жұдырық танылды", h.fist === true, h.fist);
ok("жұдырық = 0 саусақ", h.fingers === 0, h.fingers);

// 3. Саусақ саны 1..4
for (let n = 1; n <= 4; n++) {
  const ext = ALL.map((_, i) => i < n);
  h = run(rep(8, ext, THUMB_IN));
  ok(`${n} саусақ танылды`, h.fingers === n, h.fingers);
  ok(`${n} саусақ: жұдырық емес`, h.fist === false, h.fist);
}

// 4. Шымшу
h = run(rep(8, ALL, THUMB_PINCH));
ok("шымшу танылды", h.pinch === true, h.pinchGap.toFixed(2));
ok("шымшу кезінде жұдырық жоқ", h.fist === false, h.fist);

// 5. Гистерезис: шек маңындағы саңылау ұстап тұрғанды жібермейді
const pinched = run(rep(8, ALL, THUMB_PINCH));
const stillPinched = run(rep(6, ALL, THUMB_EDGE), pinched);
ok("шек маңында шымшу үзілмейді", stillPinched.pinch === true, stillPinched.pinchGap.toFixed(2));
const openFirst = run(rep(8, ALL, THUMB_OUT));
const notPinched = run(rep(6, ALL, THUMB_EDGE), openFirst);
ok("шек маңында шымшу өздігінен қосылмайды", notPinched.pinch === false, notPinched.pinchGap.toFixed(2));

// 6. Бір кадрлық қателік саусақ санын ауыстырмайды
let s = run(rep(6, [true, true, false, false], THUMB_IN));
s = readHand(makeHand([true, false, false, false], THUMB_IN), "Right", s); // жалған кадр
ok("бір кадрлық қателік санды өзгертпейді", s.fingers === 2, s.fingers);

// 7. Тегістеу: қозғалмайтын қолдың нүктелері тұрақты
const a = run(rep(10, ALL, THUMB_OUT));
const b = readHand(makeHand(ALL, THUMB_OUT), "Right", a);
const drift = Math.max(...b.points.map((p, i) => Math.hypot(p.x - a.points[i].x, p.y - a.points[i].y)));
ok("тегістеу дірілді қоспайды", drift < 1e-6, drift);

console.log(bad ? `\n${bad} тексеріс құлады` : "\nбәрі өтті");
process.exit(bad ? 1 : 0);
