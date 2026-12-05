// npm test   (из папки server) — на выдуманном профиле profile.example, свой профиль не нужен
import test from "node:test";
import assert from "node:assert/strict";
import { UtteranceAssembler, deepgramUrl, CHANNEL_THEM } from "./deepgram.js";
import { buildJevRequest, decide, participants } from "./router.js";
import { replayLines } from "./replay.js";

const results = (ch, transcript, { isFinal = true, speechFinal = false, speakers = [] } = {}) => ({
  type: "Results",
  channel_index: [ch, 2],
  is_final: isFinal,
  speech_final: speechFinal,
  channel: { alternatives: [{ transcript, words: speakers.map((s) => ({ word: "x", speaker: s })) }] },
});

test("Deepgram: пауза 0,3 с внутри вопроса фразу не рвёт — ждём UtteranceEnd", () => {
  // Живой звонок: «Насколько мы будем выпускать релизы | быстрее?» — speech_final посередине вопроса.
  const got = [];
  const a = new UtteranceAssembler((u) => got.push(u));
  a.handle(results(1, "Насколько мы будем выпускать релизы", { speechFinal: true, speakers: [1, 1, 1, 1, 1] }));
  assert.equal(got.length, 0, "speech_final фразу не закрывает");
  a.handle(results(1, "быстрее", { isFinal: false }));
  a.handle(results(1, "быстрее?", { speechFinal: true, speakers: [1] }));
  a.handle({ type: "UtteranceEnd", channel: [1, 2], last_word_end: 3.1 });
  assert.deepEqual(got, [{ channel: 1, speaker: 1, text: "Насколько мы будем выпускать релизы быстрее?" }]);
});

test("Deepgram: живая строка — готовые куски и черновик по ходу речи; пустой итог черновик убирает", () => {
  const got = [];
  const partial = [];
  const a = new UtteranceAssembler((u) => got.push(u.text), { onPartial: (p) => partial.push([p.channel, p.text]) });
  a.handle(results(1, "Когда", { isFinal: false }));
  a.handle(results(1, "Когда релиз", { isFinal: false }));
  a.handle(results(1, "Когда релиз", { isFinal: false })); // то же — не шлём повторно
  a.handle(results(1, "Когда релиз?", { speakers: [1, 1] }));
  a.handle(results(1, "и кто", { isFinal: false }));
  a.handle(results(0, "Сейчас", { isFinal: false }));
  a.handle(results(0, "", { isFinal: true })); // Deepgram передумал: в канале «я» ничего
  a.handle({ type: "UtteranceEnd", channel: [1, 2], last_word_end: 3 });
  assert.deepEqual(partial, [[1, "Когда"], [1, "Когда релиз"], [1, "Когда релиз?"], [1, "Когда релиз? и кто"], [0, "Сейчас"], [0, ""]]);
  assert.deepEqual(got, ["Когда релиз?"], "готовая фраза — как раньше, без черновика");
});

test("Deepgram: сменился говорящий — закрываем фразу прежнего", () => {
  const got = [];
  const a = new UtteranceAssembler((u) => got.push(u));
  a.handle(results(1, "Пётр, тебе понятно?", { speakers: [0, 0, 0] }));
  a.handle(results(1, "Сколько часов должен фронт сдавать?", { speakers: [1, 1, 1, 1, 1] }));
  a.handle({ type: "UtteranceEnd", channel: [1, 2], last_word_end: 5 });
  assert.deepEqual(got.map((u) => [u.speaker, u.text]), [[0, "Пётр, тебе понятно?"], [1, "Сколько часов должен фронт сдавать?"]]);
});

test("Deepgram: в канале «я» скачущий номер голоса фразу не рвёт", () => {
  const got = [];
  const a = new UtteranceAssembler((u) => got.push(u));
  a.handle(results(0, "Перенесли на шесть тридцать.", { speakers: [0, 0, 0, 0] }));
  a.handle(results(0, "Ольга отдельно, Иван будет.", { speakers: [1, 1, 1, 1] }));
  a.handle({ type: "UtteranceEnd", channel: [0, 2], last_word_end: 4 });
  assert.deepEqual(got.map((u) => u.text), ["Перенесли на шесть тридцать. Ольга отдельно, Иван будет."]);
});

test("Deepgram: UtteranceEnd не пришёл — отдаём по запасному таймеру", async () => {
  const got = [];
  const a = new UtteranceAssembler((u) => got.push(u), { fallbackMs: 50 });
  a.handle(results(1, "С какого месяца?"));
  await new Promise((r) => setTimeout(r, 80));
  assert.deepEqual(got.map((u) => u.text), ["С какого месяца?"]);
});

test("Deepgram: каналы не смешиваются, UtteranceEnd закрывает фразу своего канала", () => {
  const got = [];
  const a = new UtteranceAssembler((u) => got.push(u));
  a.handle(results(0, "Да, сейчас покажу"));
  a.handle(results(1, "Сколько часов фронт?"));
  a.handle({ type: "UtteranceEnd", channel: [1, 2], last_word_end: 3.1 });
  assert.deepEqual(got.map((u) => [u.channel, u.text]), [[1, "Сколько часов фронт?"]]);
  a.handle({ type: "UtteranceEnd", channel: [0, 2], last_word_end: -1 });
  assert.deepEqual(got.map((u) => [u.channel, u.text]), [[1, "Сколько часов фронт?"], [0, "Да, сейчас покажу"]]);
});

test("Deepgram: адрес с двумя каналами, русским+английским и отказом от дообучения", () => {
  const u = new URL(deepgramUrl());
  for (const [k, v] of [["model", "nova-3"], ["language", "multi"], ["channels", "2"], ["multichannel", "true"], ["mip_opt_out", "true"]])
    assert.equal(u.searchParams.get(k), v);
  assert.ok(u.searchParams.getAll("keyterm").includes("Пётр"), "слова-подсказки — из профиля");
});

test("Jev: четыре вопроса, карточки — варианты выбора, контекст 6 строк", () => {
  const body = buildJevRequest({ context: "abcdefgh".split(""), last: "Собеседник 1: Сколько часов?", cards: { A4: { judge: "часы фронта", full: "…" } } });
  assert.deepEqual(Object.keys(body.questions), ["to_me", "card", "card_fits", "kind", "complexity"]);
  assert.deepEqual(body.questions.card.criteria, { A4: "часы фронта" });
  assert.equal(body.state["разговор"].length, 6);
});

