# Meeting copilot — live answers on Google Meet calls

**English** · [Русский](README.ru.md)

Your own copilot for calls. It listens to the call tab and your microphone. When someone asks **you** a question, it shows a ready answer in the Chrome side panel: a card from your answer bank («answer → why → fact») or an answer from an agent — Claude Code opened in your project folder, with its CLAUDE.md, skills and documents.

Everything runs on your Mac: the extension is only ears and a screen; keys and logic live on a local server. Who you are, where your project is and what your cards say — all of that sits in your **profile** (`profile/`, never committed).

The panel follows your browser language (Russian or English; `ui_language` in the profile overrides it). Prompts, agent answers and transcripts follow the profile's `language` (`ru` or `en`, by default the system language). Deepgram recognises Russian and English mixed in one call.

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
        └─ agent — Claude Code on your subscription in the meeting's project folders, read-only
        ▼ ws://127.0.0.1:8787/ui
Chrome side panel: the current question large, the answer, follow-ups, "earlier in the meeting", transcript
```

## What it does

- **The question to you, large.** Who asked, where the answer comes from (Bank · A4, Meeting · M3, or the agent's name), a one-line answer, reasons, a fact. Below — Earlier in the meeting: click to bring a past question back up.
- **Overlay over Meet.** On the call page itself (not only in the side panel): the question to you with a pulsing dot, the agent's live steps — searching the project, reading a file, searching the web, writing the answer — with elapsed time against "usually ~N s" (the median of your past answers), then the answer large with reasons and the source. A bank card appears instantly; "not found" is said plainly; a question to you that needs no fact ("can you share your screen?") gets a 4-second chip, so you can see it was heard. Idle — a small draggable pill. Off — in Settings. The agent runs in streaming mode (`claude -p --output-format stream-json`), so the steps are real.
- **Screenshots.** The big camera button in the panel (left of the ask field), the camera in the overlay pill on the Meet page, or ⌘⇧S (change in `chrome://extensions/shortcuts`) — captures what is visible in the call tab (shared screen, slides) and puts it into the transcript at that second: `[hh:mm:ss] 📷 ![…](<meeting>/hh-mm-ss.jpg)`, images in `transcripts/<meeting>/`. Works on the tab you started listening on (Chrome's activeTab) while it is the visible one. The after-meeting agent opens the screenshots too — slides often carry numbers and decisions.
- **Export — two buttons.** HTML: the transcript with screenshots inside one file — opens in any browser, prints to PDF, sends as one attachment. ZIP: the `.md` and the screenshots folder — after unzipping, images show in Obsidian, Typora, VS Code. In the footer for the current meeting and next to every meeting in the history.
- **Follow-ups.** Under the answer there is a field to ask the agent more: it continues the same agent session (`claude -p --resume`), so the agent remembers the files it has read.
- **Ask the agent explicitly.** «↗» next to any transcript line, including yours, or the ask field at the bottom — answered right away, outside the queue and the limit.
- **Judge mode:** Manual — the judge stays silent; Others — judges their lines; All — yours too, asking "do you need a reference right now".
- **Project folders per meeting.** The top of the Meeting context sheet shows where the agent looks for answers. Pick one folder, several, or No project; "+ Folder…" opens a Finder window, the new folder stays in the list, and the panel asks right away where meeting notes for it should go (until you choose, no notes are written). The first selected folder is the main one: the agent runs in it with its CLAUDE.md and skills and reads the others, their CLAUDE.md and skills included. Click another selected folder to make it main. The main folder sets who you are at the meeting ("CTO · Vini Studio", edited in the panel and remembered per folder), which is how the judge and the agent see you. The same place shows and changes where the meeting notes go: a folder inside the project (`docs/meetings` by default, so into its repository), any other folder, or nowhere. With no project the agent answers from the meeting materials and a web search, and notes go to their own folder or nowhere. Every meeting starts with the default folder (`agent.dir`) if it exists. Change the folders and Prepare has to run again. The panel footer shows which folders the meeting uses.
- **Meeting context — anything.** Drop any files, or type into one Add field: a link, a folder or file path (`~/…`, `file:///…`) or just text — who is coming, what it is about, numbers. Prepare: the agent reads the materials and links, searches the project and, if needed, the web, and returns the topic and up to 8 likely questions with answers and sources. They become meeting cards M1…M8, and later questions go to the warmed-up agent session.
- **The agent thinks beyond the files.** It works out what is really being asked, searches the project, then the web (WebSearch) when the project has no answer, and marks web facts «(web)» with a link. Whole pages are opened only for links you added to the meeting; nothing internal goes into search queries.
- **Who is speaking.** "Me" is always the microphone channel. The others: Meet captions (key `c`) if on; otherwise the names from Meet's video tiles and from your notes — one other person means every other line is theirs; otherwise a model matches Deepgram voices to names from the conversation (who addresses whom by name) every few lines, marked *by meaning*. Click any unnamed or guessed speaker in the transcript to name the voice — earlier lines and the file are relabelled.
- **Who is talking to whom.** Every line gets an addressee — you, a participant or everyone — picked by Jev in ~0.2 s («→ Arthur»).
- **Recognition quality.** Settings (sliders icon in the header): Economy ≈ $0.58/h — one language (Nova-3 monolingual), no name/term hints, no telling voices apart; Best ≈ $1.09/h — your language mixed with English, hints, voices told apart (the default). Switches right away, even mid-call: the Deepgram stream reconnects and one phrase at the seam may split in two. On a clean recording both levels were nearly equal; Economy mainly loses voice separation, so it suits one-to-one calls.
- **Meetings history.** The Meetings sheet (list icon in the header) lists past meetings by title — the Meet title (calendar event), or a title made up from the transcript — with date, line count and whether it went to the knowledge base; click opens the transcript.
- **After the meeting — into your knowledge base.** On New meeting or after 15 minutes of silence, a real meeting (20+ lines, the other side spoke) goes to the agent: the outcome (who, decisions, promises with verbatim quotes and times, what changed since earlier meetings) goes where the main folder's Meeting notes setting says (for the default folder that is `agent.notes` in the profile). The agent may write only to that folder and to `after_meeting.allow` paths; when notes are off or not chosen yet for the folder, the agent is not called.
- **End — notes right away.** While a meeting is on, the header has End (in place of «+»). One press closes the transcript and starts writing the notes where the meeting's folders say right now — no 15-minute wait, and no 20-line minimum: you said it was a meeting. Below the header a strip shows the progress: elapsed time against "usually ~N min" (the median of your past notes), a bar, and the agent's current step (reading the transcript, looking at earlier meetings, writing the file). Then «Notes written» with the file name and Show in Finder; «The agent wrote nothing» with its reason; or an error with Retry. If notes for the folder are not chosen yet, the panel asks where right there and starts writing once you answer. The strip survives reopening the panel and the next meeting; ✕ hides it. Talking after End starts a new meeting.
- **Live status**: "listening · who is speaking" with a wave, pause (audio stops going to Deepgram and is not billed), «+» — new meeting. A new meeting also starts by itself after 15 minutes of silence.
- **Live line.** While someone is talking, the bottom of the transcript shows in grey what is being recognized right now, updated about once a second. When they finish, the finished line with the speaker's name replaces it. You can see at once that the copilot hears. The transcript in the panel is open from the start.
- **Transcript** of every meeting — `transcripts/YYYY-MM-DD_HH-MM-SS.md`: `[hh:mm:ss] **Who → To whom:** text`, and a Speakers table at the end (how each speaker was established). Download .md in the panel.
- **Mac service**: the server runs under launchd, starts at login and after a crash; a menu-bar icon shows status and offers restart, stop, new meeting, log.

