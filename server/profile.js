// Профиль владельца: кто ты, где твой агент, слова-подсказки Deepgram, банк карточек, тестовая запись.
// Всё личное — в profile/ (в .gitignore). В репозитории — profile.example/ с выдуманной компанией:
// на нём идут тесты и работает свежая копия, пока своего профиля нет. Другая папка — COPILOT_PROFILE=<путь>.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("..", import.meta.url));
const OWN = join(ROOT, "profile");
export const PROFILE_DIR = process.env.COPILOT_PROFILE
  ? resolve(ROOT, process.env.COPILOT_PROFILE)
  : existsSync(join(OWN, "profile.json")) ? OWN : join(ROOT, "profile.example");

const raw = JSON.parse(readFileSync(join(PROFILE_DIR, "profile.json"), "utf-8"));
const need = (v, field) => {
  if (v === undefined || v === null || v === "") throw new Error(`${PROFILE_DIR}/profile.json: нет поля ${field}`);
  return v;
};
// Пути в профиле: ~/… — от домашней папки, относительные — от папки профиля.
const path = (p) => (p ? resolve(PROFILE_DIR, String(p).replace(/^~(?=$|\/)/, homedir())) : null);

const o = need(raw.owner, "owner");
const she = o.gender === "f";
export const profile = {
  // Имя в падежах — промпты судьи и агента русские: «вопрос к Дмитрию», «спрашивают Дмитрия».
  name: need(o.name, "owner.name"), // кто? — Дмитрий
  nameGen: need(o.name_gen, "owner.name_gen"), // чья реплика? — Дмитрия
  nameDat: need(o.name_dat, "owner.name_dat"), // кому? — Дмитрию
  nameAcc: need(o.name_acc, "owner.name_acc"), // кого спрашивают? — Дмитрия
  g: she
    ? { he: "она", his: "её", him: "ей", toHim: "к ней", self: "сама", must: "она должна" }
    : { he: "он", his: "его", him: "ему", toHim: "к нему", self: "сам", must: "он должен" },
  role: need(o.role, "owner.role"),
  company: need(o.company, "owner.company"),
  participants:
    raw.participants || `${o.name} — ${o.role} ${o.company}. ${she ? "Её" : "Его"} реплики помечены «Я». Остальные — участники встречи.`,
  agentName: raw.agent?.name || o.company,
  agentDir: need(path(raw.agent?.dir), "agent.dir"),
  maxAuto: Number(raw.agent?.max_auto_per_meeting ?? 12),
  agentAllow: raw.agent?.allow ?? [], // доп. права агенту, например "Bash(python3 scripts/kb.py:*)" — поиск по базе
  keyterms: raw.keyterms ?? [],
  cards: path(raw.cards),
  testAudio: path(raw.test_audio),
  extensionId: raw.extension_id || null, // ID плагина, если загружен не из extension/ этого проекта
  replay: raw.replay?.file ? { file: path(raw.replay.file), from: raw.replay.from ?? "0:00", to: raw.replay.to ?? "999:00" } : null,
};
