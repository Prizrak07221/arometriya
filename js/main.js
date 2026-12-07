// Қосымшаның кіреберісі: экрандар, басқару панелі, тест және нәтиже
import { Viewer } from "./viewer.js";
import { TOPICS, CATEGORIES, byId, defaultParams } from "./topics.js";
import { ARMode } from "./ar.js";
import { Quiz } from "./quiz.js";
import * as progress from "./progress.js";
import { Scanner } from "./scan.js";
import { HandTracker } from "./hands.js";
import { Playground } from "./playground.js";

const $ = (sel) => document.querySelector(sel);

const views = {
  home: $("#view-home"),
  topics: $("#view-topics"),
  topic: $("#view-topic"),
  quiz: $("#view-quiz"),
  scan: $("#view-scan"),
  progress: $("#view-progress"),
  about: $("#view-about"),
};

const el = {
  title: $("#title"),
  subtitle: $("#subtitle"),
  back: $("#backBtn"),
  grid: $("#topicGrid"),
  chips: $("#filterChips"),
  canvas: $("#canvas"),
  stage: document.querySelector(".stage"),
  video: $("#camFeed"),
  readout: $("#readout"),
  controls: $("#controls"),
  theory: $("#theory"),
  arBtn: $("#arBtn"),
  resetView: $("#resetViewBtn"),
  quizBtn: $("#quizBtn"),
  arStatus: $("#arStatus"),
  scanFeed: $("#scanFeed"),
  scanCanvas: $("#scanCanvas"),
  scanHint: $("#scanHint"),
  scanStart: $("#scanStart"),
  scanShot: $("#scanShot"),
  scanFile: $("#scanFile"),
  scanResult: $("#scanResult"),
  progressSummary: $("#progressSummary"),
  progressList: $("#progressList"),
  resetProgress: $("#resetProgress"),
  buildInfo: $("#buildInfo"),
  goTopics: $("#goTopics"),
  hero: $("#hero"),
  handFeed: $("#handFeed"),
  handCanvas: $("#handCanvas"),
  heroIntro: $("#heroIntro"),
  heroStatus: $("#heroStatus"),
  heroSkip: $("#heroSkip"),
  handStart: $("#handStart"),
  holdBar: $("#holdBar"),
  holoLabels: $("#holoLabels"),
  telemetry: $("#telemetry"),
  trackState: $("#trackState"),
  handCount: $("#handCount"),
  holoCount: $("#holoCount"),
  scaleVal: $("#scaleVal"),
  dock: $("#heroDock"),
  dockHint: $("#dockHint"),
  btnShatter: $("#btnShatter"),
  colorPick: $("#colorPick"),
  btnCam: $("#btnCam"),
  btnReset: $("#btnReset"),
  btnFull: $("#btnFull"),
};

const HINT = "АЛАҚАН — ЖАСА · ШЫМШУ — ҰСТА · ЖҰДЫРЫҚ — ӨШІР · ШАПАЛАҚ — ШАШЫРАТ";

let viewer = null;
let ar = null;
let currentTopic = null;
let params = {};
let filter = "Барлығы";

/* ---------------------------------------------------------- */
/*  Экрандарды ауыстыру                                        */
/* ---------------------------------------------------------- */
function show(name, opts = {}) {
  for (const [key, node] of Object.entries(views)) node.hidden = key !== name;

  const isTopic = name === "topic" || name === "quiz";
  el.back.hidden = !isTopic;
  el.goTopics.hidden = name !== "home";

  for (const btn of document.querySelectorAll(".tabbar button")) {
    btn.classList.toggle("active", btn.dataset.view === name);
  }

  if (name === "home") {
    el.title.textContent = "ARометрия";
    el.subtitle.textContent = "Қолыңмен жаса";
    enterHome();
  } else {
    leaveHome();
  }

  if (name === "topics") {
    el.title.textContent = "ARометрия";
    el.subtitle.textContent = "Геометрияны үш өлшемде үйрен";
    renderGrid();
  } else if (name === "progress") {
    el.title.textContent = "Менің нәтижем";
    el.subtitle.textContent = "Тест нәтижелерің осы құрылғыда сақталады";
    renderProgress();
  } else if (name === "scan") {
    el.title.textContent = "Сызбаны тану";
    el.subtitle.textContent = "Дәптердегі фигураңды камераға көрсет";
  } else if (name === "about") {
    el.title.textContent = "Жоба туралы";
    el.subtitle.textContent = "«Зерде» ғылыми жобасы";
  } else if (isTopic && opts.topic) {
    el.title.textContent = `${opts.topic.no}. ${opts.topic.title}`;
    el.subtitle.textContent = opts.topic.category;
  }

  window.scrollTo({ top: 0, behavior: "instant" in window ? "instant" : "auto" });
}

