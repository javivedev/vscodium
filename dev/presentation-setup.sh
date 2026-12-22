#!/usr/bin/env bash
# Prepares vscode/ for the development of Presentation Mode, after prepare_vscode.sh.
#
# Commits everything except patches/90-presentation-mode.patch, so that `git diff` in vscode/
# shows the changes that belong to that patch. See docs/presentation-mode/desarrollo.md

set -e

cd "$( dirname "${BASH_SOURCE[0]}" )/../vscode"

PATCH="../patches/90-presentation-mode.patch"

git apply -R --ignore-whitespace "${PATCH}"
git add -A
( cd ../src/presentation && find . -type f ! -name .DS_Store ) | sed 's|^\./||' | git reset -q --pathspec-from-file=-
git -c user.name=dev -c user.email=dev@localhost commit -q --no-verify --allow-empty -m "VSCODIUM HELPER: patched baseline"
git apply --ignore-whitespace "${PATCH}"
git diff --stat | tail -1
