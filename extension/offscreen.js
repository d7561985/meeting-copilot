// Звук: вкладка → канал 1 («они»), микрофон → канал 0 («я»). 16 кГц, int16, на локальный сервер.
const SERVER = "ws://127.0.0.1:8787/audio";
let session = null;
const report = (text) =>
  fetch("http://127.0.0.1:8787/ext-log", { method: "POST", body: `[звук] ${text}` }).catch(() => {});

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg.target !== "offscreen") return;
  if (msg.type === "start")
    start(msg.streamId).then(reply, (e) => {
      report(`ошибка старта: ${e.name}: ${e.message}`);
      reply({ error: e.message });
    });
  if (msg.type === "stop") {
    stop("команда стоп");
    reply({ ok: true });
  }
  if (msg.type === "state") reply({ capturing: Boolean(session) });
  return true;
});

async function start(streamId) {
  stop("новый старт");
  let mic;
  try {
    mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
  } catch (e) {
    report(`микрофон: ${e.name}: ${e.message}`);
    return { error: "mic" };
  }
  const tab = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: "tab", chromeMediaSourceId: streamId } },
  });
  const ctx = new AudioContext({ sampleRate: 16000 });
  await ctx.audioWorklet.addModule("pcm-worklet.js");
  const tabSrc = ctx.createMediaStreamSource(tab);
  const micSrc = ctx.createMediaStreamSource(mic);
  // Захват вкладки глушит её звук — возвращаем его в колонки, иначе ты не услышишь собеседников.
  const playback = new AudioContext();
  playback.createMediaStreamSource(tab).connect(playback.destination);

  const merger = ctx.createChannelMerger(2);
  micSrc.connect(merger, 0, 0);
  tabSrc.connect(merger, 0, 1);
  const pcm = new AudioWorkletNode(ctx, "pcm", { channelCount: 2, channelCountMode: "explicit" });
  merger.connect(pcm);

  // Офскрин открыт без жеста пользователя — контексты могут стартовать «на паузе».
  await Promise.all([ctx.resume(), playback.resume()]).catch(() => {});
  const tabTrack = tab.getAudioTracks()[0];
  // Вкладку закрыли или ушли со звонка — останавливаемся сами, не дожидаясь фона (он мог уснуть).
  tabTrack.addEventListener("ended", () => stop("вкладка закрыта"));
  report(`контексты: ${ctx.state}/${playback.state}; вкладка: ${tabTrack?.readyState}, muted=${tabTrack?.muted}`);
  const ws = new WebSocket(SERVER);
  ws.binaryType = "arraybuffer";
  ws.onopen = () => report("поток на сервер открыт");
  ws.onerror = () => report("поток на сервер: ошибка соединения");
  pcm.port.onmessage = (e) => ws.readyState === 1 && ws.send(e.data);
  session = { ctx, playback, ws, streams: [mic, tab] };
  return { ok: true };
}

function stop(reason) {
  if (!session) return;
  session.ws.close();
  session.streams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
  session.ctx.close();
  session.playback.close();
  session = null;
  report(`стоп: ${reason}`);
  chrome.runtime.sendMessage({ target: "background", type: "stopped" }).catch(() => {});
}
