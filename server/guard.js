// Кого пускает локальный сервер. Две защиты:
// 1) Host — только 127.0.0.1:PORT и localhost:PORT. Иначе страница чужого сайта, чьё имя переключили
//    на 127.0.0.1 (DNS rebinding), читала бы /transcript как «свой» адрес.
// 2) Origin — только своя панель (http://127.0.0.1:PORT) и своё расширение: другие расширения Chrome
//    не должны читать стенограмму и спрашивать агента. Без Origin — не браузер: браузер ставит Origin у
//    WebSocket, POST и чужих запросов. Значит, это процесс на этом Mac (значок, stream-file) — пускаем:
//    он и так читает transcripts/ и .env с диска, токен в файле его бы не остановил.
import { createHash } from "node:crypto";

// ID распакованного расширения Chrome считается из пути к его папке:
// SHA-256 пути, первые 16 байт в hex, цифры 0–f → буквы a–p.
export function extensionIdFor(dir) {
  const hex = createHash("sha256").update(dir).digest("hex").slice(0, 32);
  return hex.replace(/[0-9a-f]/g, (h) => String.fromCharCode(97 + parseInt(h, 16)));
}

export function makeGuard({ port, extensionIds }) {
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const origins = new Set([
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
    ...extensionIds.map((id) => `chrome-extension://${id}`),
  ]);
  return {
    hostOk: (host) => hosts.has(String(host ?? "").toLowerCase()),
    originOk: (origin) => !origin || origins.has(origin),
  };
}
