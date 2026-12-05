// Папки проектов на встрече: npm test запускает этот файл на образце profile.example.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { Projects } from "./projects.js";
import { MeetingContext, meetingEdge } from "./meeting.js";
import { profile, setActiveProject } from "./profile.js";
import { createPipeline } from "./pipeline.js";

// Папки проектов — только внутри дома: на время теста дом — временная папка.
async function withFakeHome(fn) {
  const home = process.env.HOME;
  const fake = mkdtempSync(`${tmpdir()}/home-`);
  process.env.HOME = fake;
  try {
    return await fn(fake);
  } finally {
    process.env.HOME = home;
  }
}

test("папки проектов: список запоминается; новая — только папка в доме; итоги — в проекте, в своей папке или нигде", () =>
  withFakeHome(async (home) => {
    mkdirSync(`${home}/projects/a`, { recursive: true });
    mkdirSync(`${home}/notes`);
    const file = `${home}/state/projects.json`;
    const s = new Projects(file);
    assert.deepEqual(s.list[0], { dir: profile.agentDir, name: "Acme", role: "CTO", notes: "docs/meetings", chosen: true }, "папка по умолчанию и её итоги — из профиля (agent.notes)");
    assert.deepEqual(s.initial(), [], "папки по умолчанию нет на диске — встреча начинается без проекта");
    assert.throws(() => s.add("/etc"), /домашней/);
    assert.throws(() => s.add(`${home}/nope`), /нет такой папки/);
    const a = s.add(`${home}/projects/a/`);
    assert.equal(a, `${home}/projects/a`);
    assert.equal(s.add(a), a, "та же папка второй раз в список не попадает");
    assert.equal(s.list.length, 2);
    assert.deepEqual([s.find(a).notes, s.find(a).chosen], [null, false], "новая папка: куда итоги — ещё не выбрано, пока не пишем");
    s.edit(a, { role: "Fractional CTO", name: "A Corp" });
    assert.equal(s.find(a).chosen, false, "роль — не выбор итогов");
    s.edit(a, { notes: "docs/meetings" });
    assert.equal(s.notesAbs(s.find(a)), `${home}/projects/a/docs/meetings`, "выбрал — в репозиторий проекта");
    assert.equal(s.find(a).chosen, true);
    s.edit(a, { notes: "~/notes" });
    assert.equal(s.notesAbs(s.find(a)), `${home}/notes`);
    s.edit(a, { notes: null });
    assert.equal(s.notesAbs(s.find(a)), null, "итоги не пишутся");
    assert.throws(() => s.edit(a, { notes: "../x" }), /так нельзя/);
    assert.throws(() => s.setNoneNotes("docs/meetings"), /так нельзя/, "у встречи без проекта — только папка целиком");
    s.setNoneNotes(`${home}/notes`);
    assert.throws(() => s.forget(profile.agentDir), /по умолчанию/);
    const again = new Projects(file);
    assert.deepEqual(again.find(a), { dir: a, name: "A Corp", role: "Fractional CTO", notes: null, chosen: true }, "перечитали с диска");
    assert.equal(again.notesAbs(null), `${home}/notes`);
    const v = again.view([a]);
    assert.equal(v.list.find((f) => f.dir === a).short, "~/projects/a");
    assert.equal(v.none.notesAbs, "~/notes");
    assert.deepEqual(v.selected, [a]);
    again.forget(a);
    assert.equal(new Projects(file).find(a), null);
  }));

