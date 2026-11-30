#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
[ -f .env ] || cp .env.example .env
command -v docker >/dev/null 2>&1 || { curl -fsSL https://get.docker.com | sh; }
docker compose up -d
docker compose ps
APP_URL_VAL="$(grep -E '^APP_URL=' .env | cut -d= -f2- || echo 'http://localhost:3000')"
echo "Unified MCP endpoint: ${APP_URL_VAL%/}/mcp"
echo "OAuth callback pattern: ${APP_URL_VAL%/}/api/oauth/callback/<provider>"