/* ---------------------------------------------------------- */
/*  Басты бет: ым-ишара песочницасы                            */
/* ---------------------------------------------------------- */
let playground = null;
let tracker = null;

function setHeroStatus(text, kind = "info") {
  el.heroStatus.textContent = text || "";
  el.heroStatus.className = "herostatus " + kind;
  el.heroStatus.hidden = !text;
}

function paintHud(s) {
  const p = Math.max(s.create || 0, s.del || 0);
  el.holdBar.hidden = p <= 0.02;
  el.holdBar.firstElementChild.style.width = Math.round(p * 100) + "%";

  const live = !!(tracker && tracker.active);
  el.trackState.textContent = live
    ? (s.hands ? "TRACKING ACTIVE" : "TRACKING IDLE")
    : "TRACKING OFF";
  el.handCount.textContent = String(s.hands || 0);
  el.holoCount.textContent = String(s.bodies || 0);
  el.scaleVal.textContent = (s.scale != null ? s.scale : 1).toFixed(2) + "x";
  el.dockHint.textContent = s.label || HINT;
}

function ensurePlayground() {
  if (!playground) {
    playground = new Playground(el.handCanvas, { onHud: paintHud, labelLayer: el.holoLabels });
  }
  return playground;
}

function enterHome() {
  ensurePlayground().start();
}

function leaveHome() {
  if (playground) playground.stop();
  if (tracker) tracker.stop();
  if (playground) playground.attachTracker(null);
  el.hero.classList.remove("live");
  el.dock.hidden = true;
  el.telemetry.hidden = true;
  el.heroIntro.hidden = false;
  el.holdBar.hidden = true;
  setHeroStatus("");
}

function openSandbox() {
  el.heroIntro.hidden = true;
  el.dock.hidden = false;
  el.telemetry.hidden = false;
  syncHeroButton();
}

/** Төменгі панельдегі камера түймесі қосулы күйді көрсетеді */
function syncHeroButton() {
  el.btnCam.classList.toggle("on", !!(tracker && tracker.active));
}

async function startCamera(btn) {
  ensurePlayground().start();
  if (!tracker) tracker = new HandTracker(el.handFeed, { onStatus: setHeroStatus });
  if (btn) btn.disabled = true;
  try {
    await tracker.start();
    playground.attachTracker(tracker);
    el.hero.classList.add("live");
    openSandbox();
    if (!playground.bodies.length) playground.seed(2);
  } catch {
    // қате мәтіні setHeroStatus арқылы көрсетілді
  }
  if (btn) btn.disabled = false;
  syncHeroButton();
}

function stopCamera() {
  if (tracker) tracker.stop();
  if (playground) playground.attachTracker(null);
  el.hero.classList.remove("live");
  el.holdBar.hidden = true;
  setHeroStatus("");
  syncHeroButton();
}

el.handStart.addEventListener("click", () => startCamera(el.handStart));

el.heroSkip.addEventListener("click", () => {
  ensurePlayground().start();
  openSandbox();
  if (!playground.bodies.length) playground.seed(3);
  setHeroStatus("Камерасыз режим: фигураларды тінтуірмен немесе саусақпен сүйре");
  setTimeout(() => setHeroStatus(""), 4500);
});

el.btnCam.addEventListener("click", () => {
  if (tracker && tracker.active) stopCamera();
  else startCamera(el.btnCam);
});

el.btnShatter.addEventListener("click", () => {
  if (playground) playground.shatter();
});

el.btnReset.addEventListener("click", () => {
  if (!playground) return;
  playground.shatter();
  setTimeout(() => playground && playground.seed(3), 220);
});

el.btnFull.addEventListener("click", () => {
  if (document.fullscreenElement) document.exitFullscreen();
  else el.hero.requestFullscreen?.().catch(() => {});
});

el.colorPick.addEventListener("click", (ev) => {
  const btn = ev.target.closest("button[data-color]");
  if (!btn) return;
  for (const b of el.colorPick.querySelectorAll("button")) b.classList.toggle("on", b === btn);
  ensurePlayground().setColor(btn.dataset.color);
});

el.goTopics.addEventListener("click", () => show("topics"));

for (const b of document.querySelectorAll(".homecard")) {
  b.addEventListener("click", () => show(b.dataset.go));
}

