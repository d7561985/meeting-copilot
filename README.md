# Meeting copilot — live answers on Google Meet calls

**English** · [Русский](README.ru.md)

Your own copilot for calls. It listens to the call tab and your microphone. When someone asks **you** a question, it shows a ready answer in the Chrome side panel: a card from your answer bank («answer → why → fact») or an answer from an agent — Claude Code opened in your project folder, with its CLAUDE.md, skills and documents.

Everything runs on your Mac: the extension is only ears and a screen; keys and logic live on a local server. Who you are, where your project is and what your cards say — all of that sits in your **profile** (`profile/`, never committed).

The panel, prompts and the judge speak **Russian** by default; Deepgram recognises Russian and English mixed in one call.

## How it works

```
Chrome extension (extension/) — ears and screen only, no keys
  click the icon on the call tab: tab audio = "them", microphone = "me"
        ▼ 16 kHz, 2 channels → ws://127.0.0.1:8787/audio
Local server (server/)
  Deepgram Nova-3: transcript per channel, which of "them" is speaking
        ▼ finished utterance
  Judge (Jev by TypeSafe; without a key — Claude Haiku on your subscription): to me? which card? how hard?
        ├─ card from the bank — instantly
        └─ agent — Claude Code on your subscription in your project folder (agent.dir), read-only
        ▼ ws://127.0.0.1:8787/ui
Chrome side panel: the current question large, the answer, follow-ups, "earlier in the meeting", transcript
```

## What it does

