// Deepgram live: два канала (0 — микрофон «я», 1 — вкладка «они»), законченные реплики наружу.
import WebSocket from "ws";
import { profile } from "./profile.js";

export const CHANNEL_ME = 0;
export const CHANNEL_THEM = 1;

// Подсказка имён и терминов (Nova-3 keyterm) — keyterms в профиле.
export const KEYTERMS = profile.keyterms;

// Качество распознавания — тумблер в панели; под капотом — параметры Deepgram Nova-3. Цены — deepgram.com/pricing,
// промо без даты окончания, на 27.11.2026: за минуту одного канала, каналов два («я» и «они»).
// eco  — только язык профиля (монолингвальная Nova-3, русская улучшена 17.08.2026), без подсказок слов и без
//        различения голосов: 0,0048 × 2 = $0,58/ч. Английские слова и термины — хуже; собеседники не различаются
//        по голосу — имена только из субтитров, плиток Meet или «один собеседник».
// best — язык профиля и английский вперемешку (multi + language_hint), подсказки слов, различение голосов:
//        (0,0058 + 0,0013 + 0,0020) × 2 = $1,09/ч. Так было до тумблера.
export const QUALITY = {
  eco: { language: profile.lang, keyterms: false, diarize: false, usdPerHour: 0.58 },
  best: { language: "multi", hints: [...new Set([profile.lang, "en"])], keyterms: true, diarize: true, usdPerHour: 1.09 },
};
export const DEFAULT_QUALITY = "best";

export function deepgramUrl({ sampleRate = 16000, keyterms = KEYTERMS, quality = DEFAULT_QUALITY } = {}) {
  const q = QUALITY[quality] ?? QUALITY[DEFAULT_QUALITY];
  const p = new URLSearchParams({
    model: "nova-3", language: q.language, encoding: "linear16", sample_rate: String(sampleRate),
    channels: "2", multichannel: "true", diarize: String(q.diarize), punctuate: "true", smart_format: "true",
    interim_results: "true", utterance_end_ms: "1000", endpointing: "300", mip_opt_out: "true",
  });
  for (const h of q.hints ?? []) p.append("language_hint", h);
  if (q.keyterms) for (const k of keyterms) p.append("keyterm", k);
  return `wss://api.deepgram.com/v1/listen?${p}`;
}

