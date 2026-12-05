// Локальный сервер копилота: принимает звук из плагина, гонит в Deepgram, маршрутизирует вопросы,
// шлёт ответы в боковую панель. Только 127.0.0.1. Ключи — в ../.env.
//   node index.js            — обычный режим
//   node index.js --replay   — прогон записи из профиля (replay) вместо звука — проверка без Deepgram
import { createServer } from "node:http";
import { readFileSync, readdirSync, existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { renderHtml, zipMeeting } from "./export.js";
import { basename, dirname, extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer } from "ws";
import { openDeepgram } from "./deepgram.js";
import { createPipeline } from "./pipeline.js";
import { cleanName, extractPeople, loadCards, makeTitle } from "./router.js";
import { replayLines } from "./replay.js";
import { Transcript } from "./transcript.js";
import { MAX_FILE_BYTES, MeetingContext, meetingEdge } from "./meeting.js";
import { SELF_NAMES, SpeakerNames } from "./speakers.js";
import { CHANNEL_THEM, DEFAULT_QUALITY, QUALITY } from "./deepgram.js";
import { OWN_PROFILE, PROFILE_DIR, profile, setActiveProject } from "./profile.js";
import { Projects, tilde } from "./projects.js";
import { execFile } from "node:child_process";
import { extensionIdFor, makeGuard } from "./guard.js";
import { endAction, fileMeeting, shouldFile } from "./after.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PORT = Number(process.env.PORT || 8787);
const env = loadEnv(join(ROOT, ".env"));
// Своё расширение: ID распакованного плагина — из пути к папке extension/; загрузил из другой папки — extension_id в профиле.
const EXTENSION_ID = profile.extensionId || extensionIdFor(realpathSync(join(ROOT, "extension")));
const guard = makeGuard({ port: PORT, extensionIds: [EXTENSION_ID] });
// Ошибка контекста для панели: код и параметры переведёт панель (i18n.js); без кода — текст ошибки как есть.
const ctxError = (e) => ({ kind: "error", code: e.code ?? "err.ctx", params: e.code ? e.params : [e.message], text: `контекст: ${e.message}` });
const cards = loadCards(profile.cards);
// Папки проектов: список — в projects.json рядом со своим профилем (на образце — в out/, чтобы не трогать репозиторий).
const projects = new Projects(join(OWN_PROFILE ? PROFILE_DIR : join(ROOT, "out"), "projects.json"));
console.log(`[status] профиль: ${PROFILE_DIR} · ${profile.name}, папка по умолчанию: ${profile.agentDir ?? "нет"} · папок в списке: ${projects.list.length} · карточек в банке: ${Object.keys(cards).length}`);
if (profile.agentDir && !existsSync(profile.agentDir)) console.log(`[status] нет папки ${profile.agentDir} (agent.dir в профиле) — встречи начнутся без проекта`);
const transcript = new Transcript(join(ROOT, "transcripts"));
// Куда пойдут итоги текущей встречи — запоминаем на каждой реплике: к концу встречи контекст могли уже
// очистить или налить под следующую.
let lastTarget = null;
// Последняя граница встречи (реплика или «Завершить», meetingEdge): что тронули в контексте после неё — уже
// для следующей встречи (MeetingContext.carriesOver).
let lastEdgeAt = 0;

const ui = new Set();
// События текущей встречи — новая или переоткрытая панель получает их сразу и видит ветки и стенограмму.
let history = [];
let lastActivity = 0;
// Ход записи итогов (filed) сюда не входит: он переживает новую встречу и хранится отдельно (filings).
const KEEP_EVENTS = new Set(["line", "card", "agent", "followup", "addressee", "rename", "progress", "shot", "ended"]);
// Сколько реплик на текущей встрече — решает, отдавать ли её в базу после конца.
let stats = { lines: 0, them: 0 };
const filed = new Set(); // стенограммы, уже отданные агенту
const broadcast = (ev) => {
  if (ev.kind === "status" || ev.kind === "error") console.log(`[${ev.kind}] ${ev.text}`);
  transcript.record(ev);
  if (ev.kind === "line") {
    stats.lines += 1;
    if (ev.channel === CHANNEL_THEM) stats.them += 1;
    lastTarget = meeting.notesTarget();
  }
  if (meetingEdge(ev)) lastEdgeAt = Date.now();
  if (KEEP_EVENTS.has(ev.kind)) {
    history.push(ev);
    if (history.length > 600) history = history.slice(-600);
    lastActivity = Date.now();
  }
  const s = JSON.stringify(ev);
  for (const c of ui) if (c.readyState === 1) c.send(s);
};
// Настройки, которые переживают перезапуск: режим судьи.
const SETTINGS = join(ROOT, "out/settings.json");
const settings = existsSync(SETTINGS) ? JSON.parse(readFileSync(SETTINGS, "utf-8")) : {};
// out/ может не быть (сервер запущен руками из свежей копии) — создаём, иначе первая же смена режима роняла сервер.
const saveSettings = () => (mkdirSync(join(ROOT, "out"), { recursive: true }), writeFileSync(SETTINGS, JSON.stringify(settings, null, 1)));

let meeting = newContext();
// Новый контекст встречи — с папки по умолчанию.
function newContext() {
  return new MeetingContext(join(ROOT, "meetings", stamp()), projects);
}
const speakerNames = new SpeakerNames();
const seenNames = new Set();
const pipeline = createPipeline({
  cards, typesafeKey: env.TYPESAFE_API_KEY, broadcast, meeting: () => meeting, mode: settings.judgeMode,
  // Время прошлых ответов агента — для «обычно ~N с» в оверлее; переживает перезапуск.
  agentMs: settings.agentMs ?? [],
  onAgentMs: (list) => ((settings.agentMs = list), saveSettings()),
});
const modeEvent = () => ({ kind: "mode", mode: pipeline.getMode() });
// Качество распознавания: eco | best, переживает перезапуск; смена — сразу, даже посреди звонка.
const quality = () => (QUALITY[settings.quality] ? settings.quality : DEFAULT_QUALITY);
const qualityEvent = () => ({ kind: "quality", quality: quality(), usdPerHour: Object.fromEntries(Object.entries(QUALITY).map(([k, v]) => [k, v.usdPerHour])) });
const dgSwaps = new Set(); // по одной на слушаемую вкладку: переподключить Deepgram с новым качеством
const sendAll = (ev) => {
  const s = JSON.stringify(ev);
  for (const c of ui) if (c.readyState === 1) c.send(s);
};
// Контекст встречи вместе с папками: что выбрано, кто ты в главной, куда итоги.
const contextEvent = () => ({ ...meeting.summary(), folders: projects.view(meeting.projects) });
// Без проекта имени агента нет: панель сама подпишет «Агент» на своём языке.
const profileEvent = () => ({ kind: "profile", owner: profile.name, agent: meeting.main() ? profile.agentName : null, uiLanguage: profile.uiLanguage });
// Роль, название агента и подпись в стенограмме — от главной папки встречи. Сменилась — сообщить панелям.
let activeKey = null;
function applyActive() {
  const main = meeting.main();
  setActiveProject(main);
  const key = main ? `${main.dir}|${main.name}|${main.role}` : "";
  if (key === activeKey) return;
  activeKey = key;
  console.log(`[status] папки встречи: ${meeting.projects.length ? meeting.projects.map(tilde).join(", ") : "без проекта"} · ты — ${profile.role} ${profile.company}`);
  sendAll(profileEvent());
}
const sendContext = () => (applyActive(), sendAll(contextEvent()));
applyActive(); // роль и название агента — с первой встречи, ещё до панели
// Окно выбора папки Finder: сервер работает на этом же Mac, путь возвращает сам macOS. Отмена — null.
function pickFolder(prompt) {
  if (process.platform !== "darwin") return Promise.reject(Object.assign(new Error("только на Mac"), { code: "err.proj.pickMac" }));
  const script = [`tell me to activate`, `POSIX path of (choose folder with prompt ${JSON.stringify(prompt)} default location (path to home folder))`];
  return new Promise((resolve, reject) => {
    execFile("osascript", script.flatMap((l) => ["-e", l]), { timeout: 5 * 60_000 }, (err, out) => {
      if (err) return /-128|User canceled|Отменено/i.test(String(err.message)) ? resolve(null) : reject(Object.assign(err, { code: "err.proj.pick", params: [String(err.message).slice(0, 120)] }));
      resolve(out.trim().replace(/\/$/, "") || null);
    });
  });
}

// Кто будет на встрече — из заметок (Haiku по подписке, несколько секунд). Один человек — им подписываем
// чужие реплики, пока нет субтитров Meet и имени, данного вручную.
async function updatePeople(m) {
  if (!m.notes.length) {
    m.people = [];
    return sendContext();
  }
  try {
    const people = await extractPeople(m.notes.join("\n"));
    if (m !== meeting) return;
    m.people = people;
    console.log(`[status] участники встречи по заметкам: ${people.join(", ") || "не названы"}`);
    sendContext();
  } catch (e) {
    console.log(`[status] участники встречи: ${e.message.slice(0, 200)}`);
  }
}

async function warmUp() {
  if (meeting.state === "warming") return;
  const m = meeting;
  const p = m.warmUp();
  sendContext();
  console.log("[status] готовлю контекст встречи…");
  const r = await p;
  if (m !== meeting) return;
  console.log(`[status] контекст: ${r.state}${r.state === "ready" ? ` за ${Math.round(r.warmMs / 1000)} с, карточек встречи ${r.questions.length}` : ` — ${r.error}`}`);
  sendContext();
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`;
}

// Запись итогов: стенограмма → её состояние для панели. Событие полное, а не приращение: панель, открытая позже,
// видит то же самое. state: title — придумываю название; agent — агент пишет итоги (step — его текущий шаг);
// done — записано (files); skipped — агент ничего не записал (text — почему); error — ошибка, можно повторить.
const filings = new Map(); // путь стенограммы → {ev, target, materials, files}
// «Обычно ~N мин» на полоске записи — медиана прошлых записей; пока их нет — по отчётам агента в out/filed.
let filedMs = settings.filedMs ?? pastFiledMs();
function pastFiledMs() {
  const dir = join(ROOT, "out/filed");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((f) => f.endsWith(".md")).sort().slice(-20)
    .map((f) => readFileSync(join(dir, f), "utf-8"))
    .filter((t) => !/Пропускаю|Skipping/.test(t))
    .map((t) => Number(/^— (\d+) s,/m.exec(t)?.[1]) * 1000)
    .filter((ms) => ms > 0);
}
const typicalFiledMs = () => (filedMs.length ? [...filedMs].sort((a, b) => a - b)[Math.floor(filedMs.length / 2)] : 150_000);
function sendFiling(path, patch) {
  const f = filings.get(path);
  if (!f) return; // вытеснена из списка, пока агент ещё работал: панели о ней уже не говорим
  f.ev = { ...f.ev, ...patch, at: Date.now() };
  sendAll(f.ev);
}
async function runFiling(path, titled = Promise.resolve()) {
  const f = filings.get(path);
  f.files = [];
  sendFiling(path, { state: "title", startedAt: Date.now(), typicalMs: typicalFiledMs(), step: null, text: null, files: [], dismissed: false });
  await titled;
  const h = Transcript.header(path);
  sendFiling(path, { state: "agent", title: h.generic ? "" : h.title });
  try {
    const r = await fileMeeting({ transcript: path, materials: f.materials, outDir: join(ROOT, "out/filed"), target: f.target, onStep: (step) => sendFiling(path, { step }) });
    console.log(`[status] база: ${Math.round(r.ms / 1000)} с, ходов ${r.turns}, файлов ${r.files.length}${r.denied.length ? `, отказов ${r.denied.length}: ${r.denied.join("; ").slice(0, 300)}` : ""} — ${r.text.slice(0, 200)}`);
    f.files = r.files;
    if (r.files.length) {
      filedMs = [...filedMs, r.ms].slice(-20);
      settings.filedMs = filedMs;
      saveSettings();
    }
    sendFiling(path, { state: r.files.length ? "done" : "skipped", text: r.text, ms: r.ms, step: null,
      files: r.files.map((x) => ({ name: basename(x), dir: tilde(dirname(x)) })) });
  } catch (e) {
    console.log(`[status] база: ошибка — ${e.message.slice(0, 300)}`);
    sendFiling(path, { state: "error", text: e.message.slice(0, 300), step: null });
  }
}

// Чем закрыта текущая стенограмма без новой встречи: кнопкой «Встреча закончилась» или тишиной. Следующая реплика
// начнёт новую встречу — с подписью, почему.
let closedBy = null;
// Конец встречи: дописать стенограмму (таблица «Говорящие») и, если встреча настоящая, отдать агенту в его базу.
// manual — владелец нажал «Встреча закончилась»: итоги — туда, что выбрано у встречи сейчас, без порога реплик.
function handOff(reason, { manual = false } = {}) {
  const path = transcript.finish();
  const s = stats;
  stats = { lines: 0, them: 0 };
  if (!path || filed.has(path)) return;
  filed.add(path);
  closedBy = manual ? "ended" : "silence";
  // Нет названия из Meet — придумываем по содержанию (Haiku), чтобы в истории встреча была не просто датой.
  const titled = Transcript.header(path).generic && s.lines >= 6
    ? makeTitle(readFileSync(path, "utf-8")).then((t) => (Transcript.retitle(path, t), console.log(`[status] название встречи: ${t}`)), (e) => console.log(`[status] название: ${e.message.slice(0, 120)}`))
    : Promise.resolve();
  // Авто (тишина, новая встреча) — куда было выбрано на последней реплике; кнопка — что выбрано сейчас.
  const target = manual ? meeting.notesTarget() : lastTarget ?? meeting.notesTarget();
  lastTarget = null;
  if (!shouldFile(s, target, { manual })) {
    return s.lines && console.log(`[status] встреча не в базу (${reason}): реплик ${s.lines}, собеседника ${s.them}${target.notes ? "" : ", итоги для этих папок не пишутся"}`);
  }
  const materials = meeting.files.length ? meeting.dir : null;
  console.log(`[status] встреча → база (${reason}): ${path} → ${tilde(target.notes)}`);
  filings.set(path, { ev: { kind: "filed", path, notes: tilde(target.notes), manual }, target, materials, files: [] });
  while (filings.size > 5) filings.delete(filings.keys().next().value);
  runFiling(path, titled);
}

// Кнопка «Встреча закончилась»: закрыть стенограмму и сразу записать итоги туда, что выбрано у встречи сейчас.
// Панель видит каждый шаг: ended — встреча закрыта, filed — ход записи. Куда писать, для главной папки ещё
// не выбрано — панель спрашивает, а запись начнётся сама, как только владелец ответит (endAsked).
let endAsked = false;
function endMeeting(ws, { answered = false } = {}) {
  const reply = (ev) => ws?.readyState === 1 && ws.send(JSON.stringify(ev));
  if (!transcript.path || filed.has(transcript.path)) return reply({ kind: "end", state: "empty" });
  const main = meeting.main();
  const act = endAction(stats, meeting.notesTarget(), { ask: !answered && (main ? !main.chosen : true) });
  console.log(`[status] кнопка «Встреча закончилась»: ${act}`);
  if (act === "empty") return reply({ kind: "end", state: "empty" });
  if (act === "ask") {
    endAsked = true;
    return reply({ kind: "end", state: "ask", dir: main?.dir ?? null });
  }
  endAsked = false;
  handOff("кнопка «Встреча закончилась»", { manual: true });
  broadcast({ kind: "ended", at: Date.now(), ...(act === "off" ? { off: profile.afterMeeting ? "folder" : "profile" } : {}) });
}
// Владелец ответил, куда писать итоги, после нажатия «Встреча закончилась» — закрываем и пишем.
const afterNotesChosen = (ws) => endAsked && endMeeting(ws, { answered: true });
// Тишина дольше 15 минут — встреча закончилась: отдаём её в базу, не дожидаясь следующего звука.
setInterval(() => {
  if (stats.lines && Date.now() - lastActivity > NEW_MEETING_AFTER_MS) handOff("тишина больше 15 минут");
}, 60_000).unref();

// «Новая встреча»: чистый контекст судьи и агента, новые ветки, новый файл стенограммы.
// reason — для журнала и стенограммы, code — для панели (reset.button | panel | silence | replay).
function newMeeting(reason, code) {
  handOff(reason);
  endAsked = false;
  closedBy = null;
  pipeline.newMeeting();
  speakerNames.reset();
  history = [];
  // Контекст, тронутый после конца прошлой встречи (материалы или выбор папок), — для этой: оставляем.
  // Старый — сбрасываем на папку по умолчанию.
  if (!meeting.carriesOver(lastEdgeAt)) meeting = newContext();
  sendContext();
  const path = transcript.start(profile.lang === "en" ? "Meeting" : "Встреча");
  console.log(`[status] новая встреча (${reason}): ${path}`);
  broadcast({ kind: "reset", text: `Новая встреча · ${reason}`, reason: code, at: Date.now() });
}
// Звук пошёл после долгой тишины — значит, это уже другая встреча.
const NEW_MEETING_AFTER_MS = 15 * 60_000;

// Панель можно открыть и без плагина: http://127.0.0.1:8787/panel
const STATIC = { "/panel": "panel.html", "/panel.js": "panel.js", "/panel.css": "panel.css", "/i18n.js": "i18n.js" };
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css" };
const http = createServer((req, res) => {
  if (!guard.hostOk(req.headers.host)) return res.writeHead(403).end(); // чужой Host — DNS rebinding
  // Чужая страница или другое расширение — ни команд, ни стенограммы. Любой метод: GET /transcript тоже.
  if (!guard.originOk(req.headers.origin)) return res.writeHead(403).end();
  const file = STATIC[req.url];
  if (file) {
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] });
    return res.end(readFileSync(join(ROOT, "extension", file)));
  }
  // Проверочная вкладка: играет запись вопросов (test_audio в профиле) — плагин слушает её как вкладку звонка.
  if (req.url === "/test") {
    // Язык страницы — язык браузера (Accept-Language).
    const ru = /^ru/i.test(req.headers["accept-language"] ?? "");
    const L = (r, e) => (ru ? r : e);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end(`<!doctype html><meta charset="utf-8"><title>copilot test</title>
      <body style="font:16px system-ui;margin:40px"><h1>${L("Проверка копилота", "Copilot check")}</h1>
      <p>${L("1. Клик по иконке плагина на этой вкладке. 2. «Играть». В панели должны появиться реплики собеседника и карточки.",
        "1. Click the extension icon on this tab. 2. Play. Lines from the other side and cards should show up in the panel.")}</p>
      ${profile.testAudio && existsSync(profile.testAudio)
        ? `<audio id="a" src="/test.wav" controls></audio><br><br><button onclick="a.play()">${L("Играть", "Play")}</button>`
        : `<p><b>${L("В профиле нет тестовой записи", "The profile has no test recording")}</b> (test_audio). ${L("Запиши вопросы голосом Mac", "Record questions with the Mac voice")}: <code>say -v ${L("Milena", "Samantha")} -o q.aiff -f questions.txt && afconvert -f WAVE -d LEI16@16000 q.aiff q.wav</code></p>`}</body>`);
  }
  if (req.url === "/test.wav" && profile.testAudio && existsSync(profile.testAudio)) {
    res.writeHead(200, { "Content-Type": "audio/wav" });
    return res.end(readFileSync(profile.testAudio));
  }
  // Файл контекста встречи из панели: тело — сам файл, имя — в ?name=.
  if (req.url.startsWith("/context/file") && req.method === "POST") {
    const name = new URL(req.url, "http://x").searchParams.get("name") || "file";
    const chunks = [];
    let size = 0;
    req.on("data", (d) => {
      size += d.length;
      if (size > MAX_FILE_BYTES) return req.destroy();
      chunks.push(d);
    });
    req.on("end", () => {
      try {
        const f = meeting.addFile(name, Buffer.concat(chunks));
        console.log(`[status] контекст: файл ${f.name}${f.text ? " (+ текст)" : ""}`);
        sendContext();
        res.writeHead(204).end();
      } catch (e) {
        res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" }).end(e.message);
      }
    });
    return;
  }
  // Плагин со страницы Meet: кто сейчас говорит по субтитрам Meet и включены ли субтитры.
  if (req.url === "/speaker" && req.method === "POST") {
    let body = "";
    req.on("data", (d) => (body += d).length > 20_000 && req.destroy());
    req.on("end", () => {
      try {
        const m = JSON.parse(body);
        if (Array.isArray(m.names)) {
          speakerNames.add(m.names, Date.now());
          for (const n of m.names) if (!seenNames.has(n)) seenNames.add(n) && console.log(`[status] имя из субтитров Meet: ${n}${SELF_NAMES.test(n) ? " (это ты — не подписываем)" : ""}`);
        }
        if (typeof m.title === "string" && m.title.trim()) transcript.setTitle(m.title);
        if (Array.isArray(m.participants)) {
          const others = [...new Set(m.participants.map(cleanName).filter((n) => n && !SELF_NAMES.test(n)))].slice(0, 30);
          if (others.join("|") !== meeting.meetPeople.join("|")) {
            meeting.meetPeople = others;
            console.log(`[status] участники по плиткам Meet: ${others.join(", ") || "—"}`);
            sendContext();
          }
        }
        if (typeof m.captions === "boolean" && m.captions !== live.captions) {
          live.captions = m.captions;
          console.log(`[status] субтитры Meet: ${m.captions ? "есть — имена говорящих берём из них" : "выключены — имён не будет"}`);
          sendLive();
        }
      } catch {
        /* битая пачка — пропускаем */
      }
      res.writeHead(204).end();
    });
    return;
  }
  // Скриншот вкладки звонка от плагина (JPEG): в папку встречи, строкой в стенограмму на эту секунду.
  if (req.url === "/shot" && req.method === "POST") {
    if (!transcript.path) return res.writeHead(409, { "Content-Type": "text/plain; charset=utf-8" }).end("встреча ещё не началась");
    const chunks = [];
    let size = 0;
    req.on("data", (d) => {
      size += d.length;
      if (size > 15 * 1024 * 1024) return req.destroy();
      chunks.push(d);
    });
    req.on("end", () => {
      const buf = Buffer.concat(chunks);
      if (buf[0] !== 0xff || buf[1] !== 0xd8) return res.writeHead(400).end(); // только JPEG
      const dir = transcript.shotsDir();
      mkdirSync(dir, { recursive: true });
      const d = new Date();
      const p2 = (n) => String(n).padStart(2, "0");
      const base = `${p2(d.getHours())}-${p2(d.getMinutes())}-${p2(d.getSeconds())}`;
      let name = `${base}.jpg`;
      for (let i = 2; existsSync(join(dir, name)); i++) name = `${base}-${i}.jpg`;
      writeFileSync(join(dir, name), buf);
      const stamp = dir.split("/").pop();
      console.log(`[status] скриншот: ${stamp}/${name} (${Math.round(buf.length / 1024)} КБ)`);
      broadcast({ kind: "shot", rel: `${stamp}/${name}`, url: `/meetings/${stamp}/${name}`, at: d.getTime() });
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ rel: `${stamp}/${name}` }));
    });
    return;
  }
  if (req.url === "/new-meeting" && req.method === "POST") {
    newMeeting("кнопка", "button");
    return res.writeHead(204).end();
  }
  // Журнал плагина: шаги и ошибки фона и звукового документа.
  if (req.url === "/ext-log" && req.method === "POST") {
    let body = "";
    req.on("data", (d) => (body += d).length > 2000 && req.destroy());
    req.on("end", () => console.log(`[ext] ${body.slice(0, 500)}`));
    return res.writeHead(204).end();
  }
  // История встреч: название, дата, сколько реплик, отдана ли в базу. Пустые и проверочные (меньше 3 реплик) не показываем.
  if (req.url === "/meetings") {
    const dir = join(ROOT, "transcripts");
    const list = (existsSync(dir) ? readdirSync(dir) : [])
      .filter((f) => f.endsWith(".md"))
      .map((f) => ({ file: f, ...Transcript.header(join(dir, f)), filed: existsSync(join(ROOT, "out/filed", f)), current: transcript.path?.endsWith(f) ?? false }))
      .filter((m) => m.lines >= 3 || m.current)
      .sort((a, b) => b.file.localeCompare(a.file))
      .slice(0, 100);
    res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
    return res.end(JSON.stringify(list));
  }
  // Стенограмма встречи из истории — по имени файла из списка (не путь: ../ не пройдёт).
  // Скриншот встречи: /meetings/<встреча>/<чч-мм-сс>.jpg — только по шаблону имени.
  const im = req.url.match(/^\/meetings\/(\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d)\/([\w-]+\.(?:jpe?g|png))$/);
  if (im) {
    const f = join(ROOT, "transcripts", im[1], im[2]);
    if (!existsSync(f)) return res.writeHead(404).end();
    res.writeHead(200, { "Content-Type": /png$/.test(im[2]) ? "image/png" : "image/jpeg" });
    return res.end(readFileSync(f));
  }
  // Встреча из истории: .md — текстом; .html — один файл со скриншотами внутри; .zip — .md и папка скриншотов.
  // /transcript.html и /transcript.zip — то же для текущей встречи.
  const tm = req.url.match(/^\/meetings\/(\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d)\.(md|html|zip)$/) ??
    (/^\/transcript\.(html|zip)$/.test(req.url) && transcript.path ? [null, transcript.path.split("/").pop().replace(/\.md$/, ""), req.url.split(".").pop()] : null);
  if (tm) {
    const f = join(ROOT, "transcripts", `${tm[1]}.md`);
    if (!existsSync(f)) return res.writeHead(404).end();
    if (f === transcript.path) transcript.read(); // дописать очередь перед выгрузкой
    if (tm[2] === "md") {
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
      return res.end(readFileSync(f));
    }
    // Имя файла — по названию встречи: «План релиза — 2026-11-29 12-00.html».
    const h = Transcript.header(f);
    const nice = `${(h.generic ? "" : `${h.title} — `)}${h.date.replace(":", "-")}`.replace(/[\\/:*?"<>|]/g, " ").trim() || tm[1];
    const body = tm[2] === "html" ? Buffer.from(renderHtml(f)) : zipMeeting(f);
    res.writeHead(200, {
      "Content-Type": tm[2] === "html" ? "text/html; charset=utf-8" : "application/zip",
      "Content-Disposition": `attachment; filename="${tm[1]}.${tm[2]}"; filename*=UTF-8''${encodeURIComponent(`${nice}.${tm[2]}`)}`,
    });
    return res.end(body);
  }
  // Стенограмма последней сессии файлом. Чужая страница скачать может, а прочитать — нет (нет CORS).
  if (req.url === "/transcript") {
    const body = transcript.read();
    if (!body) return res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("Стенограммы ещё нет");
    const name = transcript.path.split("/").pop();
    res.writeHead(200, { "Content-Type": "text/markdown; charset=utf-8", "Content-Disposition": `attachment; filename="${name}"` });
    return res.end(body);
  }
  if (req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    return res.end(JSON.stringify({ ok: true, listening: audioClients > 0, deepgram: Boolean(env.DEEPGRAM_API_KEY), typesafe: Boolean(env.TYPESAFE_API_KEY) }));
  }
  res.writeHead(404).end();
});

const wss = new WebSocketServer({ noServer: true });
http.on("upgrade", (req, socket, head) => {
  if (!guard.hostOk(req.headers.host) || !guard.originOk(req.headers.origin) || !["/audio", "/ui"].includes(req.url)) return socket.destroy();
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit("connection", ws, req));
});

wss.on("connection", (ws, req) => {
  if (req.url === "/ui") {
    console.log(`[ui] панель подключилась (${req.headers.origin || "без origin"})`);
    ui.add(ws);
    ws.on("close", () => ui.delete(ws));
    ws.send(JSON.stringify(profileEvent()));
    for (const ev of history) ws.send(JSON.stringify(ev));
    // Запись итогов: идущая — всегда, законченная — полчаса, пока её не убрали с панели.
    for (const f of filings.values()) {
      if (!f.ev.state || f.ev.dismissed) continue;
      if (["title", "agent"].includes(f.ev.state) || Date.now() - f.ev.at < 30 * 60_000) ws.send(JSON.stringify(f.ev));
    }
    // Конец пересылки прошлого: оверлей показывает только то, что пришло после этой метки.
    ws.send(JSON.stringify({ kind: "history-end" }));
    ws.on("message", (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (msg.type === "quality" && QUALITY[msg.quality] && msg.quality !== quality()) {
        settings.quality = msg.quality;
        saveSettings();
        console.log(`[status] качество распознавания: ${msg.quality} (~$${QUALITY[msg.quality].usdPerHour}/ч)`);
        sendAll(qualityEvent());
        for (const swap of dgSwaps) swap();
      }
      if (msg.type === "name-speaker") pipeline.nameSpeaker(Number(msg.speaker), msg.name);
      if (msg.type === "followup") pipeline.onFollowUp(Number(msg.threadId), String(msg.text ?? "").slice(0, 2000));
      if (msg.type === "new-meeting") newMeeting("кнопка в панели", "panel");
      if (msg.type === "end-meeting") endMeeting(ws);
      // Полоска записи итогов: повторить после ошибки, показать файл в Finder, убрать полоску (у всех панелей).
      const filing = typeof msg.path === "string" ? filings.get(msg.path) : null;
      if (msg.type === "filed-retry" && filing?.ev.state === "error") runFiling(msg.path);
      if (msg.type === "filed-open" && filing?.files[0] && process.platform === "darwin") execFile("open", ["-R", filing.files[0]], () => {});
      if (msg.type === "filed-dismiss" && filing && !["title", "agent"].includes(filing.ev.state)) sendFiling(msg.path, { dismissed: true });
      if (msg.type === "ask") pipeline.askExplicit({ lineId: Number(msg.lineId) || null, text: String(msg.text ?? "") });
      if (msg.type === "judge-mode") {
        settings.judgeMode = pipeline.setMode(msg.mode);
        saveSettings();
        console.log(`[status] режим судьи: ${settings.judgeMode}`);
        sendAll(modeEvent());
      }
      // «Добавить»: ссылка, путь или просто текст — что именно, решает вид строки.
      if (msg.type === "context-add") {
        try {
          const r = meeting.add(String(msg.text ?? "").slice(0, 8000));
          console.log(`[status] контекст: ${r.kind} ${String(r.value).slice(0, 80)}`);
          if (r.kind === "note") updatePeople(meeting);
        } catch (e) {
          ws.send(JSON.stringify(ctxError(e)));
        }
        sendContext();
      }
      if (msg.type === "context-remove") {
        try {
          meeting.remove(String(msg.list), Number(msg.index));
          if (msg.list === "notes") updatePeople(meeting);
        } catch (e) {
          ws.send(JSON.stringify(ctxError(e)));
        }
        sendContext();
      }
      // Папки проектов встречи: выбор (первая — главная), новая из Finder, правка роли и итогов, убрать из списка.
      const projErr = (e) => ws.send(JSON.stringify(ctxError(e)));
      if (msg.type === "projects-set") {
        if (meeting.setProjects(msg.dirs)) console.log(`[status] папки встречи сменены — подготовку заново`);
        sendContext();
      }
      if (msg.type === "project-pick") {
        pickFolder(profile.lang === "en" ? "Project folder for the agent" : "Папка проекта для агента")
          .then((p) => {
            if (!p) return;
            const dir = projects.add(p);
            console.log(`[status] папка в списке: ${tilde(dir)}`);
            meeting.setProjects([...meeting.projects.filter((d) => d !== dir), dir]);
            sendContext();
            // Куда писать итоги по этой папке, ещё не выбрано — панель сразу спрашивает.
            if (!projects.find(dir).chosen) ws.send(JSON.stringify({ kind: "folder-ask", dir }));
          })
          .catch(projErr);
      }
      if (msg.type === "project-edit") {
        try {
          const f = projects.edit(String(msg.dir), { name: msg.name, role: msg.role, notes: msg.notes });
          console.log(`[status] папка ${tilde(f.dir)}: ${f.role} · ${f.name} · итоги → ${tilde(projects.notesAbs(f)) ?? "не пишутся"}`);
        } catch (e) {
          projErr(e);
        }
        sendContext();
        if (msg.notes !== undefined) afterNotesChosen(ws);
      }
      // Итоги — в другую папку (Finder): dir — папка проекта, null — встреча без проекта.
      if (msg.type === "notes-pick") {
        const dir = msg.dir ? String(msg.dir) : null;
        pickFolder(profile.lang === "en" ? "Where to write meeting notes" : "Куда писать итоги встреч")
          .then((p) => {
            if (!p) return;
            if (dir) projects.edit(dir, { notes: p });
            else projects.setNoneNotes(p);
            console.log(`[status] итоги ${dir ? tilde(dir) : "встреч без проекта"} → ${tilde(p)}`);
            sendContext();
            afterNotesChosen(ws);
          })
          .catch(projErr);
      }
      if (msg.type === "none-notes") {
        try {
          projects.setNoneNotes(msg.notes ?? null);
        } catch (e) {
          projErr(e);
        }
        sendContext();
        afterNotesChosen(ws);
      }
      if (msg.type === "project-forget") {
        try {
          projects.forget(String(msg.dir));
          meeting.setProjects(meeting.projects.filter((d) => d !== msg.dir));
        } catch (e) {
          projErr(e);
        }
        sendContext();
      }
      if (msg.type === "context-clear") {
        meeting = newContext();
        console.log("[status] контекст встречи очищен");
        sendContext();
      }
      if (msg.type === "context-warm") warmUp().catch((e) => ws.send(JSON.stringify(ctxError(e))));
      if (msg.type === "mute") {
        live.muted = Boolean(msg.on);
        console.log(`[status] ${live.muted ? "пауза: звук в Deepgram не отправляется" : "пауза снята"}`);
        sendLive();
      }
    });
    ws.send(JSON.stringify(liveEvent()));
    ws.send(JSON.stringify(modeEvent()));
    ws.send(JSON.stringify(qualityEvent()));
    ws.send(JSON.stringify(contextEvent()));
    ws.send(JSON.stringify({ kind: "status", text: `сервер на связи · Deepgram: ${env.DEEPGRAM_API_KEY ? "ключ есть" : "нет ключа"} · судья: ${env.TYPESAFE_API_KEY ? "Jev" : "Haiku"}` }));
    if (process.argv.includes("--replay") && !replayStarted) startReplay().catch((e) => broadcast({ kind: "error", text: e.message }));
    return;
  }
  // /audio: интерливинг int16, 16 кГц, канал 0 — микрофон, канал 1 — вкладка
  audioClients += 1;
  ws.on("close", () => (audioClients -= 1));
  if (!env.DEEPGRAM_API_KEY) {
    // Без ключа — только проверка захвата: громкость по каналам раз в 2 с.
    broadcast({ kind: "error", code: "err.noDeepgram", text: "Нет DEEPGRAM_API_KEY в .env — звук не распознаётся, показываю только громкость" });
    const meter = audioMeter((text) => {
      console.log(text);
      broadcast({ kind: "status", text });
    });
    ws.on("message", (data, isBinary) => isBinary && meter.add(data));
    ws.on("close", () => meter.stop());
    return;
  }
  if (!transcript.path || Date.now() - lastActivity > NEW_MEETING_AFTER_MS) newMeeting("звук после паузы больше 15 минут", "silence");
  broadcast({ kind: "status", text: "слушаю вкладку и микрофон" });
  live.dg = "connecting";
  // Время Deepgram — секунды отправленного ему звука. Чтобы сверять с Meet по часам Mac, отмечаем,
  // когда отправка началась и возобновилась после паузы: {dg — секунды Deepgram, wall — часы Mac}.
  const BYTES_PER_SEC = 16000 * 2 * 2; // 16 кГц, int16, 2 канала
  let sentBytes = 0;
  let wasMuted = true;
  let marks = [];
  const wallOf = (t) => {
    let m = marks[0];
    for (const x of marks) if (x.dg <= t) m = x;
    return m ? m.wall + (t - m.dg) * 1000 : null;
  };
  const connectDg = () => openDeepgram({
    key: env.DEEPGRAM_API_KEY,
    quality: quality(),
    onUtterance: (u) => {
      // Встреча уже закрыта (кнопкой или тишиной), а разговор продолжился — это новая встреча.
      if (filed.has(transcript.path)) {
        if (closedBy === "ended") newMeeting("звук после кнопки «Встреча закончилась»", "ended");
        else newMeeting("звук после паузы больше 15 минут", "silence");
      }
      let name = null;
      if (u.channel === CHANNEL_THEM && marks.length && u.start !== undefined) {
        name = speakerNames.nameFor({ speaker: u.speaker, startAt: wallOf(u.start), endAt: wallOf(u.end) });
      }
      pipeline.onUtterance({ ...u, name });
    },
    // Фраза, пока её говорят, — только на экран: не в стенограмму и не в историю встречи.
    onPartial: (p) => sendAll({ kind: "partial", ...p, at: Date.now() }),
    onStatus: (text) => broadcast({ kind: "status", text }),
    onActivity: () => (live.dgAt = Date.now()),
    onState: (st) => {
      live.dg = st;
      sendLive();
    },
  });
  let dg = connectDg();
  // Сменили качество посреди звонка: новый поток Deepgram с новыми параметрами, время Deepgram — заново;
  // старый поток закрываем — он успевает отдать последние фразы.
  const swap = () => {
    const old = dg;
    dg = connectDg();
    sentBytes = 0;
    marks = [];
    wasMuted = true;
    old.close();
  };
  dgSwaps.add(swap);
  // Живой индикатор для панели: громкость каналов и активность Deepgram, 4 раза в секунду.
  const levels = audioMeter(() => {}, 250, (rms) => {
    live.me = rms[0];
    live.them = rms[1];
    sendLive();
  });
  // Громкость по каналам раз в 5 с — только в журнал сервера, для разбора «канал молчит».
  let quietReports = 0;
  const meter = audioMeter((text) => quietReports++ < 60 && console.log(`[уровень] ${text}`), 5000);
  ws.on("message", (data, isBinary) => {
    if (!isBinary) return;
    if (!live.muted) {
      if (wasMuted) marks.push({ dg: sentBytes / BYTES_PER_SEC, wall: Date.now() });
      dg.send(data); // пауза: звук никуда не уходит и не оплачивается
      sentBytes += data.length;
    }
    wasMuted = live.muted;
    meter.add(data);
    levels.add(data);
  });
  ws.on("close", () => {
    dgSwaps.delete(swap);
    meter.stop();
    levels.stop();
    dg.close();
    Object.assign(live, { me: 0, them: 0, dg: "closed" });
    setTimeout(sendLive, 50);
    broadcast({ kind: "status", text: "звук остановлен" });
  });
});

let audioClients = 0; // сколько вкладок сейчас слушаем — для значка в строке меню
// Состояние звука для панели: громкость «я»/«они», Deepgram, пауза. В стенограмму и историю не идёт.
const live = { me: 0, them: 0, dg: "closed", dgAt: 0, muted: false, captions: null };
function liveEvent() {
  return { kind: "live", listening: audioClients > 0, muted: live.muted, dg: live.dg, dgActive: Date.now() - live.dgAt < 1500,
    me: Number(live.me.toFixed(3)), them: Number(live.them.toFixed(3)), captions: live.captions };
}
function sendLive() {
  const s = JSON.stringify(liveEvent());
  for (const c of ui) if (c.readyState === 1) c.send(s);
}
let replayStarted = false;
async function startReplay() {
  replayStarted = true;
  const from = process.env.REPLAY_FROM || profile.replay?.from || "0:00";
  const to = process.env.REPLAY_TO || profile.replay?.to || "999:00";
  newMeeting(`прогон записи, ${from}–${to}`, "replay");
  broadcast({ kind: "status", text: `прогон записи, ${from}–${to}` });
  for (const u of replayLines(from, to)) {
    pipeline.onUtterance(u);
    await new Promise((r) => setTimeout(r, Number(process.env.REPLAY_GAP_MS || 4000)));
  }
  broadcast({ kind: "status", text: "прогон окончен" });
}

function audioMeter(report, everyMs = 2000, onLevels) {
  let bytes = 0;
  const sum = [0, 0];
  let n = 0;
  const timer = setInterval(() => {
    const rms = sum.map((s) => (n ? Math.sqrt(s / n) / 32768 : 0).toFixed(3));
    onLevels?.(rms.map(Number));
    if (!onLevels) report(`звук: ${(bytes / 1024).toFixed(0)} КБ за ${everyMs / 1000} с · я ${rms[0]} · они ${rms[1]}`);
    bytes = 0;
    sum.fill(0);
    n = 0;
  }, everyMs);
  return {
    add(buf) {
      bytes += buf.length;
      const s = new Int16Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length)); // копия: смещение может быть нечётным
      for (let i = 0; i + 1 < s.length; i += 2) {
        sum[0] += s[i] * s[i];
        sum[1] += s[i + 1] * s[i + 1];
        n += 1;
      }
    },
    stop() {
      clearInterval(timer);
      report("звук остановлен");
    },
  };
}

function loadEnv(path) {
  const out = { ...process.env };
  if (!existsSync(path)) return out;
  for (const line of readFileSync(path, "utf-8").split("\n")) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*"?([^"\n]*)"?\s*$/);
    if (m && m[2]) out[m[1]] = m[2];
  }
  return out;
}

http.listen(PORT, "127.0.0.1", () => console.log(`copilot: http://127.0.0.1:${PORT}/panel · пускаю расширение ${EXTENSION_ID}`));
