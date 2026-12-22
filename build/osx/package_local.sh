#!/usr/bin/env bash
# Creates a .dmg from the result of build.sh without a certificate of Apple.
#
# The app gets an ad-hoc signature, which Apple Silicon requires. It is not notarized: on other
# computers macOS asks for confirmation the first time, see docs/presentation-mode/instalacion.md
# For a signed and notarized .dmg use prepare_assets.sh with the CERTIFICATE_OSX_* variables.

set -e

cd "$( dirname "${BASH_SOURCE[0]}" )/../.."

APP_NAME="${APP_NAME:-VSCodium}"
VSCODE_ARCH="${VSCODE_ARCH:-arm64}"
APP="VSCode-darwin-${VSCODE_ARCH}/${APP_NAME}.app"
VERSION="${RELEASE_VERSION:-$( plutil -extract CFBundleShortVersionString raw "${APP}/Contents/Info.plist" )}"
DMG="assets/${APP_NAME}-Presentation.${VSCODE_ARCH}.${VERSION}.dmg"

NAME="${APP_NAME} Presentation"
TARGET="VSCode-darwin-${VSCODE_ARCH}/presentation/${NAME}.app"

# Its own name, identifier and folders: it can be installed and used next to the regular
# version, without sharing settings, extensions or the running instance.
echo "+ creating ${TARGET}"
rm -rf "$( dirname "${TARGET}" )"
mkdir -p "$( dirname "${TARGET}" )"
ditto "${APP}" "${TARGET}"

RESOURCES="${TARGET}/Contents/Resources/app"
APPLICATION_NAME="$( jq -r '.applicationName' "${RESOURCES}/product.json" )"
BUNDLE_ID="$( jq -r '.darwinBundleIdentifier' "${RESOURCES}/product.json" ).presentation"
URL_PROTOCOL="$( jq -r '.urlProtocol' "${RESOURCES}/product.json" )-presentation"

jsonTmp="$( jq --arg name "${NAME}" --arg id "${BUNDLE_ID}" --arg url "${URL_PROTOCOL}" --arg cli "${APPLICATION_NAME}-presentation" \
  '.nameShort = $name | .nameLong = $name | .darwinBundleIdentifier = $id | .urlProtocol = $url | .applicationName = $cli | .dataFolderName += "-presentation" | .sharedDataFolderName += "-presentation"' \
  "${RESOURCES}/product.json" )"
echo "${jsonTmp}" > "${RESOURCES}/product.json"
mv "${RESOURCES}/bin/${APPLICATION_NAME}" "${RESOURCES}/bin/${APPLICATION_NAME}-presentation"

PLIST="${TARGET}/Contents/Info.plist"
plutil -replace CFBundleName -string "${NAME}" "${PLIST}"
plutil -replace CFBundleDisplayName -string "${NAME}" "${PLIST}"
plutil -replace CFBundleIdentifier -string "${BUNDLE_ID}" "${PLIST}"
plutil -replace CFBundleURLTypes.0.CFBundleURLName -string "${NAME}" "${PLIST}"
plutil -replace CFBundleURLTypes.0.CFBundleURLSchemes.0 -string "${URL_PROTOCOL}" "${PLIST}"

# Electron finds its helpers by the name of the application
for helper in "${TARGET}/Contents/Frameworks/${APP_NAME} Helper"*.app; do
  old="$( basename "${helper}" .app )"
  new="${NAME}${old#"${APP_NAME}"}"
  plist="${helper}/Contents/Info.plist"
  mv "${helper}/Contents/MacOS/${old}" "${helper}/Contents/MacOS/${new}"
  plutil -replace CFBundleExecutable -string "${new}" "${plist}"
  plutil -replace CFBundleName -string "${new}" "${plist}"
  plutil -replace CFBundleIdentifier -string "${BUNDLE_ID}.$( plutil -extract CFBundleIdentifier raw "${plist}" | sed 's/.*\.//' )" "${plist}"
  mv "${helper}" "${TARGET}/Contents/Frameworks/${new}.app"
done

echo "+ signing"
codesign --force --deep --sign - "${TARGET}"
codesign --verify --deep --strict "${TARGET}"

echo "+ creating ${DMG}"
STAGING="$( mktemp -d )"
trap 'rm -rf "${STAGING}"' EXIT
cp -Rc "${TARGET}" "${STAGING}/" 2>/dev/null || ditto "${TARGET}" "${STAGING}/${NAME}.app"
ln -s /Applications "${STAGING}/Applications"

mkdir -p assets
rm -f "${DMG}"
hdiutil create -quiet -volname "${NAME}" -srcfolder "${STAGING}" -fs APFS -format ULFO "${DMG}"
hdiutil verify -quiet "${DMG}"
( cd assets && shasum -a 256 "$( basename "${DMG}" )" | tee "$( basename "${DMG}" ).sha256" )
