#!/bin/bash
# Убирает службу Meeting Copilot: сервер и значок больше не стартуют при входе.
set -uo pipefail
UID_N="$(id -u)"
for L in local.meeting-copilot.server local.meeting-copilot.tray; do
  launchctl bootout "gui/$UID_N/$L" 2>/dev/null
  rm -f "$HOME/Library/LaunchAgents/$L.plist"
done
echo "Сняты сервер и значок. Код и стенограммы не тронуты."
