// Стенограмма сессии в Markdown: transcripts/ГГГГ-ММ-ДД_ЧЧ-ММ.md, дописывается по ходу звонка.
// Файлы только локально (в .gitignore): в них голоса звонка и внутренние числа компании.
import { appendFileSync, mkdirSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { profile as P } from "./profile.js";

const AGENT = P.agentName;
const EN = P.lang === "en";
const T = EN
  ? { toMe: "→ question to you", card: "card", noCard: "no card", on: "on", s: "s", ms: "ms", ask: "I ask" }
  : { toMe: "→ вопрос тебе", card: "карточка", noCard: "карточки нет", on: "на", s: "с", ms: "мс", ask: "Я уточняю у" };

const pad = (n) => String(n).padStart(2, "0");
const clock = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

// Как установлен говорящий — для таблицы «Говорящие» в конце стенограммы.
const HOW = EN
  ? { mic: "microphone channel — certain", captions: "Meet captions", named: "named by the owner", single: "meeting context: the only other participant", guess: "by meaning — the model matched the voice to a name", voice: "unknown — Deepgram voice number" }
  : { mic: "канал микрофона — точно", captions: "по субтитрам Meet", named: "назвал владелец", single: "по контексту встречи: единственный собеседник", guess: "по смыслу — модель сопоставила голос с именем", voice: "неизвестно — номер голоса Deepgram" };
const HOLD_MS = 2500; // сколько реплика ждёт адресата, прежде чем лечь в файл без него

export class Transcript {
  constructor(dir) {
    this.dir = dir;
    this.path = null;
    this.queue = []; // по порядку: {text} — готово, {line} — ждёт адресата
    this.speakers = new Map(); // кто → {how, lines}
    this.timer = null;
  }

  start(title) {
    this.finish();
    this.title = null;
    mkdirSync(this.dir, { recursive: true });
    const d = new Date();
    const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
    this.path = join(this.dir, `${stamp}.md`);
    this.speakers = new Map();
    this.write(`# ${title} — ${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${clock(d)}\n\n`);
    return this.path;
  }

  // Конец встречи: дописать очередь и таблицу «Говорящие». Повторный вызов ничего не дублирует.
  finish() {
    if (!this.path) return null;
    this.flush(true);
    if (this.speakers.size) {
      const rows = [...this.speakers].map(([who, s]) => `| ${who} | ${s.lines} | ${HOW[s.how] ?? s.how} |`);
      this.write(`\n## ${EN ? "Speakers" : "Говорящие"}\n\n| ${EN ? "who | lines | how established" : "кто | реплик | как установлено"} |\n|---|---|---|\n${rows.join("\n")}\n`);
      this.speakers = new Map();
    }
    return this.path;
  }

  // Принимает те же события, что идут в панель.
  record(ev) {
    if (!this.path) return;
    if (ev.kind === "line") {
      const s = this.speakers.get(ev.who) ?? { how: ev.how ?? "voice", lines: 0 };
      s.lines += 1;
      this.speakers.set(ev.who, s);
      this.queue.push({ line: { ...ev }, t0: Date.now() });
    } else if (ev.kind === "addressee") {
      const q = this.queue.find((x) => x.line?.id === ev.lineId);
      if (q) Object.assign(q, { to: ev.to, ready: true });
    } else if (ev.kind === "rename") {
      this.rename(ev.from, ev.to, ev.how);
    } else {
      const text = this.format(ev);
      if (text) this.queue.push({ text, ready: true });
    }
    this.flush();
  }

  // Папка скриншотов встречи — рядом с файлом: transcripts/<встреча>/ для transcripts/<встреча>.md.
  shotsDir() {
    return this.path ? this.path.replace(/\.md$/, "") : null;
  }

  format(ev) {
    const t = clock(new Date(ev.at ?? Date.now()));
    const quote = (s) => s.split("\n").map((l) => `> ${l}`).join("\n");
    if (ev.kind === "shot") return `[${t}] 📷 ![${EN ? "Screenshot" : "Скриншот"} ${t}](${ev.rel})\n\n`;
    if (ev.kind === "card") {
      const d = ev.decision;
      return `> ${T.toMe} (${d.scores.toMe.toFixed(2)}, ${d.judge} ${d.ms} ${T.ms}) · ${ev.cardId ? `${T.card} ${ev.cardId}` : T.noCard}\n\n` +
        (ev.card ? `${quote(ev.card.full)}\n\n` : "");
    }
    if (ev.kind === "agent" && ev.state === "done") return `> **${AGENT}** (${ev.model}, ${Math.round(ev.ms / 1000)} ${T.s}) ${T.on} «${ev.question}»:\n${quote(ev.text)}\n\n`;
    if (ev.kind === "agent" && (ev.state === "skipped" || ev.state === "error")) return `> ${AGENT}: ${ev.text}\n\n`;
    if (ev.kind === "followup" && ev.role === "me") return `> [${t}] **${T.ask} ${AGENT}:** ${ev.text}\n\n`;
    if (ev.kind === "followup" && ev.role === "agent" && ev.state === "done") return `> **${AGENT}** (${Math.round(ev.ms / 1000)} ${T.s}):\n${quote(ev.text)}\n\n`;
    return null;
  }

  // Пишем по порядку: реплика ждёт адресата до HOLD_MS, всё после неё — ждёт её.
  flush(force = false) {
    clearTimeout(this.timer);
    while (this.queue.length) {
      const q = this.queue[0];
      if (q.line && !q.ready && !force && Date.now() - q.t0 < HOLD_MS) break;
      this.queue.shift();
      if (q.text) this.write(q.text);
      else {
        const l = q.line;
        this.write(`[${clock(new Date(l.at ?? Date.now()))}] **${l.who}${q.to ? ` → ${q.to}` : ""}:** ${l.text}\n\n`);
      }
    }
    if (this.queue.length) this.timer = setTimeout(() => this.flush(), 300);
  }

  // Владелец назвал голос: переписываем подписи в файле, в очереди и в таблице говорящих.
  rename(from, to, how = "named") {
    for (const q of this.queue) {
      if (q.line && from.includes(q.line.who)) q.line.who = to;
      if (q.to && from.includes(q.to)) q.to = to;
    }
    for (const f of from) {
      const s = this.speakers.get(f);
      if (!s) continue;
      const t = this.speakers.get(to) ?? { how, lines: 0 };
      this.speakers.set(to, { how, lines: t.lines + s.lines });
      this.speakers.delete(f);
    }
    if (!this.path || !existsSync(this.path)) return;
    let body = readFileSync(this.path, "utf-8");
    for (const f of from) {
      const esc = f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      body = body.replace(new RegExp(`\\*\\*${esc}(:| → )`, "g"), `**${to}$1`).replace(new RegExp(` → ${esc}:\\*\\*`, "g"), ` → ${to}:**`);
    }
    writeFileSync(this.path, body, "utf-8");
  }

  write(s) {
    appendFileSync(this.path, s, "utf-8");
  }

  // Название встречи (из Meet или придуманное по содержанию) — в первую строку файла: «# Название — дата».
  setTitle(title) {
    const t = String(title ?? "").replace(/[\u0000-\u001f\u007f*|`#]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
    if (!t || !this.path || t === this.title) return;
    this.title = t;
    Transcript.retitle(this.path, t);
  }

  static retitle(path, title) {
    if (!existsSync(path)) return;
    const body = readFileSync(path, "utf-8");
    writeFileSync(path, body.replace(/^# .*? — (\d\d\.\d\d\.\d{4} \d\d:\d\d:\d\d)/, `# ${title} — $1`), "utf-8");
  }

  // Шапка файла: название, дата; сколько реплик; есть ли название, кроме «Встреча».
  static header(path) {
    const body = readFileSync(path, "utf-8");
    const m = body.match(/^# (.*?) — (\d\d)\.(\d\d)\.(\d{4}) (\d\d:\d\d)/);
    const shots = (body.match(/^\[\d\d:\d\d:\d\d\] 📷 /gm) ?? []).length;
    const lines = (body.match(/^\[\d\d:\d\d:\d\d\] /gm) ?? []).length - shots;
    const title = m?.[1] ?? "";
    return { title, generic: /^(Встреча|Meeting)$/.test(title), date: m ? `${m[4]}-${m[3]}-${m[2]} ${m[5]}` : "", lines, shots };
  }

  read() {
    this.flush(true);
    return this.path && existsSync(this.path) ? readFileSync(this.path) : null;
  }
}