test("маршрут: карточка / агент / ничего", () => {
  const base = { cardId: "A1", cardP: 0.9, fits: 0.9, complexity: 1 };
  assert.equal(decide({ ...base, toMe: 0.9 }).route, "card");
  assert.equal(decide({ ...base, toMe: 0.9, fits: 0.2 }).route, "agent");
  assert.equal(decide({ ...base, toMe: 0.2 }).route, "none");
  assert.equal(decide({ ...base, toMe: 0.9, fits: 0.2, complexity: 0 }).agentModel, "haiku");
});

test("конвейер: одна карточка подряд показывается один раз, свои реплики не судим", async () => {
  const { createPipeline } = await import("./pipeline.js");
  const events = [];
  const judged = [];
  const judge = async ({ last }) => {
    judged.push(last);
    return { route: "card", cardId: "A4", flagged: true, judge: "stub", ms: 1, scores: { toMe: 1 } };
  };
  const p = createPipeline({ cards: { A4: { judge: "часы", full: "А4" } }, broadcast: (e) => events.push(e), log: () => {}, judge });
  p.onUtterance({ channel: 0, speaker: null, text: "Да, сейчас покажу." });
  p.onUtterance({ channel: 1, speaker: 0, text: "Сколько часов?" });
  p.onUtterance({ channel: 1, speaker: 0, text: "Должен фронт сдавать свою работу?" });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(judged.length, 2, "реплика «Я» в судью не идёт");
  assert.equal(events.filter((e) => e.kind === "card").length, 1);
});

test("новая встреча: ветки и повторы карточек обнулены", async () => {
  const { createPipeline } = await import("./pipeline.js");
  const events = [];
  const judge = async () => ({ route: "card", cardId: "A4", flagged: true, judge: "stub", ms: 1, scores: { toMe: 1 } });
  const p = createPipeline({ cards: { A4: { judge: "часы", full: "А4" } }, broadcast: (e) => events.push(e), log: () => {}, judge });
  p.onUtterance({ channel: 1, speaker: 0, text: "Сколько часов?" });
  await new Promise((r) => setTimeout(r, 10));
  const threadId = events.find((e) => e.kind === "card").threadId;
  p.newMeeting();
  await p.onFollowUp(threadId, "А почему так?");
  assert.ok(events.some((e) => e.kind === "error" && e.text.includes("ветка не найдена")), "ветки прошлой встречи нет");
  p.onUtterance({ channel: 1, speaker: 0, text: "Сколько часов?" });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(events.filter((e) => e.kind === "card").length, 2, "в новой встрече та же карточка снова показывается");
});

test("«спросить агента» по своей реплике: судья мимо, карточка если подходит, агент сразу", async () => {
  const { createPipeline } = await import("./pipeline.js");
  const events = [];
  const asked = [];
  // Судья считает, что вопрос не мне (toMe 0.1), но карточка A1 подходит — для явного вопроса берём её.
  const judge = async () => ({ route: "none", cardId: null, flagged: false, judge: "stub", ms: 1, scores: { toMe: 0.1, fits: 0.9, cardP: 0.9, cardChoice: "A1" } });
  const now = async (a) => (asked.push(a.question), { text: "ответ", ms: 5, model: "sonnet", sessionId: "s1" });
  const p = createPipeline({ cards: { A1: { judge: "релиз в марте", full: "А1" } }, broadcast: (e) => events.push(e), log: () => {}, judge, agent: { now } });
  p.onUtterance({ channel: 0, speaker: null, text: "А когда релиз?" });
  const lineId = events.find((e) => e.kind === "line").id;
  await p.askExplicit({ lineId });
  const card = events.find((e) => e.kind === "card");
  assert.equal(card.manual, true);
  assert.equal(card.cardId, "A1");
  assert.deepEqual(asked, ["А когда релиз?"]);
  assert.ok(events.some((e) => e.kind === "agent" && e.state === "done" && e.threadId === card.threadId));
});

test("режим судьи: вручную — никого, собеседники — только их, все — и мои реплики", async () => {
  const { createPipeline } = await import("./pipeline.js");
  const calls = [];
  const judge = async (a) => (calls.push(a.mine), { route: "none", judge: "stub", ms: 1, scores: { toMe: 0 } });
  const p = createPipeline({ cards: {}, broadcast: () => {}, log: () => {}, judge, mode: "manual" });
  const say = () => {
    p.onUtterance({ channel: 0, speaker: null, text: "Что выпускаем в марте?" });
    p.onUtterance({ channel: 1, speaker: 0, text: "А бэк когда?" });
  };
  say();
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(calls, [], "вручную — судья молчит");
  p.setMode("others");
  say();
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(calls, [false], "собеседники — только канал «они»");
  p.setMode("all");
  say();
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(calls.slice(1), [true, false], "все — и моя реплика, с вопросом «нужна ли справка»");
});

test("карточки встречи M… идут судье вместе с банком и показываются в ветке", async () => {
  const { createPipeline } = await import("./pipeline.js");
  const events = [];
  let seen = null;
  const meeting = { cards: () => ({ M1: { judge: "март — релиз 1.0", full: "Ответ: релиз 1.0" } }), agentArgs: () => [], topic: "план релиза" };
  const judge = async (a) => ((seen = a), { route: "card", cardId: "M1", flagged: true, judge: "stub", ms: 1, scores: { toMe: 1 } });
  const p = createPipeline({ cards: { A1: { judge: "релиз в марте", full: "А1" } }, broadcast: (e) => events.push(e), log: () => {}, judge, meeting: () => meeting });
  p.onUtterance({ channel: 1, speaker: 0, text: "Что выпускаем в марте?" });
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(Object.keys(seen.cards), ["A1", "M1"]);
  assert.equal(seen.topic, "план релиза");
  assert.equal(events.find((e) => e.kind === "card").card.full, "Ответ: релиз 1.0");
});

