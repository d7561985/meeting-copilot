#!/bin/bash
# Ставит Meeting Copilot как службу: сервер под launchd (при входе в систему и после падения)
# и значок в строке меню. Повторный запуск — пересобрать и перезапустить.
#   bash tray/install.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
UID_N="$(id -u)"
AGENTS="$HOME/Library/LaunchAgents"
SERVER_LABEL="local.meeting-copilot.server"
TRAY_LABEL="local.meeting-copilot.tray"
NODE="$(command -v node)"            # путь из nvm: сменишь версию node — перезапусти install.sh
BIN_DIR="$(dirname "$NODE")"         # там же лежит claude — нужен агенту
APP="$ROOT/tray/build/MeetingCopilot.app"

command -v claude >/dev/null || { echo "Нет claude в PATH — агент не заработает"; exit 1; }
[ -f "$ROOT/.env" ] || echo "Внимание: нет $ROOT/.env — сервер запустится без ключей"
(cd "$ROOT/server" && npm install --silent)

echo "Собираю значок…"
mkdir -p "$APP/Contents/MacOS" "$ROOT/out" "$ROOT/transcripts"
swiftc -O "$ROOT/tray/CopilotTray.swift" -o "$APP/Contents/MacOS/CopilotTray"
cat > "$APP/Contents/Info.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>$TRAY_LABEL</string>
  <key>CFBundleName</key><string>Meeting Copilot</string>
  <key>CFBundleExecutable</key><string>CopilotTray</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>LSUIElement</key><true/>
</dict></plist>
EOF

mkdir -p "$AGENTS"
cat > "$AGENTS/$SERVER_LABEL.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$SERVER_LABEL</string>
  <key>ProgramArguments</key><array><string>$NODE</string><string>$ROOT/server/index.js</string></array>
  <key>WorkingDirectory</key><string>$ROOT</string>
  <key>EnvironmentVariables</key><dict>
    <key>PATH</key><string>$BIN_DIR:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>5</integer>
  <key>StandardOutPath</key><string>$ROOT/out/server.log</string>
  <key>StandardErrorPath</key><string>$ROOT/out/server.log</string>
</dict></plist>
EOF

cat > "$AGENTS/$TRAY_LABEL.plist" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$TRAY_LABEL</string>
  <key>ProgramArguments</key><array><string>$APP/Contents/MacOS/CopilotTray</string></array>
  <key>EnvironmentVariables</key><dict><key>COPILOT_ROOT</key><string>$ROOT</string></dict>
  <key>RunAtLoad</key><true/>
  <key>LimitLoadToSessionType</key><string>Aqua</string>
</dict></plist>
EOF

for L in "$SERVER_LABEL" "$TRAY_LABEL"; do
  launchctl bootout "gui/$UID_N/$L" 2>/dev/null || true
done
# Сервер, запущенный руками, держит порт — launchd иначе будет падать на EADDRINUSE.
PIDS="$(lsof -ti tcp:8787 -sTCP:LISTEN || true)"
[ -n "$PIDS" ] && { echo "Останавливаю сервер на 8787, запущенный не через launchd: $PIDS"; kill $PIDS; sleep 1; }
launchctl bootstrap "gui/$UID_N" "$AGENTS/$SERVER_LABEL.plist"
launchctl bootstrap "gui/$UID_N" "$AGENTS/$TRAY_LABEL.plist"
echo "Готово: сервер — $SERVER_LABEL, значок — $TRAY_LABEL. Журнал: $ROOT/out/server.log"
