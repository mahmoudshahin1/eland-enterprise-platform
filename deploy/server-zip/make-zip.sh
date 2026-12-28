#!/usr/bin/env bash
# Rebuilds the server zip from a commit of the project. Reads the repository only; writes into this folder.
#   bash make-zip.sh            (latest commit of the worktree)
#   bash make-zip.sh <commit>
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd -W 2>/dev/null || pwd)"
repo="${REPO:-$here/../..}"
commit="$(git -C "$repo" rev-parse --short "${1:-HEAD}")"
out="$here/energya-quotation-trial-$commit.zip"
# an older zip of the same commit is overwritten
p=energya-quotation

git -C "$repo" -c core.autocrlf=false archive --format=zip -o "$out" \
  --prefix="$p/data/source/" --add-virtual-file="$p/data/source/.gitkeep:" \
  --add-virtual-file="$p/database/.gitkeep:" \
  --add-virtual-file="$p/docker/backups/.gitkeep:" \
  --add-virtual-file="$p/VERSION.txt:trial snapshot, not approved. commit $commit" \
  --prefix="$p/" --add-file="$here/extra/SETUP_AR.md" --add-file="$here/extra/.env.example" --add-file="$here/extra/start-energya-wsl.ps1" \
  "$commit" -- \
  server.ts index.html vite.config.ts tsconfig.json package.json package-lock.json metadata.json neon.ts \
  prisma scripts src public docker docker-compose.server.yml Dockerfile .dockerignore \
  ':(exclude,glob)**/*.test.ts' ':(exclude,glob)**/*.test.tsx' ':(exclude,glob)**/*.test.mjs' \
  ':(exclude)src/server/cableLibrary/fixtures' ':(exclude)src/server/importCenter/fixtures' \
  ':(exclude)scripts/parity/fixtures' ':(exclude)scripts/costing/fixtures'
echo "$out"