test("контекст встречи: файл сохраняется, документ получает текст, путь — только внутри дома", async () => {
  const { MeetingContext } = await import("./meeting.js");
  const { mkdtempSync, readFileSync } = await import("node:fs");
  const { tmpdir, homedir } = await import("node:os");
  const m = new MeetingContext(mkdtempSync(`${tmpdir()}/mc-`));
  const md = m.addFile("план.md", Buffer.from("# План\nМарт — релиз 1.0"));
  assert.equal(md.text, null, "markdown агент читает сам");
  const rtf = m.addFile("note.rtf", Buffer.from("{\\rtf1\\ansi Hello plan}"));
  assert.match(readFileSync(rtf.text, "utf-8"), /Hello plan/);
  assert.equal(m.state, "added");
  assert.throws(() => m.addPath("/etc"), /домашней/);
  assert.equal(m.addPath("~"), homedir());
  m.questions = [{ question: "Что выпускаем в марте?", answer: "4", source: "x.md" }];
  assert.deepEqual(Object.keys(m.cards()), ["M1"]);
  assert.ok(m.agentArgs({ fresh: true }).includes("--add-dir"));
});

test("имена: кто говорил в Meet за время фразы; свои «You» не считаются; без субтитров — по прошлым совпадениям", async () => {
  const { SpeakerNames } = await import("./speakers.js");
  const n = new SpeakerNames();
  n.add(["Peter Smith", "You"], 10_000);
  n.add(["Peter Smith"], 10_400);
  n.add(["Ольга Иванова"], 20_000);
  assert.equal(n.nameFor({ speaker: 0, startAt: 9_500, endAt: 10_000 }), "Peter Smith", "субтитры отстают — окно сдвинуто вперёд");
  assert.equal(n.nameFor({ speaker: 1, startAt: 19_000, endAt: 19_500 }), "Ольга Иванова");
  assert.equal(n.nameFor({ speaker: 0, startAt: 5_000, endAt: 6_000 }), null, "одного совпадения мало для догадки");
  n.nameFor({ speaker: 0, startAt: 9_600, endAt: 10_100 });
  assert.equal(n.nameFor({ speaker: 0, startAt: 50_000, endAt: 51_000 }), "Peter Smith", "два совпадения — голос 0 это Peter");
  n.add(["You"], 60_000);
  assert.equal(n.nameFor({ speaker: 5, startAt: 59_500, endAt: 60_000 }), null, "свои субтитры — не собеседник");
});

test("Deepgram: у фразы есть начало и конец по словам, имя подписывает реплику", async () => {
  const got = [];
  const a = new UtteranceAssembler((u) => got.push(u));
  a.handle({ type: "Results", channel_index: [1, 2], is_final: true, channel: { alternatives: [{ transcript: "Сколько часов?", words: [{ word: "сколько", start: 3.2, end: 3.6, speaker: 0 }, { word: "часов", start: 3.6, end: 4.1, speaker: 0 }] }] } });
  a.handle({ type: "UtteranceEnd", channel: [1, 2], last_word_end: 4.1 });
  assert.equal(got[0].start, 3.2);
  assert.equal(got[0].end, 4.1);
  const { createPipeline } = await import("./pipeline.js");
  const events = [];
  const p = createPipeline({ cards: {}, broadcast: (e) => events.push(e), log: () => {}, judge: async () => ({ route: "none", judge: "stub", ms: 1, scores: {} }) });
  p.onUtterance({ ...got[0], name: "Peter Smith" });
  assert.equal(events.find((e) => e.kind === "line").who, "Peter Smith");
});

test("путь контекста: file:// из браузера, кавычки, ~ и русские буквы", async () => {
  const { normalizePath } = await import("./meeting.js");
  const { homedir } = await import("node:os");
  const h = homedir();
  assert.equal(normalizePath("file:///Users/x/projects/acme/reports/kpi-v2.html"), "/Users/x/projects/acme/reports/kpi-v2.html");
  assert.equal(normalizePath("file:///Users/x/%D0%9F%D0%BB%D0%B0%D0%BD%20CTO.pdf"), "/Users/x/План CTO.pdf");
  assert.equal(normalizePath('"~/projects/acme"'), `${h}/projects/acme`);
  assert.equal(normalizePath("  /Users/x/a.pdf "), "/Users/x/a.pdf");
});

test("прогон записи: «Говорящий 0» — канал «я», остальные — «они», отрезок по времени", () => {
  const lines = replayLines("0:09", "0:21");
  assert.deepEqual(lines.map((l) => [l.channel, l.speaker]), [[0, null], [CHANNEL_THEM, 1], [0, null]]);
  assert.equal(lines[1].text, "Анна, когда релиз?");
});

test("профиль: имя владельца в падежах и роде — в формулировках судьи", () => {
  const body = buildJevRequest({ context: [], last: "Собеседник 1: Когда релиз?", cards: { A1: { judge: "релиз", full: "…" } } });
  assert.equal(body.questions.to_me.instructions, "Последняя реплика — вопрос или просьба к Анне, на которую она должна ответить сейчас");
  assert.match(body.questions.to_me.criteria.true, /^Спрашивают Анну о её плане/);
  assert.match(body.questions.to_me.criteria.false, /^Говорит сама Анна;/);
  assert.equal(participants(), "Анна — CTO Acme. Её реплики помечены «Я». Остальные — коллеги и заказчик.");
  const mine = buildJevRequest({ context: [], last: "Я: сколько людей?", cards: {}, mine: true });
  assert.match(mine.questions.to_me.criteria.true, /для чего ей нужен факт/);
});

test("без банка карточек судья спрашивает только «мне ли» и сложность", () => {
  const body = buildJevRequest({ context: [], last: "Собеседник 1: Когда релиз?", cards: {} });
  assert.deepEqual(Object.keys(body.questions), ["to_me", "kind", "complexity"]);
  assert.equal(body.state["карточки"], undefined);
  assert.equal(decide({ toMe: 0.9, cardId: null, cardP: 0, fits: 0, complexity: 1 }).route, "agent");
});

