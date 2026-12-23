<div align="center">
   <br />
   <img src="../icons/stable/codium_cnl.svg" alt="Logotipo de VSCodium" width="140" />
   <h1>VSCodium Presentation</h1>
   <h3>El editor para dar clase de programación con proyector</h3>
</div>

<div align="center">

[![versión](https://img.shields.io/badge/dynamic/regex?url=https%3A%2F%2Fapi.github.com%2Frepos%2Fjavivedev%2Fvscodium%2Freleases%2Flatest&search=%22tag_name%22%3A%5Cs%2A%22presentation-%28%5B%5E%22%5D%2B%29&replace=%241&label=versi%C3%B3n&color=blue)](https://github.com/javivedev/vscodium/releases/latest)
[![basado en VS Code](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2Fjavivedev%2Fvscodium%2Fmaster%2Fupstream%2Fstable.json&query=%24.tag&label=basado%20en%20VS%20Code&color=007acc)](../upstream/stable.json)
[![licencia](https://img.shields.io/github/license/javivedev/vscodium?label=licencia)](../LICENSE)
[![Windows y Linux](https://img.shields.io/github/actions/workflow/status/javivedev/vscodium/presentation-packages.yml?branch=master&event=push&label=Windows%20y%20Linux)](https://github.com/javivedev/vscodium/actions/workflows/presentation-packages.yml)
[![macOS](https://img.shields.io/github/actions/workflow/status/javivedev/vscodium/presentation-mode.yml?branch=master&event=push&label=macOS)](https://github.com/javivedev/vscodium/actions/workflows/presentation-mode.yml)

[Descargar](#descargar) · [Primeros pasos](#primeros-pasos) · [Funciones](#funciones) · [Documentación](#documentación) · [Versiones](https://github.com/javivedev/vscodium/releases)

</div>

Trabajas en modo oscuro en tu pantalla y la clase ve en el proyector una segunda ventana de [VSCodium](https://github.com/VSCodium/vscodium), en modo claro y con letra grande, que sigue en directo lo que haces. Cada pantalla tiene su tema, su letra y su zoom, sin compartir vídeo ni cambiar tus ajustes.

![A la izquierda, la ventana del profesor en modo oscuro. A la derecha, la misma clase en el proyector, en modo claro y con letra más grande](../docs/presentation-mode/presentacion.png)

## Descargar

Estos enlaces siempre descargan la última versión.

| Sistema | Intel o AMD (x64) | ARM (arm64) |
|---|---|---|
| **Windows** | [Instalador `.exe`](https://github.com/javivedev/vscodium/releases/latest/download/VSCodium-Presentation-windows-x64.exe) | [Instalador `.exe`](https://github.com/javivedev/vscodium/releases/latest/download/VSCodium-Presentation-windows-arm64.exe) |
| **macOS** | no disponible | [Imagen `.dmg`](https://github.com/javivedev/vscodium/releases/latest/download/VSCodium-Presentation-macos-arm64.dmg) (Apple Silicon) |
| **Debian, Ubuntu** | [Paquete `.deb`](https://github.com/javivedev/vscodium/releases/latest/download/VSCodium-Presentation-linux-x64.deb) | [Paquete `.deb`](https://github.com/javivedev/vscodium/releases/latest/download/VSCodium-Presentation-linux-arm64.deb) |
| **Fedora, RHEL** | [Paquete `.rpm`](https://github.com/javivedev/vscodium/releases/latest/download/VSCodium-Presentation-linux-x64.rpm) | [Paquete `.rpm`](https://github.com/javivedev/vscodium/releases/latest/download/VSCodium-Presentation-linux-arm64.rpm) |
| **Otros Linux** | [Archivo `.tar.gz`](https://github.com/javivedev/vscodium/releases/latest/download/VSCodium-Presentation-linux-x64.tar.gz) | [Archivo `.tar.gz`](https://github.com/javivedev/vscodium/releases/latest/download/VSCodium-Presentation-linux-arm64.tar.gz) |

El instalador de Windows para todos los usuarios, el `.zip` y las [huellas SHA-256](https://github.com/javivedev/vscodium/releases/latest/download/SHA256SUMS.txt) están en la [última versión](https://github.com/javivedev/vscodium/releases/latest).

### Instalar

- **Windows:** abre el `.exe`. Windows avisará de que no está firmado: pulsa **Más información → Ejecutar de todas formas**.
- **macOS:** abre el `.dmg` y arrastra la aplicación a **Applications**. macOS bloqueará el primer arranque: ve a **Ajustes del Sistema → Privacidad y seguridad** y pulsa **Abrir igualmente**.
- **Debian y Ubuntu:** `sudo apt install ./VSCodium-Presentation-linux-x64.deb`
- **Fedora y RHEL:** `sudo dnf install ./VSCodium-Presentation-linux-x64.rpm`

En Linux con ARM, cambia `x64` por `arm64`. Convive con el VSCodium normal, con sus propios ajustes y extensiones. No se actualiza solo: para actualizar, instala la versión nueva encima. Hay más detalles en la [guía de instalación](../docs/presentation-mode/instalacion.md).

## Primeros pasos

1. Conecta el proyector como **pantalla extendida**, no duplicada.
2. Pulsa **Present**, a la derecha de la barra de estado.
3. Ajusta el tamaño que ve la clase con **−** y **+**, junto al mismo botón.

| Acción | macOS | Windows y Linux |
|---|---|---|
| Empezar la presentación | `⌘K ⌥P` | `Ctrl+K Alt+P` |
| Pausar o reanudar | `⌘K ⌥U` | `Ctrl+K Alt+U` |
| Detener | `⌘K ⌥X` | `Ctrl+K Alt+X` |

## Funciones

### Modo presentación

| Función | Qué hace |
|---|---|
| **Todo en directo** | Editores, cursor, terminal, explorador, Git, búsqueda, paneles, menús y notificaciones |
| **Notebooks y vistas web** | Markdown, tablas, gráficas, resultados, imágenes y páginas de extensiones, también en modo claro |
| **Zoom independiente** | **−** y **+** cambian solo el proyector. El zoom de tu ventana sigue siendo tuyo |
| **Pausa** | Congela la vista o muestra una pantalla neutra |
| **Privacidad** | Oculta los campos de contraseña y los avisos de inicio de sesión |
| **Solo lectura** | En la ventana del proyector no se puede escribir |
| **Sin conexión** | La presentación funciona entera en tu ordenador |

> [!WARNING]
> Los secretos que escribas o muestres en la terminal o en un archivo **sí se ven** en el proyector. Pausa la presentación antes de abrirlos.

### Modo Estudiante

Quita las sugerencias automáticas y la IA para que el alumno escriba el código, y mantiene Git, la terminal, el depurador y los errores. Es independiente del modo presentación, y un administrador puede imponerlo con una política.

## Documentación

| Guía | Contenido |
|---|---|
| [Instalación](../docs/presentation-mode/instalacion.md) | Instalar, primer arranque y desinstalar |
| [Uso](../docs/presentation-mode/uso.md) | Comandos, ajustes, privacidad y lo que no se puede mostrar |
| [Modo Estudiante](../docs/presentation-mode/modo-estudiante.md) | Ajustes, políticas y límites |
| [Desarrollo](../docs/presentation-mode/desarrollo.md) | Compilar, probar, publicar y actualizar |
| [Arquitectura](../docs/presentation-mode/arquitectura.md) | Cómo funciona por dentro |

## Relación con VSCodium

Este fork no es un proyecto oficial de VSCodium ni de Microsoft. Conserva los scripts y parches de VSCodium, que explica su [README original](../README.md), y añade su código en `src/presentation/` y `patches/90-presentation-mode.patch`.

## Licencia

[MIT](../LICENSE), con los avisos de sus autores.
