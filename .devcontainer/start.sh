#!/usr/bin/env bash
# Startet das Spiel im Hintergrund, damit es nach dem Startbefehl weiterläuft.
cd "$(dirname "$0")/../musik-zeitleiste" || exit 1
setsid nohup npm start > server.log 2>&1 < /dev/null &
sleep 3
cat server.log