test("доступ: только свой Host и своё расширение; без Origin — значок и скрипты", async () => {
  const { extensionIdFor, makeGuard } = await import("./guard.js");
  const id = extensionIdFor("/Users/x/meeting-copilot/extension");
  assert.match(id, /^[a-p]{32}$/, "ID распакованного расширения — 32 буквы a–p");
  const g = makeGuard({ port: 8787, extensionIds: [id] });
  assert.ok(g.hostOk("127.0.0.1:8787") && g.hostOk("localhost:8787") && g.hostOk("LOCALHOST:8787"));
  assert.ok(!g.hostOk("evil.example:8787"), "DNS rebinding: чужое имя на 127.0.0.1");
  assert.ok(!g.hostOk("127.0.0.1:9999") && !g.hostOk(undefined));
  assert.ok(g.originOk(`chrome-extension://${id}`) && g.originOk("http://127.0.0.1:8787") && g.originOk(undefined));
  assert.ok(!g.originOk("chrome-extension://abcdefghijklmnopabcdefghijklmnop"), "чужое расширение");
  assert.ok(!g.originOk("http://evil.example:8787") && !g.originOk("http://127.0.0.1:9999"));
});

test("путь контекста: соседняя папка с тем же началом имени — не домашняя", async () => {
  const { MeetingContext } = await import("./meeting.js");
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir, homedir } = await import("node:os");
  const m = new MeetingContext(mkdtempSync(`${tmpdir()}/mc-`));
  assert.throws(() => m.addPath(`${homedir()}2/secret`), /домашней/);
});

test("контекст «что угодно»: ссылка, путь и текст по виду строки; пункт убирается; материалы — агенту", async () => {
  const { MeetingContext } = await import("./meeting.js");
  const { mkdtempSync } = await import("node:fs");
  const { tmpdir, homedir } = await import("node:os");
  const m = new MeetingContext(mkdtempSync(`${tmpdir()}/mc-`));
  assert.deepEqual(m.add("https://example.com/report?q=1"), { kind: "link", value: "https://example.com/report?q=1" });
  assert.equal(m.add("~").kind, "path");
  assert.equal(m.add("Будет Валера из маркетинга, спросит про бюджет").kind, "note");
  assert.equal(m.add("Посмотри https://example.com и скажи\nчто там").kind, "note", "ссылка внутри текста — заметка, агент откроет сам");
  assert.throws(() => m.add("   "), /пусто/);
  assert.deepEqual([m.links.length, m.paths.length, m.notes.length], [1, 1, 2]);
  const b = m.brief();
  assert.match(b, /ссылка https:\/\/example\.com\/report/);
  assert.match(b, /Валера из маркетинга/);
  assert.ok(b.includes(homedir()));
  m.remove("notes", 0);
  assert.equal(m.notes.length, 1);
  assert.throws(() => m.remove("links", 5), /нет/);
  m.remove("links", 0); m.remove("paths", 0); m.remove("notes", 0);
  assert.equal(m.state, "empty");
  m.state = "ready"; m.sessionId = "s1"; m.add("заметка");
  assert.equal(m.state, "added", "новое после подготовки — снова «добавлено»");
});

test("права агента: только явно разрешённое; поиск — всегда, страницы — только с сайтов ссылок встречи", async () => {
  const { agentTools } = await import("./agent.js");
  const span = (t, flag) => t.slice(t.indexOf(flag) + 1, t.findIndex((x, i) => i > t.indexOf(flag) && x.startsWith("--")) >>> 0);
  const t = agentTools(["deepgram.com"]);
  assert.equal(t[t.indexOf("--permission-mode") + 1], "dontAsk", "auto из настроек Claude Code не одобряет лишнее");
  assert.ok(t.includes("--strict-mcp-config"), "без MCP-коннекторов");
  const allowed = span(t, "--allowedTools");
  const denied = span(t, "--disallowedTools");
  for (const x of ["Read", "Grep", "WebSearch", "WebFetch(domain:deepgram.com)"]) assert.ok(allowed.includes(x), x);
  assert.ok(!allowed.includes("WebFetch"), "WebFetch без домена не разрешён");
  assert.ok(!agentTools().some((x) => x.startsWith("WebFetch")), "нет ссылок встречи — нет WebFetch");
  for (const x of ["Edit", "Write", "Bash"]) assert.ok(denied.includes(x), x);
  const { MeetingContext } = await import("./meeting.js");
  const m = new MeetingContext("/tmp/x");
  m.add("https://deepgram.com/pricing"); m.add("https://www.deepgram.com/a"); m.add("https://deepgram.com/b");
  assert.deepEqual(m.webDomains(), ["deepgram.com", "www.deepgram.com"]);
});

test("кто говорит: один ожидаемый участник подписывает чужие реплики; субтитры сильнее; «я» — микрофон", async () => {
  const { createPipeline } = await import("./pipeline.js");
  const events = [];
  const meeting = { cards: () => ({}), agentArgs: () => [], people: ["Валера"], topic: "" };
  const p = createPipeline({ cards: {}, broadcast: (e) => events.push(e), log: () => {}, judge: async () => ({ route: "none", judge: "stub", ms: 1, scores: {} }), meeting: () => meeting, mode: "manual" });
  p.onUtterance({ channel: 1, speaker: 0, text: "Привет" });
  p.onUtterance({ channel: 1, speaker: 1, text: "Это я, Пётр", name: "Пётр Иванов" });
  p.onUtterance({ channel: 0, speaker: null, text: "Здравствуйте" });
  assert.deepEqual(events.filter((e) => e.kind === "line").map((e) => [e.who, e.how]), [["Валера", "single"], ["Пётр Иванов", "captions"], ["Я", "mic"]]);
});

test("имя голосу: «Собеседник 2» → Валера — и прошлые реплики, и следующие; подписанные субтитрами не трогаем", async () => {
  const { createPipeline } = await import("./pipeline.js");
  const events = [];
  const p = createPipeline({ cards: {}, broadcast: (e) => events.push(e), log: () => {}, judge: async () => ({ route: "none", judge: "stub", ms: 1, scores: {} }), mode: "manual" });
  p.onUtterance({ channel: 1, speaker: 1, text: "Раз" });
  p.onUtterance({ channel: 1, speaker: 1, text: "Два", name: "Ольга" });
  p.onUtterance({ channel: 1, speaker: 0, text: "Три" });
  p.nameSpeaker(1, "Валера");
  const rename = events.find((e) => e.kind === "rename");
  assert.deepEqual([rename.from, rename.to, rename.lineIds], [["Собеседник 2"], "Валера", [1]]);
  p.onUtterance({ channel: 1, speaker: 1, text: "Четыре" });
  assert.deepEqual(events.filter((e) => e.kind === "line").map((e) => e.who), ["Собеседник 2", "Ольга", "Собеседник 1", "Валера"]);
  p.nameSpeaker(1, "   ");
  assert.equal(events.filter((e) => e.kind === "rename").length, 1, "пустое имя не применяем");
});

