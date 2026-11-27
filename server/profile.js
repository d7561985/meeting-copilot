// Профиль владельца: кто ты, где твой агент, слова-подсказки Deepgram, банк карточек, тестовая запись.
// Всё личное — в profile/ (в .gitignore). В репозитории — profile.example/ с выдуманной компанией:
// на нём идут тесты и работает свежая копия, пока своего профиля нет. Другая папка — COPILOT_PROFILE=<путь>.
import { execFileSync } from "node:child_process";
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

// Язык системы: на Mac — первый из AppleLanguages (launchd не даёт LANG), иначе LANG / Intl.
function systemLang() {
  try {
    if (process.platform === "darwin") return execFileSync("defaults", ["read", "-g", "AppleLanguages"], { encoding: "utf-8" }).match(/"?([a-z]{2})/i)?.[1];
  } catch {
    /* дальше — LANG */
  }
  return process.env.LANG || Intl.DateTimeFormat().resolvedOptions().locale;
}

const o = need(raw.owner, "owner");
const she = o.gender === "f";
// Язык содержания: промпты судьи и агента, ответы агента, стенограмма. ru — если так в профиле или язык системы
// русский, иначе en. Язык панели — отдельно: язык браузера или ui_language.
const lang = String(raw.language || systemLang() || "en").toLowerCase().startsWith("ru") ? "ru" : "en";
const ru = lang === "ru";
export const profile = {
  lang,
  // Имя в падежах — для русских промптов: «вопрос к Анне», «спрашивают Анну». Для en — только name.
  name: need(o.name, "owner.name"), // кто? — Анна
  nameGen: ru ? need(o.name_gen, "owner.name_gen") : o.name, // чья реплика? — Анны
  nameDat: ru ? need(o.name_dat, "owner.name_dat") : o.name, // кому? — Анне
  nameAcc: ru ? need(o.name_acc, "owner.name_acc") : o.name, // кого спрашивают? — Анну
  g: she
    ? { he: "она", his: "её", him: "ей", toHim: "к ней", self: "сама", must: "она должна" }
    : { he: "он", his: "его", him: "ему", toHim: "к нему", self: "сам", must: "он должен" },
  ge: she ? { he: "she", his: "her", him: "her" } : { he: "he", his: "his", him: "him" },
  meetNames: (o.meet_names ?? []).map(String), // как владелец подписан в Meet — это не собеседник
  role: need(o.role, "owner.role"),
  company: need(o.company, "owner.company"),
  participants:
    raw.participants ||
    (ru
      ? `${o.name} — ${o.role} ${o.company}. ${she ? "Её" : "Его"} реплики помечены «Я». Остальные — участники встречи.`
      : `${o.name} is ${o.role} at ${o.company}. ${she ? "Her" : "His"} lines are marked "Me". Everyone else is a meeting participant.`),
  agentName: raw.agent?.name || o.company,
  agentDir: need(path(raw.agent?.dir), "agent.dir"),
  maxAuto: Number(raw.agent?.max_auto_per_meeting ?? 12),
  agentAllow: raw.agent?.allow ?? [], // доп. права агенту, например "Bash(python3 scripts/kb.py:*)" — поиск по базе
  keyterms: raw.keyterms ?? [],
  cards: path(raw.cards),
  testAudio: path(raw.test_audio),
  // После встречи — передать стенограмму агенту в его базу: prompt, права allow, порог min_lines, auto, model.
  afterMeeting: raw.after_meeting?.prompt
    ? {
        prompt: raw.after_meeting.prompt,
        allow: raw.after_meeting.allow ?? [],
        minLines: Number(raw.after_meeting.min_lines ?? 20),
        auto: raw.after_meeting.auto !== false,
        model: raw.after_meeting.model ?? "sonnet",
      }
    : null,
  uiLanguage: raw.ui_language || null, // язык панели вместо языка браузера: "ru" или "en"
  extensionId: raw.extension_id || null, // ID плагина, если загружен не из extension/ этого проекта
  replay: raw.replay?.file ? { file: path(raw.replay.file), from: raw.replay.from ?? "0:00", to: raw.replay.to ?? "999:00" } : null,
};