- **The question to you, large.** Who asked, where the answer comes from («Банк · А4» — bank card, «Встреча · M3» — meeting card, or the agent's name), a one-line answer, reasons, a fact. Below — «Раньше на встрече» (earlier in the meeting): click to bring a past question back up.
- **Follow-ups.** Under the answer there is a field to ask the agent more: it continues the same agent session (`claude -p --resume`), so the agent remembers the files it has read.
- **Ask the agent explicitly.** «↗» next to any transcript line, including yours, or the ask field at the bottom — answered right away, outside the queue and the limit.
- **Judge mode:** «Вручную» (manual) — the judge stays silent; «Собеседники» (others) — judges their lines; «Все» (all) — yours too, asking "do you need a reference right now".
- **Meeting context.** Drop a deck, PDF or document, paste a folder path (or `file:///…`) and a couple of words on what the meeting is about → «Подготовить» (prepare). The agent reads the materials and the project in advance and returns the topic and up to 8 likely questions with answers. They become meeting cards M1…M8, and later questions go to the already warmed-up agent session.
- **Speaker names** from Meet captions: Deepgram tells voices apart by number, Meet knows the names — the server matches them by time. Captions must be on (key `c`); your own («You» / «Вы») are skipped.
- **Live status**: "listening · who is speaking" with a wave, pause (audio stops going to Deepgram and is not billed), «+» — new meeting. A new meeting also starts by itself after 15 minutes of silence.
- **Transcript** of every meeting — `transcripts/YYYY-MM-DD_HH-MM-SS.md`; «скачать .md» in the panel downloads it.
- **Mac service**: the server runs under launchd, starts at login and after a crash; a menu-bar icon shows status and offers restart, stop, new meeting, log.

## Profile

Everything personal lives in `profile/` at the project root (git-ignored). Until it exists, the server runs on `profile.example/` — a made-up Anna, CTO of Acme. A different folder: `COPILOT_PROFILE=<path>`.

```bash
cp -r profile.example profile
```

`profile/profile.json`:

| Field | What it is |
|---|---|
| `owner.name`, `name_gen`, `name_dat`, `name_acc` | Your name in Russian cases — the judge prompts are Russian: «Анна», «Анны», «Анне», «Анну» |
| `owner.gender` | `m` or `f` — for «он должен / она должна», «его / её» |
| `owner.role`, `owner.company` | Role and company: «CTO», «Acme» |
| `participants` | Who is usually in your meetings — a sentence or two for the judge. Optional |
| `agent.name` | How the agent is labelled in the panel. Defaults to the company |
| `agent.dir` | Project folder where Claude Code answers: `~/projects/acme` |
| `agent.max_auto_per_meeting` | Automatic agent questions per meeting, 12 by default |
| `keyterms` | Colleagues' names and terms — recognition hints for Deepgram |
| `cards` | Answer bank, path relative to the profile folder. Optional: without it everything goes to the agent |
| `test_audio` | WAV with questions for the `/test` page. Optional |
| `replay` | `{file, from, to}` — a meeting transcript as text, for a run without audio. Optional |
| `extension_id` | Extension ID if it is loaded from somewhere other than this project's `extension/`. Usually not needed: the server derives the ID from the path |

**Answer bank** — `cards.json`: `{"A1": {"judge": "«question» — short answer for the judge", "full": "Ответ: …\nПочему: …\nФакт: …"}}`. Example — `profile.example/cards.json`.

**Agent** — plain Claude Code in `agent.dir`: the better its CLAUDE.md, skills and documents, the better the answers. The question template is `server/agent-prompt.md`. The agent may only read: Read, Grep, Glob, Skill; editing, Bash and web are disallowed.

## Getting started

You need macOS, Chrome, Node.js 20+, [Claude Code](https://claude.com/claude-code) signed in with a subscription, and keys for [Deepgram](https://deepgram.com) and [TypeSafe](https://typesafe.ai) (without a TypeSafe key the judge is Claude Haiku — slower, about 3 s per decision).

1. Keys go to `.env` at the root (template — `.env.example`): `DEEPGRAM_API_KEY=…`, `TYPESAFE_API_KEY=…`.
2. Profile: `cp -r profile.example profile` and edit `profile/profile.json`.
3. Service and menu-bar icon, once: `bash tray/install.sh` (again after switching node versions). Remove: `bash tray/uninstall.sh`. Log — `out/server.log`. Without the service: `cd server && npm install && npm start`.
4. Extension, once: `chrome://extensions` → Developer mode → Load unpacked → the `extension` folder.
5. On the Meet tab, click the extension icon: the panel opens and starts listening. The first time, the extension asks for microphone access on its own page. Click again to stop.

## Checking without a call

- **Tests:** `cd server && npm test` — on the made-up profile, no keys needed.
- **Replay a transcript as text:** `node server/index.js --replay` (with the service stopped) and http://127.0.0.1:8787/panel — the server runs the profile's `replay` through the judge (`REPLAY_FROM`, `REPLAY_TO`, `REPLAY_GAP_MS`).
- **Audio without the extension:** `node server/stream-file.js <recording.wav>` — a 16 kHz mono WAV goes in as the "them" channel.
- **The whole extension:** http://127.0.0.1:8787/test — the tab plays `test_audio`, and the extension listens to it as if it were a call. Record questions with the Mac voice: `say -v Milena -o q.aiff -f questions.txt && afconvert -f WAVE -d LEI16@16000 q.aiff q.wav`.

## Limitations

- Speaker names work only in Google Meet and only with captions on. Meet's markup uses generated class names: Google changes them, and name reading (`extension/meet-names.js`) will need fixing. Audio is captured from any tab (Zoom, Teams in the browser), but without names.
- Menu-bar icon and service — macOS only (launchd, Swift). The server and the extension run anywhere.
- The interface and prompts are in Russian.
- The agent answers in 20–50 s, so it is the second card after the bank's. With «Подготовить» before the meeting it is faster: the session is already warmed up.
- Meet captions are no good as the text source: while one person speaks, Meet keeps one entry and keeps rewriting it — phrases merge and a question arrives up to 30 s late. So the text comes from Deepgram, and only names come from the captions.

## Money and data

- **Deepgram** — your key. About $1.1 per hour of a call: 2 channels × (recognition + keyterm hints + speaker diarization), deepgram.com/pricing as of November 2026. Call audio leaves your Mac; `mip_opt_out=true` — Deepgram does not train on it.
- **Jev (TypeSafe)** — your key. About $0.10–0.15 per hour: only input tokens are billed. Utterances and the answer bank leave your Mac.
- **Claude** — subscription only: `claude -p` without `--bare`, no API key. The agent gets at most 12 automatic questions per meeting, one at a time; only the latest waiting question is kept.
- **The server** listens on 127.0.0.1 only. It accepts only its own Host (`127.0.0.1:8787`, `localhost:8787` — protection against DNS rebinding) and only its own extension and panel by Origin: neither an open web page nor another Chrome extension can read the transcript or ask the agent.
- **Local and not in git:** `.env`, `profile/`, `transcripts/`, `meetings/` (meeting materials), `out/`.

## License

MIT — see [LICENSE](LICENSE).
