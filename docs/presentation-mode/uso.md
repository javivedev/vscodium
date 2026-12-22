# Guía de uso

## Empezar

1. Conecta el proyector como **pantalla extendida**, no duplicada.
2. Pulsa **Present**, el icono de la pantalla de proyección a la derecha de la barra de estado. También puedes ejecutar **View: Start Presentation** desde la paleta de comandos o el menú **View → Presentation Mode**.
3. Si hay más de una pantalla externa, elige cuál usar. La elección se recuerda.

Mientras presentas, la barra de estado muestra **Presenting** (al pulsarlo se pausa) y un cuadrado que detiene la presentación. Los nombres de los comandos están en inglés.

| Comando | Atajo (macOS) |
|---|---|
| Start Presentation | `⌘K ⌥P` |
| Stop Presentation | `⌘K ⌥X` |
| Pause / Resume Presentation | `⌘K ⌥U` |
| Zoom In / Zoom Out Presentation | `⌘K ⌥=` / `⌘K ⌥-` |
| Reset Presentation Zoom | `⌘K ⌥0` |
| Select Presentation Display | |
| Toggle Presentation Full Screen | |
| Change Presentation Theme | |
| Resynchronize Presentation | |
| Presentation Settings | |

En Windows y Linux, `Ctrl` sustituye a `⌘` y `Alt` a `⌥`. Todos se pueden cambiar en los atajos de teclado.

## Zoom

Junto a **Present** están los botones **−** y **+**, con el porcentaje en medio. Cambian solo el tamaño de lo que ve la clase; al pulsar el porcentaje se vuelve al 100 %. Tu ventana conserva su propio zoom con `⌘+` y `⌘−`, y no afecta al proyector.

Si un notebook o una página ampliados no caben a lo ancho, la vista sigue al cursor o al puntero.

## Qué ve la clase

Editores (también sin guardar), notebooks con sus resultados y gráficas, vista previa de Markdown, imágenes, cursor, selección, desplazamiento, plegado, búsqueda, diferencias, terminales, explorador, control de código fuente, paneles, paleta de comandos, menús contextuales, notificaciones, diálogos y el puntero del ratón. La ventana del proyector es de solo lectura.

Con una letra mayor caben menos líneas y columnas. La presentación se desplaza sola para que la línea del cursor quede siempre a la vista.

## Ajustes

| Ajuste | Valor inicial | Efecto |
|---|---|---|
| `presentation.enabled` | `true` | Permite usar el modo |
| `presentation.theme` | `Light Modern` | Tema del proyector |
| `presentation.zoom` | `100` | Zoom de toda la presentación, en porcentaje. Lo cambian los botones |
| `presentation.editor.fontSize` | `24` | Letra de los editores |
| `presentation.terminal.fontSize` | `22` | Letra de las terminales |
| `presentation.terminal.matchPresentationSize` | `true` | Limita las columnas y filas de la terminal a las que caben en el proyector. También afecta a tu terminal mientras presentas. Si lo desactivas, se reduce la letra del proyector |
| `presentation.window.zoomLevel` | `1` | Tamaño de barras, vistas y menús |
| `presentation.fullscreen` | `true` | Abre a pantalla completa |
| `presentation.cursorStyle` | `highlighted` | Cursor grueso o normal |
| `presentation.sync.cursor`, `.pointer`, `.editor`, `.terminal`, `.explorer`, `.git`, `.panels`, `.notifications` | `true` | Qué partes se muestran |
| `presentation.pauseMode` | `freeze` | En pausa: congelar la última vista o pantalla neutra (`neutral`) |
| `presentation.privacy.hideAuthentication` | `true` | Oculta campos de contraseña y avisos de inicio de sesión |

Tu tema, tu letra y el resto de tus preferencias no se modifican. Mientras presentas, y solo en memoria, los menús contextuales y los diálogos usan el estilo propio de VSCodium en lugar del de macOS, para que la clase pueda verlos.

## Privacidad

**Pausa la presentación antes de escribir o mostrar algo privado.** VSCodium no puede saber si un texto de la terminal o de un archivo es un secreto. Las contraseñas que un programa pide en la terminal sin mostrarlas tampoco aparecen en el proyector, pero un token pegado en un comando sí.

Los diálogos de autenticación se reconocen por su texto (en español y en inglés). Un diálogo redactado de otra forma puede no reconocerse.

## Si se desconecta el proyector

Tu ventana sigue igual: no se pierden archivos ni terminales. La barra de estado indica **No display** y la presentación vuelve sola cuando la pantalla reaparece. También puedes pulsar ahí para elegir otra.

Si algo se ve distinto en el proyector, usa **Resynchronize Presentation**.

## Qué no se puede mostrar

- **Elementos del sistema operativo**: la barra de menús de macOS, los selectores de archivos nativos que abran otros programas, las peticiones de permisos y las notificaciones del sistema.
- **Contenido web dentro de otro**: los notebooks, la vista previa de Markdown, las imágenes y las páginas de extensiones sí se ven. No se ven los vídeos ni las páginas web incrustadas dentro de ellos (por ejemplo, un `IFrame` de Jupyter), y las gráficas animadas se actualizan dos veces por segundo.
- **Tamaño de los notebooks**: al 100 %, el notebook ocupa todo el ancho del proyector y conserva la disposición de tu pantalla. Por eso `presentation.editor.fontSize` no le afecta, y es lo único cuyo tamaño también cambia con tu zoom. Usa los botones **−** y **+** para ajustarlo.
- **Colores fijos**: una extensión que decore con colores escritos a mano conserva esos colores en el tema claro.
- **Otras ventanas**: solo se presenta la ventana desde la que se inicia. Los editores movidos a una ventana flotante no se ven.
