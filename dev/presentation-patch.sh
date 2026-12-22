#!/usr/bin/env bash
# Writes the changes of the original sources to patches/90-presentation-mode.patch.
#
# Run it before other scripts in dev/, they reset the vscode/ folder. New files belong to
# src/presentation/ and are reported when they only exist in vscode/.

set -e

cd "$( dirname "${BASH_SOURCE[0]}" )/.."

cd vscode
BASE="$( git log --format=%H --grep='VSCODIUM HELPER' -n 1 )"
if [[ -z "${BASE}" ]]; then
  echo "vscode/ does not contain the commit 'VSCODIUM HELPER', see docs/presentation-mode/desarrollo.md" >&2
  exit 1
fi

while IFS= read -r file; do
  if ! cmp -s "${file}" "../src/presentation/${file}"; then
    echo "warning: ${file} differs from src/presentation/" >&2
  fi
done < <( git ls-files --others --exclude-standard -- src )

git diff --no-color "${BASE}" -- src build > ../patches/90-presentation-mode.patch
git diff --stat "${BASE}" -- src build
