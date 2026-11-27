// После встречи: стенограмма уходит агенту в папку проекта — он сам раскладывает её в свою базу знаний
// (встреча, люди, обещания, решения). Что делать — after_meeting.prompt в профиле; права — after_meeting.allow,
// узко: запись только в папки базы, Bash — только её скрипты; интернета нет. Кошелёк — подписка (claude -p).
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { profile as P } from "./profile.js";
import { run } from "./router.js";

// Отдавать ли встречу в базу: есть настройка, авто не выключено, реплик хватает и говорил не только владелец.
export function shouldFile({ lines = 0, them = 0 } = {}) {
  const a = P.afterMeeting;
  return Boolean(a) && a.auto && lines >= a.minLines && them > 0;
}

export function fileRequest({ transcript, materials = null }) {
  const a = P.afterMeeting;
  const prompt = a.prompt
    .replaceAll("{{transcript}}", transcript)
    .replaceAll("{{materials}}", materials ?? "—")
    .replaceAll("{{owner}}", P.name);
  const args = ["-p", "--model", a.model, "--output-format", "json", "--permission-mode", "dontAsk", "--strict-mcp-config",
    "--add-dir", dirname(transcript), ...(materials ? ["--add-dir", materials] : []),
    "--allowedTools", "Read", "Grep", "Glob", "Skill", ...a.allow,
    "--disallowedTools", "WebFetch", "WebSearch", "NotebookEdit"];
  return { args, prompt };
}

// Отчёт агента — в out/filed/<имя стенограммы>, чтобы его можно было перечитать.
export async function fileMeeting({ transcript, materials = null, outDir }) {
  const { args, prompt } = fileRequest({ transcript, materials });
  const t0 = performance.now();
  const raw = await run("claude", args, prompt, { cwd: P.agentDir, timeoutMs: 20 * 60_000 });
  const d = JSON.parse(raw);
  const r = {
    text: d.result?.trim() ?? "",
    ms: Math.round(performance.now() - t0),
    turns: d.num_turns,
    denied: (d.permission_denials ?? []).map((x) => `${x.tool_name} ${x.tool_input?.file_path ?? x.tool_input?.command ?? ""}`.trim()),
  };
  if (outDir) {
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, basename(transcript)), `# ${basename(transcript)}\n\n${r.text}\n\n— ${Math.round(r.ms / 1000)} s, ${r.turns} turns` +
      (r.denied.length ? `\n\nDenied: ${r.denied.join("; ")}\n` : "\n"));
  }
  return r;
}
