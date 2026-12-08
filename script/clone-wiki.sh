#!/usr/bin/env bash
# Clone the GitHub wiki into wiki/ (gitignored). Edit and push from there.
# The wiki remote only exists after the first page is created once in the
# GitHub UI: https://github.com/UIUC-Robotics/XRKineScope/wiki
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
WIKI_DIR="$ROOT/wiki"

if [[ -d "$WIKI_DIR/.git" ]]; then
  echo "Wiki already cloned at $WIKI_DIR"
  exit 0
fi

if [[ -e "$WIKI_DIR" ]]; then
  echo "$WIKI_DIR exists but is not a git clone. Move it aside and rerun." >&2
  exit 1
fi

if git clone "https://github.com/UIUC-Robotics/XRKineScope.wiki.git" "$WIKI_DIR"; then
  echo "Cloned wiki into $WIKI_DIR — edit there, then git commit && git push."
else
  echo "Wiki clone failed. Create the first page in the GitHub UI, then rerun." >&2
  echo "  https://github.com/UIUC-Robotics/XRKineScope/wiki" >&2
  exit 1
fi