test("встреча и папки: главная — рабочая, остальные — через --add-dir; смена — готовить заново; роль — из главной", () =>
  withFakeHome(async (home) => {
    mkdirSync(`${home}/a`);
    mkdirSync(`${home}/b`);
    const s = new Projects(null);
    const a = s.add(`${home}/a`);
    const b = s.add(`${home}/b`);
    s.edit(a, { name: "A Corp", role: "Fractional CTO", notes: "docs/meetings" });
    const m = new MeetingContext(mkdtempSync(`${home}/mc-`), s);
    assert.deepEqual(m.projects, [], "папки по умолчанию нет — без проекта");
    assert.equal(m.cwd(), m.dir, "без проекта агент работает в папке встречи");
    assert.match(m.brief(), /Папки проекта на этой встрече нет/);
    assert.equal(m.notesTarget().notes, null);
    Object.assign(m, { state: "ready", sessionId: "s1", questions: [{ question: "q", answer: "a", source: "x" }] });
    assert.equal(m.setProjects([a, b, "/etc", a]), true);
    assert.deepEqual(m.projects, [a, b], "чужие и повторы отброшены, порядок — как выбрал");
    assert.deepEqual([m.sessionId, m.state, m.questions], [null, "empty", []], "подготовка была про другие папки");
    assert.equal(m.cwd(), a);
    assert.deepEqual(m.agentArgs(), ["--add-dir", b]);
    assert.match(m.brief(), /главная — A Corp/);
    assert.deepEqual(m.notesTarget(), { notes: `${a}/docs/meetings`, cwd: a, project: "A Corp" });
    assert.equal(m.setProjects([a, b]), false, "то же самое — без сброса");
    m.setProjects([b]);
    assert.equal(m.notesTarget().notes, null, "у новой папки итоги не выбраны — не пишем");
    m.setProjects([a, b]);
    try {
      setActiveProject(m.main());
      assert.deepEqual([profile.role, profile.company, profile.agentName], ["Fractional CTO", "A Corp", "A Corp"]);
      setActiveProject(null);
      assert.deepEqual([profile.role, profile.company, profile.agentName], ["CTO", "Acme", "Агент"], "без проекта — роль из профиля");
    } finally {
      setActiveProject(undefined);
    }
    assert.equal(profile.agentName, "Acme");
  }));

test("новая встреча: папки, выбранные после прошлой встречи, остаются — даже без материалов; нетронутый контекст — с папки по умолчанию", () =>
  withFakeHome(async (home) => {
    mkdirSync(`${home}/a`);
    const s = new Projects(null);
    const a = s.add(`${home}/a`);
    const m = new MeetingContext(mkdtempSync(`${home}/mc-`), s);
    const lastLine = Date.now() - 60_000; // последняя реплика прошлой встречи
    assert.equal(m.carriesOver(lastLine), false, "не трогали — новая встреча с папки по умолчанию");
    m.setProjects([a]);
    assert.equal(m.state, "empty", "материалов нет, выбрана только папка");
    assert.equal(m.carriesOver(lastLine), true, "выбор папок после прошлой встречи — для этой встречи (живой случай 01.12: сбрасывался)");
    assert.equal(m.carriesOver(Date.now() + 1), false, "выбрано ещё во время прошлой встречи — новой не достаётся");
    const n = new MeetingContext(mkdtempSync(`${home}/mc-`), s);
    n.addNote("Встреча с Андреем про партнёрство");
    assert.equal(n.carriesOver(lastLine), true, "материалы — тоже");
    // Граница встречи — реплика или «Завершить»: место для итогов, выбранное после «Завершить», — для закрытой
    // встречи, следующей оно не достаётся.
    assert.ok(meetingEdge({ kind: "line" }) && meetingEdge({ kind: "ended" }), "реплика и «Завершить» — граница встречи");
    assert.ok(!meetingEdge({ kind: "card" }) && !meetingEdge({ kind: "filed" }), "подсказки и ход записи итогов — не граница");
  }));

test("ветка помнит папку: уточнение продолжает сессию там, где она шла, даже если папки встречи сменили", async () => {
  let cwd = "/p/a";
  const calls = [];
  const agent = {
    now: async (a) => (calls.push(["now", a.cwd]), { text: "Ответ: x", ms: 1, model: "sonnet", sessionId: "s1" }),
    followUp: async (a) => (calls.push(["followUp", a.cwd, a.sessionId]), { text: "Ответ: y", ms: 1, sessionId: "s1" }),
  };
  const meeting = { cards: () => ({}), agentArgs: () => [], brief: () => "", webDomains: () => [], cwd: () => cwd, topic: "" };
  const p = createPipeline({ cards: {}, broadcast: () => {}, log: () => {}, judge: async () => ({ route: "none", ms: 1, scores: {} }), agent, meeting: () => meeting });
  await p.askExplicit({ text: "Когда релиз?" });
  cwd = "/p/b";
  await p.onFollowUp(1, "а точнее?");
  assert.deepEqual(calls, [["now", "/p/a"], ["followUp", "/p/a", "s1"]]);
});