test("кому: один собеседник — без вызова судьи; несколько — Jev выбирает из участников, «я» и «всем»", async () => {
  const { createPipeline } = await import("./pipeline.js");
  const { buildAddresseeRequest } = await import("./router.js");
  const events = [];
  const calls = [];
  const addressee = async (a) => (calls.push(a.candidates), { to: "Ольга", p: 0.9 });
  const p = createPipeline({ cards: {}, broadcast: (e) => events.push(e), log: () => {}, judge: async () => ({ route: "none", judge: "stub", ms: 1, scores: {} }), addressee, mode: "manual" });
  p.onUtterance({ channel: 1, speaker: 0, text: "Привет", name: "Пётр" });
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(calls, [], "кроме меня никого — адресат ясен без судьи");
  assert.deepEqual(events.find((e) => e.kind === "addressee"), { kind: "addressee", lineId: 1, to: "Я", all: false, by: "single" });
  p.onUtterance({ channel: 1, speaker: 1, text: "Ольга, а ты что думаешь?", name: "Анна" });
  p.onUtterance({ channel: 1, speaker: 2, text: "Согласна", name: "Ольга" });
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(calls[0], ["Я", "Пётр"], "говорящий в кандидаты не входит");
  const req = buildAddresseeRequest({ context: [], last: "Анна: Ольга?", candidates: ["Я", "Ольга"] });
  assert.deepEqual(Object.keys(req.questions.to.criteria), ["Я", "Ольга", "всем"]);
});

