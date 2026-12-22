#!/usr/bin/env bash
# Gives the application its own name, identifiers and folders, so that it can be installed and used
# next to the regular VSCodium. Used by prepare_vscode.sh, in vscode/, when PRESENTATION_EDITION=yes.
#
# On macOS build/osx/package_local.sh does the same with the finished application.

NAME="VSCodium Presentation"
ID="codium-presentation"

jsonTmp=$( jq --arg name "${NAME}" --arg id "${ID}" '
  .nameShort = $name
  | .nameLong = $name
  | .applicationName = $id
  | .dataFolderName += "-presentation"
  | .sharedDataFolderName += "-presentation"
  | .urlProtocol = "vscodium-presentation"
  | .serverApplicationName = "codium-server-presentation"
  | .serverDataFolderName += "-presentation"
  | .tunnelApplicationName = "codium-presentation-tunnel"
  | .linuxDesktopName = $id
  | .linuxIconName = "vscodium-presentation"
  | .win32DirName = $name
  | .win32NameVersion = $name
  | .win32ShellNameShort = $name
  | .win32RegValueName = "VSCodiumPresentation"
  | .win32AppUserModelId = "VSCodium.VSCodiumPresentation"
  | .win32MutexName = "vscodiumpresentation"
  | .win32TunnelMutex = "vscodiumpresentation-tunnel"
  | .win32TunnelServiceMutex = "vscodiumpresentation-tunnelservice"
  | .win32x64AppId = "{{9FF5FF66-2917-4AC9-8BFF-361A275A3EC3}"
  | .win32arm64AppId = "{{5458FF58-0513-489D-850E-2A3DABD9F49B}"
  | .win32x64UserAppId = "{{AF9C172F-4BCA-492D-BD03-EFA2E30499E1}"
  | .win32arm64UserAppId = "{{95EDD354-BF26-4977-9F19-A349D78027F5}"
' product.json )
echo "${jsonTmp}" > product.json && unset jsonTmp

if [[ "${OS_NAME}" == "linux" ]]; then
  # every application that is not the open source one adds the package repository of Microsoft
  sed -i "s/!= \"codium\" \]/!= \"${ID}\" ]/" resources/linux/debian/postinst.template
  grep -q "!= \"${ID}\" \]" resources/linux/debian/postinst.template

  # Wayland does not let an application choose the display of its windows, XWayland does
  sed -i '/^ELECTRON=/r /dev/stdin' resources/linux/bin/code.sh <<'EOF'
if [ "$XDG_SESSION_TYPE" = "wayland" ] && [ -n "$DISPLAY" ]; then
  case "$1 $*" in
    "tunnel "* | "serve-web "* | "agent "* | *--ozone-platform* ) ;;
    * ) set -- --ozone-platform=x11 "$@" ;;
  esac
fi
EOF
  grep -q "ozone-platform=x11" resources/linux/bin/code.sh

  # start with that script from the menu too
  sed -i "s|@@EXEC@@|/usr/bin/@@NAME@@ --force-user-env|" resources/linux/code.desktop resources/linux/code-url-handler.desktop
elif [[ "${OS_NAME}" == "windows" ]]; then
  sed -i "s|ShortDisplayName=\"[^\"]*\"|ShortDisplayName=\"${NAME}\"|" resources/win32/VisualElementsManifest.xml
fi
