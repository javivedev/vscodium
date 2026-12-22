# VSCodium Presentation Mode

Una versión de [VSCodium](https://github.com/VSCodium/vscodium) para enseñar programación. Tú trabajas en modo oscuro en tu pantalla y la clase ve en el proyector una segunda ventana de VSCodium, en modo claro y con letra grande, que sigue en directo lo que haces.

![A la izquierda, la ventana del profesor en modo oscuro. A la derecha, la misma clase en el proyector, en modo claro](../docs/presentation-mode/presentacion.png)

## Para qué sirve

Al duplicar la pantalla, la clase ve tu tema oscuro y tu tamaño de letra, que en un proyector se leen mal. Aquí cada pantalla tiene su tema, su letra y su zoom, sin compartir vídeo ni cambiar tus ajustes.

## Funciones

### Modo presentación

- **Un clic para proyectar:** el botón **Present** de la barra de estado abre la presentación en la otra pantalla. El cuadrado de al lado la detiene.
- **Zoom independiente:** los botones **−** y **+** cambian solo el proyector. `⌘+` y `⌘−` (`Ctrl` en Linux y Windows) siguen siendo los de tu ventana.
- **Todo en directo:** editores, cursor, terminal, explorador, Git, búsqueda, paneles, menús y notificaciones.
- **Notebooks y vistas web:** Markdown, tablas, gráficas, resultados, imágenes y páginas de extensiones, también en modo claro.
- **Pausa y privacidad:** puedes congelar la vista o mostrar una pantalla neutra. Los campos de contraseña y los avisos de inicio de sesión se ocultan.
- **Solo lectura:** en la ventana del proyector no se puede escribir.
- **Sin conexión:** todo ocurre en tu ordenador.

> [!WARNING]
> Los secretos que escribas o muestres en la terminal o en un archivo **sí se ven** en el proyector. Pausa la presentación antes de abrirlos.

### Modo Estudiante

Es independiente del modo presentación. Quita las sugerencias automáticas y la IA para que el alumno escriba el código, y mantiene Git, la terminal, el depurador y los errores. Un administrador puede imponerlo con una política.

## Descargar e instalar

| Sistema | Intel o AMD (x64) | ARM (arm64) |
|---|---|---|
| **Windows** | [Instalador .exe](https://github.com/javivedev/vscodium/releases/latest/download/VSCodium-Presentation-windows-x64.exe) | [Instalador .exe](https://github.com/javivedev/vscodium/releases/latest/download/VSCodium-Presentation-windows-arm64.exe) |
| **macOS** | no disponible | [Imagen .dmg](https://github.com/javivedev/vscodium/releases/latest/download/VSCodium-Presentation-macos-arm64.dmg) (Apple Silicon) |
| **Debian, Ubuntu** | [Paquete .deb](https://github.com/javivedev/vscodium/releases/latest/download/VSCodium-Presentation-linux-x64.deb) | [Paquete .deb](https://github.com/javivedev/vscodium/releases/latest/download/VSCodium-Presentation-linux-arm64.deb) |
| **Fedora, RHEL** | [Paquete .rpm](https://github.com/javivedev/vscodium/releases/latest/download/VSCodium-Presentation-linux-x64.rpm) | [Paquete .rpm](https://github.com/javivedev/vscodium/releases/latest/download/VSCodium-Presentation-linux-arm64.rpm) |
| **Otros Linux** | [Archivo .tar.gz](https://github.com/javivedev/vscodium/releases/latest/download/VSCodium-Presentation-linux-x64.tar.gz) | [Archivo .tar.gz](https://github.com/javivedev/vscodium/releases/latest/download/VSCodium-Presentation-linux-arm64.tar.gz) |

- **Windows:** abre el `.exe`. Como no está firmado, Windows avisará: pulsa **Más información → Ejecutar de todas formas**.
- **macOS:** abre el `.dmg` y arrastra la aplicación a **Applications**. La primera vez macOS la bloqueará: ve a **Ajustes del Sistema → Privacidad y seguridad** y pulsa **Abrir igualmente**.
- **Debian y Ubuntu:** `sudo apt install ./VSCodium-Presentation-linux-x64.deb`
- **Fedora y RHEL:** `sudo dnf install ./VSCodium-Presentation-linux-x64.rpm`

En ARM, cambia `x64` por `arm64`. Después conecta el proyector y pulsa **Present**, abajo a la derecha.

Convive con el VSCodium normal y tiene sus propios ajustes y extensiones. Hay más detalles en la [guía de instalación](../docs/presentation-mode/instalacion.md), y todas las versiones están en [Releases](https://github.com/javivedev/vscodium/releases).

## Documentación

| Guía | Contenido |
|---|---|
| [Instalación](../docs/presentation-mode/instalacion.md) | Instalar, primer arranque y desinstalar |
| [Uso](../docs/presentation-mode/uso.md) | Comandos, ajustes, privacidad y lo que no se puede mostrar |
| [Modo Estudiante](../docs/presentation-mode/modo-estudiante.md) | Ajustes, políticas y límites |
| [Desarrollo](../docs/presentation-mode/desarrollo.md) | Compilar, probar y actualizar |
| [Arquitectura](../docs/presentation-mode/arquitectura.md) | Cómo funciona por dentro |

## Relación con VSCodium

Este fork no es un proyecto oficial de VSCodium ni de Microsoft. Conserva sus scripts y parches, y añade su código en `src/presentation/` y `patches/90-presentation-mode.patch`. Las novedades de VSCodium llegan como pull request y se revisan antes de aceptarlas.

El [README original](../README.md) explica VSCodium. La licencia es [MIT](../LICENSE), con los avisos de sus autores.