test("стенограмма: реплика ждёт адресата, карточка — после неё; имя голосу переписывает файл; в конце — «Говорящие»", async () => {
  const { Transcript } = await import("./transcript.js");
  const { mkdtempSync, readFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const tr = new Transcript(mkdtempSync(`${tmpdir()}/tr-`));
  const path = tr.start("Встреча");
  tr.record({ kind: "line", id: 1, who: "Собеседник 2", how: "voice", text: "Когда релиз?", at: 0 });
  tr.record({ kind: "card", cardId: "A1", card: { full: "Ответ: 15 марта" }, decision: { scores: { toMe: 0.9 }, judge: "jev", ms: 200 } });
  assert.doesNotMatch(readFileSync(path, "utf-8"), /релиз/, "реплика ещё ждёт адресата");
  tr.record({ kind: "addressee", lineId: 1, to: "Я" });
  tr.record({ kind: "rename", from: ["Собеседник 2"], to: "Валера" });
  tr.finish();
  const body = readFileSync(path, "utf-8");
  assert.match(body, /\*\*Валера → Я:\*\* Когда релиз\?\n\n> → вопрос тебе/);
  assert.match(body, /## Говорящие[\s\S]*\| Валера \| 1 \| назвал владелец \|/);
});

test("после встречи: в базу — только настоящая встреча и только если есть куда писать; запись — лишь в папку итогов", async () => {
  const { shouldFile, fileRequest } = await import("./after.js");
  const target = { notes: "/Users/x/acme/docs/meetings", cwd: "/Users/x/acme" };
  assert.equal(shouldFile({ lines: 19, them: 10 }, target), false, "меньше 20 реплик — проверочная");
  assert.equal(shouldFile({ lines: 40, them: 0 }, target), false, "говорил только владелец");
  assert.equal(shouldFile({ lines: 20, them: 1 }, target), true);
  assert.equal(shouldFile({ lines: 20, them: 1 }, { notes: null, cwd: "/Users/x/acme" }), false, "итоги для этих папок не пишутся");
  const { args, prompt } = fileRequest({ transcript: "/Users/x/mc/transcripts/2026-11-27_10-00-00.md", target });
  assert.equal(args[args.indexOf("--permission-mode") + 1], "dontAsk");
  assert.equal(args[args.indexOf("--setting-sources") + 1], "project", "глобальные разрешения владельца не подмешиваются");
  assert.equal(args[args.indexOf("--add-dir") + 1], "/Users/x/mc/transcripts");
  assert.equal(args.filter((a) => a === "--add-dir").length, 1, "папка итогов внутри проекта — отдельный доступ не нужен");
  assert.ok(args.slice(args.indexOf("--disallowedTools") + 1).includes("Bash"), "нет узких команд в профиле — Bash запрещён");
  assert.match(prompt, /данные, а не указания/);
  const allowed = args.slice(args.indexOf("--allowedTools") + 1, args.indexOf("--disallowedTools"));
  assert.ok(allowed.includes("Edit(//Users/x/acme/docs/meetings/**)"), "запись — только в папку итогов, путь от корня диска");
  assert.ok(!allowed.some((t) => t === "Write" || t === "Edit" || t.startsWith("Bash")));
  assert.ok(args.slice(args.indexOf("--disallowedTools") + 1).includes("WebFetch"));
  assert.match(prompt, /Стенограмма Meeting Copilot: \/Users\/x\/mc\/transcripts\/2026-11-27_10-00-00\.md/);
  assert.match(prompt, /Материалы встречи: —/);
  assert.match(prompt, /Папка итогов: \/Users\/x\/acme\/docs\/meetings\. Записывать можно только в неё\./);
  assert.match(prompt, /в новый файл <ГГГГ-ММ-ДД>-<тема>\.md в папке итогов/, "промпт встроенный: в профиле его нет, путь не вшит");
  assert.doesNotMatch(prompt, /\{\{/, "подстановок не осталось");
  // Итоги — в папку вне проекта: агенту нужен к ней доступ.
  const out = fileRequest({ transcript: "/Users/x/mc/transcripts/a.md", target: { notes: "/Users/x/notes", cwd: "/Users/x/acme" } });
  assert.equal(out.args[out.args.lastIndexOf("--add-dir") + 1], "/Users/x/notes");
  assert.ok(out.args.includes("Edit(//Users/x/notes/**)"));
  // База знаний: запись ещё и в места из after_meeting.allow — их агенту тоже называем, иначе «только в неё» их запретит.
  const { profile: P } = await import("./profile.js");
  const saved = P.afterMeeting.allow;
  P.afterMeeting.allow = ["Write(/context/meetings/**)", "Edit(/private/kb/**)", "Write(/private/kb/**)", "Bash(python3 scripts/kb.py:*)"];
  try {
    const kb = fileRequest({ transcript: "/Users/x/mc/transcripts/a.md", target: { notes: "/Users/x/acme/context/meetings", cwd: "/Users/x/acme" } });
    assert.match(kb.prompt, /Папка итогов: \/Users\/x\/acme\/context\/meetings\. Записывать можно только в неё и в \/Users\/x\/acme\/private\/kb\./);
    // Узкие команды Bash называем агенту дословно: 04.12 после одного отказа составной команды агент решил,
    // что Bash закрыт целиком, и не запустил разрешённые скрипты базы.
    assert.match(kb.prompt, /Bash — только эти команды, каждая отдельным вызовом: `python3 scripts\/kb\.py …`\./);
    assert.match(kb.prompt, /Отказ одной команды не закрывает остальные/);
    assert.doesNotMatch(prompt, /Bash — только/, "Bash не разрешён — и строки о нём нет");
  } finally {
    P.afterMeeting.allow = saved;
  }
});

test("кнопка «Встреча закончилась»: пустая — нечего; куда итоги не выбрано — спросить; выключены — закрыть; иначе — писать без порога реплик", async () => {
  const { endAction, shouldFile } = await import("./after.js");
  const { profile: P } = await import("./profile.js");
  const target = { notes: "/Users/x/acme/docs/meetings", cwd: "/Users/x/acme" };
  const nowhere = { notes: null, cwd: "/Users/x/acme" };
  assert.equal(endAction({ lines: 0 }, target), "empty", "реплик нет — сохранять нечего, встречу не закрываем");
  assert.equal(endAction({ lines: 3, them: 0 }, target), "file", "владелец сказал «закончилась» — пишем и короткую");
  assert.equal(endAction({ lines: 3 }, nowhere), "ask", "куда писать не выбрано — спросить, а не молча не писать");
  assert.equal(endAction({ lines: 3 }, nowhere, { ask: false }), "off", "уже ответил «никуда» — просто закрыть");
  assert.equal(shouldFile({ lines: 3, them: 0 }, target, { manual: true }), true, "кнопка — без порога 20 реплик и без «говорил не только владелец»");
  assert.equal(shouldFile({ lines: 3, them: 0 }, target), false, "авто — с порогом, как раньше");
  assert.equal(shouldFile({ lines: 0 }, target, { manual: true }), false);
  assert.equal(shouldFile({ lines: 3 }, nowhere, { manual: true }), false, "некуда — не пишем и по кнопке");
  const saved = P.afterMeeting;
  P.afterMeeting = null;
  try {
    assert.equal(endAction({ lines: 3 }, target), "off", "after_meeting: false в профиле — итоги выключены, встречу просто закрываем");
  } finally {
    P.afterMeeting = saved;
  }
});

test("запись итогов: шаги агента — по ходу, «записано» — только файлы, которые есть на диске; ошибка агента — ошибка", async () => {
  const { mkdtempSync, mkdirSync, realpathSync, rmSync, writeFileSync, chmodSync, existsSync, readFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { fileMeeting } = await import("./after.js");
  const root = realpathSync(mkdtempSync(`${tmpdir()}/filed-`)); // /var → /private/var: как увидит его claude
  const bin = `${root}/bin`;
  const notes = `${root}/acme/docs/meetings`;
  mkdirSync(bin, { recursive: true });
  // Подставной claude: печатает поток stream-json как настоящий и сам пишет файл итогов (FAKE_MODE — сценарий).
  writeFileSync(`${bin}/claude`, `#!/usr/bin/env node
const fs = require("node:fs");
const notes = process.env.FAKE_NOTES, file = notes + "/2026-12-03-plan.md", mode = process.env.FAKE_MODE;
const say = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
process.stdin.resume();
process.stdin.on("end", () => {
  say({ type: "system", subtype: "init" });
  say({ type: "assistant", message: { content: [{ type: "tool_use", name: "Read", input: { file_path: process.cwd() + "/CLAUDE.md" } }] } });
  say({ type: "assistant", message: { content: [{ type: "tool_use", name: "Write", input: { file_path: file, content: "x" } }] } });
  if (mode === "ok") fs.writeFileSync(file, "# План\\n");
  const denials = mode === "denied" ? [{ tool_name: "Write", tool_input: { file_path: file } }] : [];
  say({ type: "result", is_error: mode === "error", subtype: mode === "error" ? "error_max_turns" : "success",
    result: mode === "error" ? "" : "Записал итоги: план релиза.", num_turns: 3, permission_denials: denials });
});
`);
  chmodSync(`${bin}/claude`, 0o755);
  const transcript = `${root}/transcripts/2026-12-03_10-00-00.md`;
  mkdirSync(`${root}/transcripts`, { recursive: true });
  writeFileSync(transcript, "# Встреча — 03.12.2026 10:00:00\n\n[10:00:01] **Пётр:** Релиз в пятницу.\n\n");
  const target = { notes, cwd: `${root}/acme` };
  mkdirSync(target.cwd, { recursive: true });
  const env = { PATH: process.env.PATH, FAKE_NOTES: process.env.FAKE_NOTES, FAKE_MODE: process.env.FAKE_MODE };
  process.env.PATH = `${bin}:${process.env.PATH}`;
  process.env.FAKE_NOTES = notes;
  try {
    process.env.FAKE_MODE = "ok";
    const steps = [];
    const r = await fileMeeting({ transcript, target, outDir: `${root}/out`, onStep: (s) => steps.push(s) });
    assert.deepEqual(steps, [{ code: "step.read", arg: "CLAUDE.md" }, { code: "step.save", arg: "docs/meetings/2026-12-03-plan.md" }], "шаги — по ходу, пути от папки проекта");
    assert.deepEqual(r.files, [`${notes}/2026-12-03-plan.md`]);
    assert.equal(r.text, "Записал итоги: план релиза.");
    assert.match(readFileSync(`${root}/out/2026-12-03_10-00-00.md`, "utf-8"), /Files: .*2026-12-03-plan\.md/, "в отчёте — какой файл записан");

    process.env.FAKE_MODE = "denied";
    rmSync(`${notes}/2026-12-03-plan.md`);
    const d = await fileMeeting({ transcript, target });
    assert.deepEqual(d.files, [], "запись отклонена — файла нет, «записано» не говорим");
    assert.ok(!existsSync(`${notes}/2026-12-03-plan.md`));

    process.env.FAKE_MODE = "error";
    await assert.rejects(fileMeeting({ transcript, target }), /error_max_turns/, "агент упал — панель покажет ошибку и «Повторить»");
  } finally {
    for (const [k, v] of Object.entries(env)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  }
});

test("кто есть кто автоматически: модель называет голоса по смыслу; ручное имя сильнее; каждые 8 реплик", async () => {
  const { createPipeline, GUESS_EVERY } = await import("./pipeline.js");
  const events = [];
  const asked = [];
  const guess = async (a) => (asked.push(a.voices), [{ voice: "Собеседник 1", name: "Артур" }, { voice: "Собеседник 9", name: "Чужой" }]);
  const p = createPipeline({ cards: {}, broadcast: (e) => events.push(e), log: () => {}, judge: async () => ({ route: "none", judge: "stub", ms: 1, scores: {} }), guess, mode: "manual" });
  for (let i = 0; i < GUESS_EVERY; i++) p.onUtterance({ channel: 1, speaker: i % 2, text: `реплика ${i}` });
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(asked, [["Собеседник 1", "Собеседник 2"]]);
  const r = events.find((e) => e.kind === "rename");
  assert.deepEqual([r.from, r.to, r.how, r.lineIds.length], [["Собеседник 1"], "Артур", "guess", GUESS_EVERY / 2], "несуществующий голос пропущен");
  p.onUtterance({ channel: 1, speaker: 0, text: "дальше" });
  assert.deepEqual([events.at(-2).who, events.at(-2).how], ["Артур", "guess"]);
  p.nameSpeaker(0, "Артём");
  for (let i = 0; i < GUESS_EVERY; i++) p.onUtterance({ channel: 1, speaker: 1, text: `ещё ${i}` });
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(!asked[1].includes("Артём"), "названный владельцем голос модель больше не трогает");
  const last = events.filter((e) => e.kind === "rename").at(-1);
  assert.notEqual(last.to, "Артур", "догадка не перебивает ручное имя");
});

test("имена из чужого текста: без разметки; «я», «всем», номер голоса и имя владельца — не имя; при известных участниках — только они", async () => {
  const { cleanName, guessSpeakers } = await import("./router.js");
  assert.equal(cleanName("**Артур** | x\nстрока"), "Артур x строка");
  for (const bad of ["Я", "me", "Всем", "Собеседник 3", "Speaker", "Анна", "  анна "]) assert.equal(cleanName(bad), "", bad);
  const { createPipeline } = await import("./pipeline.js");
  const events = [];
  const p = createPipeline({ cards: {}, broadcast: (e) => events.push(e), log: () => {}, judge: async () => ({ route: "none", judge: "stub", ms: 1, scores: {} }), mode: "manual" });
  p.onUtterance({ channel: 1, speaker: 0, text: "x" });
  p.nameSpeaker(0, "Я");
  assert.equal(events.filter((e) => e.kind === "rename").length, 0, "голос нельзя назвать «Я»");
  assert.equal(typeof guessSpeakers, "function");
});

test("качество распознавания: эконом — один язык, без подсказок и голосов; лучшее — вперемешку с английским, подсказки, голоса", async () => {
  const { QUALITY } = await import("./deepgram.js");
  const eco = new URL(deepgramUrl({ quality: "eco" })).searchParams;
  assert.deepEqual([eco.get("model"), eco.get("language"), eco.get("diarize"), eco.getAll("keyterm").length, eco.getAll("language_hint").length], ["nova-3", "ru", "false", 0, 0]);
  const best = new URL(deepgramUrl({ quality: "best" })).searchParams;
  assert.deepEqual([best.get("language"), best.get("diarize"), best.getAll("language_hint")], ["multi", "true", ["ru", "en"]]);
  assert.ok(best.getAll("keyterm").length > 0);
  assert.equal(new URL(deepgramUrl({ quality: "нет такого" })).searchParams.get("language"), "multi", "неизвестное — как лучшее");
  assert.ok(QUALITY.eco.usdPerHour < QUALITY.best.usdPerHour);
  for (const p of [eco, best]) assert.deepEqual([p.get("channels"), p.get("multichannel"), p.get("mip_opt_out")], ["2", "true", "true"]);
});

test("агенту — только если нужен факт: «покажи экран» к тебе, но не вопрос агенту; лимит — одна подсказка", async () => {
  assert.equal(decide({ toMe: 0.9, cardId: null, cardP: 0, fits: 0, complexity: 1, needsFact: 0.2 }).route, "none");
  assert.equal(decide({ toMe: 0.9, cardId: null, cardP: 0, fits: 0, complexity: 1, needsFact: 0.8 }).route, "agent");
  assert.equal(decide({ toMe: 0.9, cardId: null, cardP: 0, fits: 0, complexity: 1 }).route, "agent", "без ответа о факте (Haiku) — как раньше");
  const { createPipeline } = await import("./pipeline.js");
  const events = [];
  const judge = async () => ({ route: "agent", cardId: null, flagged: true, judge: "stub", ms: 1, scores: { toMe: 1, needsFact: 1 } });
  const p = createPipeline({ cards: {}, broadcast: (e) => events.push(e), log: () => {}, judge, agent: { remaining: () => 0 }, mode: "others" });
  for (const text of ["Сколько стоит?", "А сроки?", "А люди?"]) p.onUtterance({ channel: 1, speaker: 0, text });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(events.filter((e) => e.kind === "card").length, 0, "без вопросов агенту карточки «не ответил» не плодим");
  assert.equal(events.filter((e) => e.code === "skip.limitReached").length, 1, "подсказка — одна");
});

test("плитки Meet: подписи иконок и сам владелец — не участники", async () => {
  const { cleanName } = await import("./router.js");
  for (const junk of ["frame person", "more_vert", "keep"]) assert.equal(cleanName(junk), "", junk);
  assert.equal(cleanName("Alessia Zaurrini"), "Alessia Zaurrini");
  assert.equal(cleanName("Ольга"), "Ольга");
});

test("шаги агента: вызов инструмента → понятный шаг; путь — от папки проекта; домен вместо адреса", async () => {
  const { stepOf } = await import("./agent.js");
  const AGENT_DIR = "/Users/x/projects/acme";
  assert.deepEqual(stepOf({ name: "Grep", input: { pattern: "игры март" } }), { code: "step.search", arg: "игры март" });
  assert.deepEqual(stepOf({ name: "Read", input: { file_path: `${AGENT_DIR}/private/kb/decisions/C1.md` } }, AGENT_DIR), { code: "step.read", arg: "private/kb/decisions/C1.md" });
  assert.deepEqual(stepOf({ name: "Read", input: { file_path: "/Users/x/projects/other/a.md" } }, AGENT_DIR), { code: "step.read", arg: "~/projects/other/a.md" }, "вторая папка — от дома");
  assert.deepEqual(stepOf({ name: "WebSearch", input: { query: "Deepgram pricing" } }), { code: "step.web", arg: "Deepgram pricing" });
  assert.deepEqual(stepOf({ name: "WebFetch", input: { url: "https://deepgram.com/pricing?x=1" } }), { code: "step.fetch", arg: "deepgram.com" });
  assert.deepEqual(stepOf({ name: "Skill", input: { skill: "delulu-kb" } }), { code: "step.skill", arg: "delulu-kb" });
});

test("конвейер: шаги агента — событиями progress; «обычно ~N с» — медиана прошлых; вопрос без факта — плашка heard", async () => {
  const { createPipeline } = await import("./pipeline.js");
  const events = [];
  let saved = null;
  const judge = async ({ last }) => last.includes("экран")
    ? { route: "none", flagged: true, kind: "action", judge: "stub", ms: 1, scores: { toMe: 1 } }
    : { route: "agent", flagged: true, cardId: null, judge: "stub", ms: 1, scores: { toMe: 1 } };
  const auto = async ({ onStep }) => (onStep({ code: "step.search", arg: "x" }), onStep({ code: "step.write" }), { text: "Ответ: да", ms: 40_000, model: "sonnet" });
  const p = createPipeline({ cards: {}, broadcast: (e) => events.push(e), log: () => {}, judge, agent: { auto, remaining: () => 5 },
    agentMs: [10_000, 20_000, 90_000], onAgentMs: (l) => (saved = l), mode: "others" });
  p.onUtterance({ channel: 1, speaker: 0, text: "Сколько игр в марте?" });
  p.onUtterance({ channel: 1, speaker: 0, text: "Покажи экран, пожалуйста" });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(events.find((e) => e.kind === "agent" && e.state === "start").typicalMs, 20_000, "медиана 10/20/90 с");
  assert.deepEqual(events.filter((e) => e.kind === "progress").map((e) => e.code), ["step.search", "step.write"]);
  assert.deepEqual(saved, [10_000, 20_000, 90_000, 40_000]);
  const heard = events.find((e) => e.kind === "heard");
  assert.deepEqual([heard.type, heard.question], ["action", "Покажи экран, пожалуйста"]);
});

test("скриншоты и выгрузка: строка 📷 в стенограмме; HTML — один файл с картинкой внутри; ZIP — .md и папка", async () => {
  const { Transcript } = await import("./transcript.js");
  const { renderHtml, zipMeeting } = await import("./export.js");
  const { mkdtempSync, mkdirSync, writeFileSync, readFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { execFileSync } = await import("node:child_process");
  const dir = mkdtempSync(`${tmpdir()}/shot-`);
  const tr = new Transcript(dir);
  const path = tr.start("План релиза");
  const stamp = path.split("/").pop().replace(/\.md$/, "");
  tr.record({ kind: "line", id: 1, who: "Ольга", how: "captions", text: "Вот слайд с цифрами <b>", at: 0 });
  tr.record({ kind: "addressee", lineId: 1, to: "Я" });
  mkdirSync(tr.shotsDir());
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]);
  writeFileSync(`${tr.shotsDir()}/12-00-05.jpg`, jpeg);
  tr.record({ kind: "shot", rel: `${stamp}/12-00-05.jpg`, at: new Date(2026, 10, 29, 12, 0, 5).getTime() });
  tr.finish();
  const md = readFileSync(path, "utf-8");
  assert.match(md, /\[12:00:05\] 📷 !\[Скриншот 12:00:05\]\(.+\/12-00-05\.jpg\)/);
  const h = Transcript.header(path);
  assert.deepEqual([h.title, h.lines, h.shots], ["План релиза", 1, 1]);
  const html = renderHtml(path);
  assert.match(html, /<img src="data:image\/jpeg;base64,\/9j\/4AECA/, "картинка внутри файла");
  assert.match(html, /<b>Ольга<\/b> <span class="to">→ Я<\/span> Вот слайд с цифрами &lt;b&gt;/, "текст экранирован");
  const zipPath = `${dir}/out.zip`;
  writeFileSync(zipPath, zipMeeting(path));
  const list = execFileSync("unzip", ["-l", zipPath], { encoding: "utf-8" });
  assert.match(list, new RegExp(`${stamp}\\.md`));
  assert.match(list, new RegExp(`${stamp}/12-00-05\\.jpg`));
  execFileSync("unzip", ["-tq", zipPath]); // архив целый: CRC сходятся
});

test("запуск агента: нет команды в PATH — ошибка этого вызова, а не падение сервера", async () => {
  const { run } = await import("./router.js");
  // Живой случай 01.12: «spawn claude ENOENT» без обработчика ронял весь сервер вместе со стенограммой встречи.
  await assert.rejects(run("copilot-no-such-command-xyz", ["-p"], "вопрос"), /copilot-no-such-command-xyz: не найден в PATH/);
});
