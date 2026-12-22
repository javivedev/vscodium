# Instalación

Los instaladores están en la [última versión publicada](https://github.com/javivedev/vscodium/releases/latest).

| Procesador | Archivos |
|---|---|
| Intel o AMD de 64 bits | los que llevan `x64` |
| ARM de 64 bits | los que llevan `arm64` |

Se puede instalar y usar junto al VSCodium oficial: tiene otro nombre, otro identificador y sus propias carpetas. Por eso empieza **sin tus ajustes ni extensiones**. Para llevarlos, exporta un perfil en el VSCodium oficial (**Profiles: Export Profile**) e impórtalo en este.

## macOS (solo Apple Silicon)

1. Abre el archivo `VSCodium-Presentation-macos-arm64.dmg`.
2. Arrastra **VSCodium Presentation** a **Applications**.
3. Expulsa el disco y abre VSCodium Presentation.

### Primer arranque en otro Mac

El `.dmg` lleva una firma *ad hoc*, sin certificado de Apple ni notarización. En el Mac donde se compiló se abre con normalidad. En un Mac que lo haya descargado, macOS bloqueará el primer arranque: abre **Ajustes del Sistema → Privacidad y seguridad** y pulsa **Abrir igualmente**. Para distribuirlo sin ese paso hace falta una cuenta de Apple Developer (ver [desarrollo.md](desarrollo.md#firma-y-notarización)).

## Linux

| Distribución | Instalación |
|---|---|
| Debian, Ubuntu y derivadas | `sudo apt install ./VSCodium-Presentation-linux-<procesador>.deb` |
| Fedora, RHEL y derivadas | `sudo dnf install ./VSCodium-Presentation-linux-<procesador>.rpm` |
| Otras | descomprime el `.tar.gz` y ejecuta `bin/codium-presentation` |

Aparece en el menú como **VSCodium Presentation** y en la terminal como `codium-presentation`. No añade ningún repositorio al sistema.

En una sesión **Wayland** se ejecuta mediante XWayland, porque Wayland no deja que una aplicación elija en qué pantalla abre su ventana y la presentación podría aparecer en la tuya. Con un escalado fraccionario, el texto puede verse algo menos nítido.

## Windows

Ejecuta `VSCodium-Presentation-windows-<procesador>.exe`. Lo instala solo para tu usuario y no pide permisos de administrador. El que termina en `all-users.exe` lo instala para todos, y el `.zip` se usa sin instalar.

El instalador no está firmado, así que SmartScreen avisará la primera vez: pulsa **Más información → Ejecutar de todas formas**.

## Actualizaciones

Las actualizaciones automáticas están desactivadas a propósito: el canal de VSCodium instalaría la versión oficial, que no incluye el modo presentación. Para actualizar, instala la versión nueva encima.

## Desinstalar

| Sistema | Aplicación | Ajustes y extensiones |
|---|---|---|
| macOS | Bórrala de **Applications** | `~/Library/Application Support/VSCodium Presentation` |
| Linux | `sudo apt remove codium-presentation` o `sudo dnf remove codium-presentation` | `~/.config/VSCodium Presentation` |
| Windows | **Configuración → Aplicaciones** | `%APPDATA%\VSCodium Presentation` |

En los tres, borra también `.vscode-oss-presentation` y `.vscode-oss-shared-presentation` de tu carpeta personal.
