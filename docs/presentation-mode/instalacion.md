# Instalación en macOS (Apple Silicon)

1. Abre el archivo `VSCodium-Presentation.arm64.<versión>.dmg`.
2. Arrastra **VSCodium Presentation** a **Applications**.
3. Expulsa el disco y abre VSCodium Presentation.

Se puede instalar y usar junto al VSCodium oficial: tiene otro nombre, otro identificador y sus propias carpetas. Por eso empieza **sin tus ajustes ni extensiones**. Para llevarlos, exporta un perfil en el VSCodium oficial (**Profiles: Export Profile**) e impórtalo en este.

## Primer arranque en otro ordenador

El `.dmg` local lleva una firma *ad hoc*, sin certificado de Apple ni notarización. En el Mac donde se compiló se abre con normalidad. En un Mac que lo haya descargado, macOS bloqueará el primer arranque: abre **Ajustes del Sistema → Privacidad y seguridad** y pulsa **Abrir igualmente**. Para distribuirlo sin ese paso hace falta una cuenta de Apple Developer (ver [desarrollo.md](desarrollo.md#firma-y-notarización)).

## Actualizaciones

Las actualizaciones automáticas están desactivadas a propósito: el canal de VSCodium instalaría la versión oficial, que no incluye el modo presentación. Para actualizar, instala un `.dmg` nuevo.

## Desinstalar

Borra la aplicación y sus carpetas: `~/Library/Application Support/VSCodium Presentation`, `~/.vscode-oss-presentation` y `~/.vscode-oss-shared-presentation`.
