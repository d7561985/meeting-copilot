// Стенограмма сессии в Markdown: transcripts/ГГГГ-ММ-ДД_ЧЧ-ММ.md, дописывается по ходу звонка.
// Файлы только локально (в .gitignore): в них голоса звонка и внутренние числа компании.
import { appendFileSync, mkdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { profile as P } from "./profile.js";

const AGENT = P.agentName;
const EN = P.lang === "en";
const T = EN
  ? { toMe: "→ question to you", card: "card", noCard: "no card", on: "on", s: "s", ms: "ms", ask: "I ask" }
  : { toMe: "→ вопрос тебе", card: "карточка", noCard: "карточки нет", on: "на", s: "с", ms: "мс", ask: "Я уточняю у" };

const pad = (n) => String(n).padStart(2, "0");
const clock = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

export class Transcript {
  constructor(dir) {
    this.dir = dir;
    this.path = null;
  }

  start(title) {
    mkdirSync(this.dir, { recursive: true });
    const d = new Date();
    const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
    this.path = join(this.dir, `${stamp}.md`);
    this.write(`# ${title} — ${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${clock(d)}\n\n`);
    return this.path;
  }

  // Принимает те же события, что идут в панель.
  record(ev) {
    if (!this.path) return;
    const t = clock(new Date(ev.at ?? Date.now()));
    if (ev.kind === "line") this.write(`[${t}] **${ev.who}:** ${ev.text}\n\n`);
    if (ev.kind === "card") {
      const d = ev.decision;
      this.write(`> ${T.toMe} (${d.scores.toMe.toFixed(2)}, ${d.judge} ${d.ms} ${T.ms}) · ${ev.cardId ? `${T.card} ${ev.cardId}` : T.noCard}\n\n`);
      if (ev.card) this.write(ev.card.full.split("\n").map((l) => `> ${l}`).join("\n") + "\n\n");
    }
    if (ev.kind === "agent" && ev.state === "done") {
      this.write(`> **${AGENT}** (${ev.model}, ${Math.round(ev.ms / 1000)} ${T.s}) ${T.on} «${ev.question}»:\n${ev.text.split("\n").map((l) => `> ${l}`).join("\n")}\n\n`);
    }
    if (ev.kind === "agent" && (ev.state === "skipped" || ev.state === "error")) this.write(`> ${AGENT}: ${ev.text}\n\n`);
    if (ev.kind === "followup" && ev.role === "me") this.write(`> [${t}] **${T.ask} ${AGENT}:** ${ev.text}\n\n`);
    if (ev.kind === "followup" && ev.role === "agent" && ev.state === "done") {
      this.write(`> **${AGENT}** (${Math.round(ev.ms / 1000)} ${T.s}):\n${ev.text.split("\n").map((l) => `> ${l}`).join("\n")}\n\n`);
    }
  }

  write(s) {
    appendFileSync(this.path, s, "utf-8");
  }

  read() {
    return this.path && existsSync(this.path) ? readFileSync(this.path) : null;
  }
}