/* ---------------------------------------------------------- */
/*  Тақырыптар тізімі                                          */
/* ---------------------------------------------------------- */
function renderChips() {
  el.chips.innerHTML = "";
  for (const c of CATEGORIES) {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = c;
    b.classList.toggle("active", c === filter);
    b.addEventListener("click", () => {
      filter = c;
      renderChips();
      renderGrid();
    });
    el.chips.appendChild(b);
  }
}

function renderGrid() {
  const all = progress.getAll();
  el.grid.innerHTML = "";
  const list = TOPICS.filter((t) => filter === "Барлығы" || t.category === filter);

  for (const topic of list) {
    const res = all[topic.id];
    const done = res && res.correct === res.total;

    const card = document.createElement("button");
    card.type = "button";
    card.className = "card";
    card.innerHTML = `
      <span class="no${done ? " done" : ""}">${done ? "✓" : topic.no}</span>
      <span>
        <h3></h3>
        <p></p>
      </span>`;
    card.querySelector("h3").textContent = topic.title;
    card.querySelector("p").textContent = res
      ? `Тест: ${res.correct} / ${res.total} · ${topic.summary}`
      : topic.summary;
    card.addEventListener("click", () => openTopic(topic.id));
    el.grid.appendChild(card);
  }
}

/* ---------------------------------------------------------- */
/*  Тақырыпты ашу                                              */
/* ---------------------------------------------------------- */
function openTopic(id) {
  const topic = byId(id);
  if (!topic) return;
  currentTopic = topic;
  params = defaultParams(topic);

  show("topic", { topic });

  if (!viewer) {
    viewer = new Viewer(el.canvas);
    ar = new ARMode(viewer, {
      stage: el.stage,
      video: el.video,
      button: el.arBtn,
      onStatus: setArStatus,
    });
    // қолдауды алдын ала тексереміз: басқан сәтте await жасауға болмайды
    ar.init().then((xr) => {
      el.arBtn.textContent = xr ? "AR режимі" : "Камера режимі";
      el.arBtn.title = xr
        ? "Фигураны бөлменің ішінен көру"
        : "Бұл браузерде WebXR жоқ — камера тек фон ретінде қолданылады";
    });
    el.arBtn.addEventListener("click", () => ar.toggle());
    el.resetView.addEventListener("click", () => refit({ keepDirection: false }));
  }
  setArStatus("");

  const instance = viewer.setContent(topic, { setReadout });
  instance.update(params);
  refit({ animate: false, keepDirection: false });

  renderControls(topic, instance);
  renderTheory(topic);
}

function setReadout(text) {
  el.readout.textContent = text;
}

/** Мәліметтер тақтасы мен түймелердің астында қалмайтындай етіп кадрды баптау */
function measureInsets() {
  if (!viewer) return;
  const stageBox = el.stage.getBoundingClientRect();
  const r = el.readout.getBoundingClientRect();
  const btns = el.stage.querySelector(".stagebtns").getBoundingClientRect();
  const top = el.readout.textContent ? r.bottom - stageBox.top + 6 : 0;
  const bottom = stageBox.bottom - btns.top + 6;
  viewer.setInsets(top, bottom);
}

function refit(opts) {
  if (!viewer || (ar && ar.active)) return;
  measureInsets();
  viewer.fitView(opts);
}

function setArStatus(text, kind = "info") {
  el.arStatus.textContent = text || "";
  el.arStatus.className = "arstatus " + kind;
  el.arStatus.hidden = !text;
}

function renderTheory(topic) {
  el.theory.innerHTML = "<h3>Қысқаша теория</h3>";
  for (const para of topic.theory || []) {
    const p = document.createElement("p");
    p.textContent = para;
    el.theory.appendChild(p);
  }
}

