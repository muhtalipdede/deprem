#!/bin/bash
# Daily job (macOS launchd or cron): film the last 24 hours and post it to X.
# Secrets live outside the repository in ~/.config/deprem-x/env (chmod 600):
#   X_API_KEY=… X_API_SECRET=… X_ACCESS_TOKEN=… X_ACCESS_SECRET=…
# Optional there: CLIP_SITE (footer/link text), CLIP_POST=0 to only make the video.
set -euo pipefail
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "$(dirname "$0")/.."
ENV_FILE="${DEPREM_X_ENV:-$HOME/.config/deprem-x/env}"
if [ -f "$ENV_FILE" ]; then set -a; . "$ENV_FILE"; set +a; fi
# Record from a local static build so the job does not depend on a deploy.
if [ ! -f out/clip.html ] || [ -n "$(find src app -newer out/clip.html -print -quit)" ]; then
  STATIC_EXPORT=1 npx next build
fi
POST_FLAG=""
[ "${CLIP_POST:-1}" = "1" ] && POST_FLAG="--post"
exec node scripts/daily-clip.mjs --serve out --out "${CLIP_OUT:-$HOME/Movies/deprem-x}" $POST_FLAG
