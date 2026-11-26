// Имена говорящих: Deepgram различает голоса только номерами («Собеседник 1»), а Meet знает имена —
// они стоят у каждой фразы в его субтитрах. Плагин на странице Meet присылает, кто сейчас говорит
// (по изменению текста субтитров), сервер сопоставляет это по времени с фразой Deepgram.
// Субтитры Meet отстают от речи примерно на 0,5–1,5 с — окно поиска сдвинуто вперёд.
export const SELF_NAMES = /^(you|вы)\b/i; // свои субтитры Meet подписывает «You» / «Вы»
const LAG_BEFORE_MS = 500;
const LAG_AFTER_MS = 2000;
const KEEP_MS = 10 * 60_000;

export class SpeakerNames {
  constructor() {
    this.events = []; // {name, at}
    this.votes = new Map(); // номер голоса Deepgram → Map(имя → голоса)
    this.lastSeenAt = 0;
  }

  // Пачка от плагина: кто говорил в момент at (мс, часы Mac).
  add(names, at = Date.now()) {
    for (const name of names) {
      const n = String(name).trim().slice(0, 80);
      if (n && !SELF_NAMES.test(n)) this.events.push({ name: n, at });
    }
    this.lastSeenAt = at;
    const cut = at - KEEP_MS;
    while (this.events.length && this.events[0].at < cut) this.events.shift();
  }

  // Имя для фразы: кто чаще всего говорил в Meet за время фразы. Нет данных — что раньше
  // чаще совпадало с этим голосом Deepgram (нужно хотя бы два совпадения).
  nameFor({ speaker, startAt, endAt }) {
    const from = startAt - LAG_BEFORE_MS;
    const to = endAt + LAG_AFTER_MS;
    const count = new Map();
    for (const e of this.events) if (e.at >= from && e.at <= to) count.set(e.name, (count.get(e.name) ?? 0) + 1);
    const best = [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (best) {
      if (speaker != null) {
        const v = this.votes.get(speaker) ?? new Map();
        v.set(best, (v.get(best) ?? 0) + 1);
        this.votes.set(speaker, v);
      }
      return best;
    }
    const v = this.votes.get(speaker);
    if (!v) return null;
    const [name, n] = [...v.entries()].sort((a, b) => b[1] - a[1])[0];
    return n >= 2 ? name : null;
  }

  reset() {
    this.events = [];
    this.votes = new Map();
  }
}
