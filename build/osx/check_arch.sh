#!/usr/bin/env bash
# Fails when a binary of the application cannot run on the given processor.
#
#   build/osx/check_arch.sh path/to/Application.app arm64|x64

set -euo pipefail

APP="$1"
ARCH="${2/x64/x86_64}"
COUNT=0
WRONG=0

while IFS= read -r -d '' FILE; do
  ARCHS="$( lipo -archs "${FILE}" 2>/dev/null )" || continue
  COUNT=$(( COUNT + 1 ))
  if [[ " ${ARCHS} " != *" ${ARCH} "* ]]; then
    echo "${ARCHS}: ${FILE#"${APP}"/}"
    WRONG=$(( WRONG + 1 ))
  fi
done < <( find "${APP}" -type f \( -name "*.node" -o -name "*.dylib" -o -perm -u+x \) -print0 )

echo "${COUNT} binaries, ${WRONG} without ${ARCH}"
[[ "${COUNT}" -gt 0 && "${WRONG}" -eq 0 ]]