## Profile

Everything personal lives in `profile/` at the project root (git-ignored). Until it exists, the server runs on `profile.example/` — a made-up Anna, CTO of Acme, in Russian; `profile.example.en/` is the English one. A different folder: `COPILOT_PROFILE=<path>`.

```bash
cp -r profile.example.en profile
```

`profile/profile.json`:

| Field | What it is |
|---|---|
| `language` | `en` or `ru` — prompts, agent answers, transcripts. By default the system language |
| `ui_language` | Panel language instead of the browser's. Optional |
| `owner.name` | Your name. For `ru` also `name_gen`, `name_dat`, `name_acc` — the Russian cases: «Анна», «Анны», «Анне», «Анну» |
| `owner.meet_names` | How you appear in Google Meet — that name never becomes "another participant". Optional |
| `owner.gender` | `m` or `f` — for «он должен / она должна», «его / её» |
| `owner.role`, `owner.company` | Role and company: «CTO», «Acme» |
| `participants` | Who is usually in your meetings — a sentence or two for the judge. Optional |
| `agent.name` | How the agent is labelled in the panel. Defaults to the company |
| `agent.dir` | The default folder every meeting starts with: `~/projects/acme`. Optional: without it a meeting starts with No project. Other folders are added in the panel and kept in `projects.json` next to the profile |
| `agent.notes` | Where the agent writes notes of meetings with the default folder: a path inside the project (`docs/meetings`, so into its repository), a folder of its own (`~/notes/meetings`), or `null` to write nothing. For other folders you choose this in the panel. Optional: without it no notes are written |
| `agent.max_auto_per_meeting` | Automatic agent questions per meeting, 12 by default |
| `agent.allow` | Extra narrow permissions for the agent, e.g. `Bash(python3 scripts/kb.py:*)` to search your knowledge base. Optional |
| `after_meeting` | Fine-tuning for meeting notes, all optional: `min_lines` (how long a meeting must be to count, 20), `allow` (extra rights, such as Bash for your knowledge-base scripts), `prompt` (your own text instead of the built-in one: what to write; the server tells the agent where). `false` turns notes off entirely |
| `keyterms` | Colleagues' names and terms — recognition hints for Deepgram |
| `cards` | Answer bank, path relative to the profile folder. Optional: without it everything goes to the agent |
| `test_audio` | WAV with questions for the `/test` page. Optional |
| `replay` | `{file, from, to}` — a meeting transcript as text, for a run without audio. Optional |
| `extension_id` | Extension ID if it is loaded from somewhere other than this project's `extension/`. Usually not needed: the server derives the ID from the path |

