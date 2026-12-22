#!/bin/bash
set -euo pipefail
export PATH="/snap/bin:$PATH"
cd /home/telegrambot/ai-secretary
[[ "$(git branch --show-current)" == main ]]
git pull --ff-only origin main
npm ci --include=dev
npm run build
sudo -n /usr/bin/systemctl restart telegram-bot.service
sleep 8
systemctl is-active --quiet telegram-bot.service
