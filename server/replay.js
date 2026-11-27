// Реплики записанной встречи как будто из Deepgram: «Говорящий 0» → канал «я», остальные → «они».
// Файл и отрезок — replay в профиле; строка файла: [Говорящий N] или [Speaker N], затем [мм:сс] и текст.
import { readFileSync } from "node:fs";
import { CHANNEL_ME, CHANNEL_THEM } from "./deepgram.js";
import { profile } from "./profile.js";

const sec = (t) => t.split(":").reduce((a, x) => a * 60 + Number(x), 0);

export function replayLines(from, to, file = profile.replay?.file) {
  if (!file) throw new Error("нет записи для прогона: задай replay.file в профиле");
  return readFileSync(file, "utf-8")
    .split("\n")
    .map((l) => l.match(/^\[(?:Говорящий|Speaker) (\d)\] \[(\d+:\d\d)\] (.*)$/))
    .filter((m) => m && sec(m[2]) >= sec(from) && sec(m[2]) <= sec(to))
    .map((m) => ({
      channel: m[1] === "0" ? CHANNEL_ME : CHANNEL_THEM,
      speaker: m[1] === "0" ? null : Number(m[1]) - 1,
      text: m[3],
    }));
}