**Answer bank** — `cards.json`: `{"A1": {"judge": "«question» — short answer for the judge", "full": "Ответ: …\nПочему: …\nФакт: …"}}`. Example — `profile.example/cards.json`.

**Agent** — plain Claude Code in the meeting's main folder, with the other folders attached through `--add-dir` (their CLAUDE.md loads via `CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD=1`, skills load on their own): the better the CLAUDE.md, skills and documents there, the better the answers. The question template is `server/agent-prompt.md` (`agent-prompt.en.md`). It runs in `dontAsk` mode with no MCP connectors: only what is explicitly allowed works — Read, Grep, Glob, Skill, WebSearch, WebFetch for the meeting's links, plus `agent.allow`; editing and Bash are denied. The after-meeting agent uses only the project's settings (not your global Claude Code allow rules) and may write only to the notes folder and `after_meeting.allow` paths; the server names the Bash commands allowed there to the agent verbatim — each in its own call, no `cd`, `;`, `|` or loops: `dontAsk` refuses a compound command, and the agent used to take that refusal as "Bash is closed" (04.12). Copy files into the base with a narrow project script from `after_meeting.allow`, not `cp`.

## Getting started

You need macOS, Chrome, Node.js 20+, [Claude Code](https://claude.com/claude-code) signed in with a subscription, and keys for [Deepgram](https://deepgram.com) and [TypeSafe](https://typesafe.ai) (without a TypeSafe key the judge is Claude Haiku — slower, about 3 s per decision).

1. Keys go to `.env` at the root (template — `.env.example`): `DEEPGRAM_API_KEY=…`, `TYPESAFE_API_KEY=…`.
2. Profile: `cp -r profile.example profile` and edit `profile/profile.json`.
3. Service and menu-bar icon, once: `bash tray/install.sh` (again after switching node versions). Remove: `bash tray/uninstall.sh`. Log — `out/server.log`. Without the service: `cd server && npm install && npm start`.
4. Extension, once: `chrome://extensions` → Developer mode → Load unpacked → the `extension` folder.
5. On the Meet tab, click the extension icon: the panel opens and starts listening. The first time, the extension asks for microphone access on its own page. Click again to stop.

## Checking without a call

- **Tests:** `cd server && npm test` — on both made-up profiles (ru and en), no keys needed.
- **Replay a transcript as text:** `node server/index.js --replay` (with the service stopped) and http://127.0.0.1:8787/panel — the server runs the profile's `replay` through the judge (`REPLAY_FROM`, `REPLAY_TO`, `REPLAY_GAP_MS`).
- **Audio without the extension:** `node server/stream-file.js <recording.wav>` — a 16 kHz mono WAV goes in as the "them" channel.
- **The whole extension:** http://127.0.0.1:8787/test — the tab plays `test_audio`, and the extension listens to it as if it were a call. Record questions with the Mac voice: `say -v Milena -o q.aiff -f questions.txt && afconvert -f WAVE -d LEI16@16000 q.aiff q.wav`.

## Limitations

- Names from captions, video tiles and the meeting title work only in Google Meet. Meet's markup uses generated class names: Google changes them, and `extension/meet-names.js` will need fixing. Reading names from video tiles has not been checked on a live call yet — the server logs what arrives. Audio is captured from any tab (Zoom, Teams in the browser); there the model matches voices to names from the conversation only.
- Automatic naming is a guess: with known participants it named both voices right on a real call by line 48 of 116; with no names known at all it often names nobody — people rarely say each other's names.
- Menu-bar icon and service — macOS only (launchd, Swift). The server and the extension run anywhere.
- English prompts for the judge are a translation; its accuracy was measured on Russian ones only.
- The agent answers in 20–50 s, so it is the second card after the bank's. With «Подготовить» before the meeting it is faster: the session is already warmed up.
- Meet captions are no good as the text source: while one person speaks, Meet keeps one entry and keeps rewriting it — phrases merge and a question arrives up to 30 s late. So the text comes from Deepgram, and only names come from the captions.

## Money and data

- **Deepgram** — your key. Best ≈ $1.09 per hour of a call: 2 channels × (Nova-3 multilingual $0.0058 + keyterm hints $0.0013 + diarization $0.0020 per minute); Economy ≈ $0.58: 2 × Nova-3 monolingual $0.0048. deepgram.com/pricing, promo prices with no end date, November 2026. Call audio leaves your Mac; `mip_opt_out=true` — Deepgram does not train on it.
- **Jev (TypeSafe)** — your key. About $0.10–0.15 per hour: only input tokens are billed. Utterances and the answer bank leave your Mac.
- **Claude** — subscription only: `claude -p` without `--bare`, no API key. Only lines that need a fact from the project go to the agent: in the same request the judge picks the kind of line — fact, opinion, a request to do something, talk; "show me the screen" and "okay" don't spend agent questions (an English meeting on 27.11: of 14 lines "to you", 1 went to the agent — a real question). At most 12 automatic questions per meeting (`agent.max_auto_per_meeting`), one at a time, only the latest waiting one is kept; when they run out — one hint, then «↗» manually. Small Haiku calls: people from your notes, speaker names every few lines, the meeting title. One longer run per real meeting for `after_meeting`.
- **Web** — the agent's search queries go to the search provider; it is told never to put internal names or numbers into them.
- **The server** listens on 127.0.0.1 only. It accepts only its own Host (`127.0.0.1:8787`, `localhost:8787` — protection against DNS rebinding) and only its own extension and panel by Origin: neither an open web page nor another Chrome extension can read the transcript or ask the agent.
- **Local and not in git:** `.env`, `profile/`, `transcripts/`, `meetings/` (meeting materials), `out/`.

## License

MIT — see [LICENSE](LICENSE).