// Собирает фразы по каналам. Куски is_final копим; фраза закончена, когда пауза в словах 1 с
// (UtteranceEnd) или сменился говорящий. speech_final не берём: он срабатывает на паузе 0,3 с
// и рвёт вопрос посередине (живой звонок: «Насколько мы будем выпускать релизы | быстрее?»).
// Запасной путь: нет новых кусков fallbackMs — отдаём, если UtteranceEnd не пришёл.
// onPartial — фраза, пока её говорят: готовые куски и черновик Deepgram (interim) по каналу, на каждое изменение;
// пустой текст — черновика больше нет. Панель показывает его живой строкой, чтобы было видно: слышим и распознаём.
export class UtteranceAssembler {
  constructor(onUtterance, { fallbackMs = 2000, onPartial = null } = {}) {
    this.onUtterance = onUtterance;
    this.onPartial = onPartial;
    this.fallbackMs = fallbackMs;
    this.parts = new Map(); // канал → [{text, speakers}]
    this.interim = new Map(); // канал → черновик Deepgram после готовых кусков
    this.shown = new Map(); // канал → что последним ушло в onPartial
    this.timers = new Map();
  }
  handle(msg) {
    if (msg.type === "Results") {
      const ch = msg.channel_index?.[0] ?? 0;
      const alt = msg.channel?.alternatives?.[0];
      if (!msg.is_final) {
        this.interim.set(ch, alt?.transcript?.trim() ?? "");
        return this.partial(ch);
      }
      this.interim.delete(ch);
      if (!alt?.transcript?.trim()) return this.partial(ch);
      const words = alt.words ?? [];
      const part = {
        text: alt.transcript.trim(),
        speakers: words.map((w) => w.speaker).filter((s) => s !== undefined),
        // Время фразы в секундах от начала потока — по нему сервер ищет имя говорящего в субтитрах Meet.
        start: words[0]?.start ?? msg.start,
        end: words.at(-1)?.end ?? (msg.start !== undefined ? msg.start + (msg.duration ?? 0) : undefined),
      };
      const pending = this.parts.get(ch);
      // Смена голоса закрывает фразу только в канале «они». В канале «я» говорит один человек, а номер
      // голоса у Deepgram там скачет — свои реплики рвались на куски по два-три слова.
      const before = ch === CHANNEL_THEM && pending?.length ? dominant(pending) : null;
      if (before !== null && part.speakers.length && before !== mode(part.speakers)) this.flush(ch);
      const list = this.parts.get(ch) ?? [];
      list.push(part);
      this.parts.set(ch, list);
      clearTimeout(this.timers.get(ch));
      this.timers.set(ch, setTimeout(() => this.flush(ch), this.fallbackMs).unref?.() ?? null);
      this.partial(ch);
    } else if (msg.type === "UtteranceEnd") {
      this.flush(msg.channel?.[0] ?? 0);
    }
  }
  partial(ch) {
    if (!this.onPartial) return;
    const text = [...(this.parts.get(ch) ?? []).map((p) => p.text), this.interim.get(ch) ?? ""].join(" ").trim();
    if (text === (this.shown.get(ch) ?? "")) return;
    this.shown.set(ch, text);
    this.onPartial({ channel: ch, text });
  }
  flush(ch) {
    clearTimeout(this.timers.get(ch));
    this.timers.delete(ch);
    const list = this.parts.get(ch);
    if (!list?.length) return;
    this.parts.delete(ch);
    const speakers = list.flatMap((p) => p.speakers);
    const speaker = speakers.length ? mode(speakers) : null;
    const u = { channel: ch, speaker, text: list.map((p) => p.text).join(" ") };
    if (list[0].start !== undefined) u.start = list[0].start;
    if (list.at(-1).end !== undefined) u.end = list.at(-1).end;
    this.shown.delete(ch); // живую строку панель убирает сама, когда приходит готовая реплика
    this.onUtterance(u);
  }
}

function dominant(parts) {
  const s = parts.flatMap((p) => p.speakers);
  return s.length ? mode(s) : null;
}

function mode(arr) {
  const c = new Map();
  for (const x of arr) c.set(x, (c.get(x) ?? 0) + 1);
  return [...c.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

// Открывает поток в Deepgram. Возвращает {send(pcm), close()}.
export function openDeepgram({ key, quality, onUtterance, onPartial, onStatus, onActivity, onState }) {
  const ws = new WebSocket(deepgramUrl({ quality }), { headers: { Authorization: `Token ${key}` } });
  const asm = new UtteranceAssembler(onUtterance, { onPartial });
  const queue = [];
  let keepAlive = null;
  ws.on("open", () => {
    onStatus?.("deepgram: подключён");
    onState?.("open");
    for (const b of queue.splice(0)) ws.send(b);
    keepAlive = setInterval(() => ws.readyState === 1 && ws.send(JSON.stringify({ type: "KeepAlive" })), 8000);
  });
  ws.on("message", (data) => {
    try {
      const msg = JSON.parse(data.toString());
      if (msg.type === "Results" && msg.channel?.alternatives?.[0]?.transcript) onActivity?.(msg.channel_index?.[0] ?? 0);
      asm.handle(msg);
    } catch {
      /* служебное сообщение не в JSON */
    }
  });
  ws.on("unexpected-response", (_req, res) => onStatus?.(`deepgram: ошибка HTTP ${res.statusCode}`));
  ws.on("error", (e) => onStatus?.(`deepgram: ${e.message}`));
  ws.on("close", () => {
    clearInterval(keepAlive);
    onStatus?.("deepgram: закрыт");
    onState?.("closed");
  });
  return {
    send(buf) {
      if (ws.readyState === 1) ws.send(buf);
      else if (ws.readyState === 0) queue.push(buf);
    },
    close() {
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: "CloseStream" }));
      setTimeout(() => ws.close(), 1500);
    },
  };
}
