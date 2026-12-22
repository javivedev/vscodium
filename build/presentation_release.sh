#!/usr/bin/env bash
# Publishes the installers of the last correct builds of master as a release. The files have the same
# name in every release, because the README links to them. Used by presentation-release.yml.
#
#   GH_REPO=owner/name build/presentation_release.sh
#
# Without the installer of macOS for the same commit, the release stays as a draft.

set -euo pipefail

FILES="$( mktemp -d )"
OUT="${FILES}/release"
mkdir -p "${OUT}"

# only pushes: a run by hand can include changes of VSCodium that are not accepted yet
last_run() {
  gh run list --workflow "$1" --branch master --event push --status success --limit 50 \
    --json databaseId,headSha --jq "[.[]$2][0] | select(.) | \"\(.databaseId) \(.headSha)\""
}

# keeps exactly one file per pattern
add() {
  local found
  found="$( find "${FILES}" -path "${OUT}" -prune -o -type f -name "$1" -print )"
  if [[ -z "${found}" || "${found}" == *$'\n'* ]]; then
    echo "::error::Expected one file for $1, found: ${found:-none}"
    exit 1
  fi
  mv "${found}" "${OUT}/VSCodium-Presentation-$2"
}

read -r RUN COMMIT < <( last_run presentation-packages.yml "" ) || {
  echo "::error::There is no correct run of 'Presentation Mode - Linux & Windows' yet"
  exit 1
}
echo "Linux and Windows: run ${RUN}, commit ${COMMIT}"
gh run download "${RUN}" --dir "${FILES}/packages" --pattern "VSCodium-Presentation-*"

VERSION="$( find "${FILES}/packages" -name "VSCodium-Presentation-linux-x64-*.tar.gz" -exec basename {} .tar.gz \; )"
VERSION="${VERSION#VSCodium-Presentation-linux-x64-}"
[[ "${VERSION}" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "::error::Unknown version '${VERSION}'"; exit 1; }

add "codium-presentation_*_amd64.deb" linux-x64.deb
add "codium-presentation_*_arm64.deb" linux-arm64.deb
add "codium-presentation-*.x86_64.rpm" linux-x64.rpm
add "codium-presentation-*.aarch64.rpm" linux-arm64.rpm
for ARCH in x64 arm64; do
  add "VSCodium-Presentation-linux-${ARCH}-*.tar.gz" "linux-${ARCH}.tar.gz"
  add "VSCodium-PresentationUserSetup-${ARCH}-*.exe" "windows-${ARCH}.exe"
  add "VSCodium-PresentationSetup-${ARCH}-*.exe" "windows-${ARCH}-all-users.exe"
  add "VSCodium-Presentation-win32-${ARCH}-*.zip" "windows-${ARCH}.zip"
done

STATE="--latest"
if read -r RUN _ < <( last_run presentation-mode.yml " | select(.headSha == \"${COMMIT}\")" ); then
  echo "macOS: run ${RUN}"
  gh run download "${RUN}" --dir "${FILES}/macos" --name VSCodium-Presentation-arm64
  add "VSCodium-Presentation.arm64.*.dmg" macos-arm64.dmg
else
  echo "::warning::There is no installer of macOS for ${COMMIT}. The release is a draft: add VSCodium-Presentation-macos-arm64.dmg and publish it."
  STATE="--draft"
fi

( cd "${OUT}" && sha256sum -- * > SHA256SUMS.txt )

cat > "${FILES}/notes.md" <<EOF
Instaladores de VSCodium Presentation ${VERSION}.

| Sistema | Intel o AMD | ARM |
|---|---|---|
| Windows | \`windows-x64.exe\` | \`windows-arm64.exe\` |
| Debian, Ubuntu | \`linux-x64.deb\` | \`linux-arm64.deb\` |
| Fedora, RHEL | \`linux-x64.rpm\` | \`linux-arm64.rpm\` |
| macOS | no disponible | \`macos-arm64.dmg\` |

Pasos y avisos del primer arranque: [guía de instalación](https://github.com/${GH_REPO}/blob/master/docs/presentation-mode/instalacion.md).
EOF

gh release create "presentation-${VERSION}" "${OUT}"/* "${STATE}" --target "${COMMIT}" \
  --title "VSCodium Presentation ${VERSION}" --notes-file "${FILES}/notes.md"