function renderControls(topic, instance) {
  el.controls.innerHTML = "";

  for (const c of topic.controls || []) {
    const wrap = document.createElement("div");
    wrap.className = "ctl";

    if (c.type === "slider") {
      const lab = document.createElement("label");
      const value = document.createElement("b");
      lab.append(c.label, value);

      const input = document.createElement("input");
      input.type = "range";
      input.min = c.min;
      input.max = c.max;
      input.step = c.step;
      input.value = params[c.id];

      const paint = () => {
        const raw = Number(input.value);
        value.textContent =
          (c.step < 1 ? raw.toFixed(1).replace(".", ",") : String(raw)) + (c.unit || "");
      };
      paint();

      input.addEventListener("input", () => {
        params[c.id] = Number(input.value);
        paint();
        instance.update(params);
      });
      // жүгірткіні жібергенде фигура кадрға қайта сыйдырылады
      input.addEventListener("change", () => refit({ keepDirection: true }));

      wrap.append(lab, input);
    } else if (c.type === "toggle") {
      const lab = document.createElement("label");
      lab.className = "toggle";
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = !!params[c.id];
      input.addEventListener("change", () => {
        params[c.id] = input.checked;
        instance.update(params);
        refit({ keepDirection: true });
      });
      lab.append(input, document.createTextNode(c.label));
      wrap.append(lab);
    } else if (c.type === "select") {
      const lab = document.createElement("label");
      lab.textContent = c.label;
      const select = document.createElement("select");
      for (const o of c.options) {
        const opt = document.createElement("option");
        opt.value = o.value;
        opt.textContent = o.text;
        select.appendChild(opt);
      }
      select.value = params[c.id];
      select.addEventListener("change", () => {
        params[c.id] = select.value;
        instance.update(params);
        refit({ keepDirection: true });
      });
      wrap.append(lab, select);
    }

    el.controls.appendChild(wrap);
  }
}

/* ---------------------------------------------------------- */
/*  Тест                                                       */
/* ---------------------------------------------------------- */
const quiz = new Quiz(
  {
    counter: $("#quizCounter"),
    score: $("#quizScore"),
    question: $("#quizQuestion"),
    options: $("#quizOptions"),
    explain: $("#quizExplain"),
    next: $("#quizNext"),
  },
  {
    onFinish: (topic, correct, total) => {
      show("progress");
      const note = document.createElement("p");
      note.className = "muted";
      note.textContent =
        correct === total
          ? `«${topic.title}» тақырыбы бойынша барлық сұраққа дұрыс жауап бердің.`
          : `«${topic.title}»: ${total} сұрақтың ${correct}-еуі дұрыс. Тақырыпқа оралып, қайта көруге болады.`;
      el.progressSummary.appendChild(note);
    },
  },
);

el.quizBtn.addEventListener("click", () => {
  if (!currentTopic) return;
  if (ar && ar.active) ar.stop();
  quiz.start(currentTopic);
  show("quiz", { topic: currentTopic });
});

/* ---------------------------------------------------------- */
/*  Нәтиже                                                     */
/* ---------------------------------------------------------- */
function renderProgress() {
  const all = progress.getAll();
  const s = progress.summary(TOPICS);

  el.progressSummary.innerHTML =
    `<b>${s.done}</b> / ${s.topics} тақырып өтілді` +
    (s.total ? `<br />Жалпы нәтиже: ${s.correct} / ${s.total} дұрыс жауап` : "");

  el.progressList.innerHTML = "";
  for (const t of TOPICS) {
    const r = all[t.id];
    const row = document.createElement("div");
    row.className = "prow" + (r && r.correct === r.total ? " done" : "");
    const left = document.createElement("span");
    left.textContent = `${t.no}. ${t.title}`;
    const right = document.createElement("span");
    right.textContent = r ? `${r.correct} / ${r.total}` : "—";
    row.append(left, right);
    row.addEventListener("click", () => openTopic(t.id));
    el.progressList.appendChild(row);
  }
}

el.resetProgress.addEventListener("click", () => {
  if (!confirm("Барлық нәтижені өшіруге сенімдісің бе?")) return;
  progress.reset();
  renderProgress();
});

/* ---------------------------------------------------------- */
/*  Навигация                                                  */
/* ---------------------------------------------------------- */
for (const btn of document.querySelectorAll(".tabbar button")) {
  btn.addEventListener("click", () => {
    if (ar && ar.active) ar.stop();
    if (btn.dataset.view !== "scan") scanner.stopCamera();
    show(btn.dataset.view);
  });
}

el.back.addEventListener("click", () => {
  if (!views.quiz.hidden) {
    show("topic", { topic: currentTopic });
    return;
  }
  if (ar && ar.active) ar.stop();
  show("topics");
});

const scanner = new Scanner(
  {
    feed: el.scanFeed,
    canvas: el.scanCanvas,
    hint: el.scanHint,
    startBtn: el.scanStart,
    shotBtn: el.scanShot,
    fileInput: el.scanFile,
    result: el.scanResult,
  },
  { openTopic: (id) => openTopic(id) },
);

/* ---------------------------------------------------------- */
/*  Бастау                                                     */
/* ---------------------------------------------------------- */
renderChips();
show("home");

el.buildInfo.textContent = "Нұсқасы 1.3.0 · " + new Date().getFullYear();

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}
