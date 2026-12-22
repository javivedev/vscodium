# Presentation Mode: arquitectura técnica

Base analizada: VSCodium `master` (822731d) sobre VS Code 1.143.1 (`e6468682`).

## 1. Cómo se construye VSCodium

VSCodium no contiene el código del editor. `get_repo.sh` descarga el commit de `microsoft/vscode` fijado en `upstream/stable.json`; `prepare_vscode.sh` copia `src/<calidad>/*` encima, reescribe `product.json`, aplica `patches/*.patch` en orden y ejecuta `npm ci`; `build.sh` compila con gulp.

Decisión de mantenimiento:

| Qué | Dónde | Por qué |
|---|---|---|
| Código nuevo | `src/presentation/` (sobre todo `workbench/contrib/{presentation,studentMode}/`) | Son archivos propios: una versión nueva de VS Code nunca entra en conflicto con ellos |
| Enganches en archivos de VS Code | `patches/90-presentation-mode.patch` | Un solo parche pequeño, se regenera con `dev/presentation-patch.sh` |

## 2. Qué se reutiliza

| Necesidad | Mecanismo existente |
|---|---|
| Segunda ventana nativa | `IAuxiliaryWindowService` (`workbench/services/auxiliaryWindow`): `BrowserWindow` real que comparte el renderer, y por tanto todos los servicios, con la ventana principal |
| Pantallas | `screen` de Electron en `nativeHostMainService.ts`; ya existe `onDidChangeDisplay`. Se añade `getDisplays()` |
| Pantalla completa y posición | `INativeHostService.toggleFullScreen` / `positionWindow` con `targetWindowId` |
| Editor | `CodeEditorWidget` sobre el **mismo** `ITextModel` |
| Terminal | `xterm.js` con `addon-serialize` para el estado inicial |
| Temas | `IWorkbenchThemeService.getColorThemes()` y `generateColorThemeCSS()` |
| Políticas administradas | `IPolicyService` (perfiles de macOS, registro de Windows, archivo) y `extensions.allowed` |

## 3. Alternativas evaluadas

1. **Segunda ventana principal de VSCodium.** Descartada: tiene su propio renderer, extension host y servidores de lenguaje, y habría que sincronizar por IPC cada servicio. Contradice «sin procesos duplicados».
2. **Segunda instancia de cada Part y View dentro de la ventana auxiliar.** Descartada para barras y vistas: `ExplorerView` se registra como vista única en `IExplorerService`, las vistas de árbol de extensiones tienen un único DOM que se *movería* a la otra ventana, y el estado se guarda en claves compartidas.
3. **Solo réplica del DOM.** Insuficiente: Monaco y xterm posicionan cada línea en píxeles, así que no admiten otro tamaño de fuente.
4. **Híbrida (elegida).** Ver abajo.

## 4. Diseño elegido

Todo ocurre en el renderer de la ventana principal; no hay IPC entre ventanas para el contenido.

```
Renderer de la ventana principal (un extension host, un pty por terminal)
├── Workbench del profesor (tema oscuro)
│      │ eventos de modelo, cursor, scroll   │ datos del pty    │ MutationObserver
│      ▼                                      ▼                  ▼
└── Ventana auxiliar (tema claro, inerte)
       CodeEditorWidget reales            xterm.js reales     proyección del DOM
       sobre el mismo ITextModel          solo salida         del resto del Workbench
```

- **Editores**: instancias reales de `CodeEditorWidget`. Comparten documento, así que cambios sin guardar, deshacer, diagnósticos y reemplazos no se «sincronizan»: son el mismo objeto. Se replican selección, scroll, plegado, decoraciones propias del editor y widgets.
- **Terminales**: `xterm.js` reales que reciben la misma salida que el terminal original. Nunca se conectan al pty, por lo que no pueden escribir en él ni ejecutar nada.
- **Resto del Workbench** (explorador, Git, pestañas, paneles, menús, paleta, notificaciones, diálogos): proyección en vivo del DOM que generan los componentes originales, con sus hojas de estilo originales y las variables del otro tema. No es una recreación manual: cualquier vista, también las de extensiones, aparece sin código específico.

### Dos temas sobre un mismo documento

Los tokens guardados en un `ITextModel` llevan índices de color del tema activo. Para no duplicar el documento, el editor de la presentación recibe una fuente de tokens alternativa: otro `TokenizerSyntaxTokenBackend` sobre el mismo modelo, con un registro de gramáticas TextMate cargado con el tema claro. Los tokens semánticos se reutilizan de la misma respuesta del servidor de lenguaje y solo se vuelven a colorear.

### Servicios

| Propuesta del proyecto | Implementación |
|---|---|
| PresentationService / Session / StateService | `IPresentationService`, dueño del ciclo de vida y del estado |
| PresentationWindowService | se apoya en `IAuxiliaryWindowService` |
| DisplayManagementService | `getDisplays()` + `onDidChangeDisplay` |
| EditorSynchronizationService | `EditorMirror` |
| TerminalSynchronizationService | `TerminalMirror` |
| WorkbenchSynchronizationService | `WorkbenchProjector` |
| PresentationThemeService | `PresentationTheme` |

El minimapa y la regla de vista general dibujan en un `canvas` con la paleta global; cada vista puede indicar ahora la suya.

### Modo Estudiante

`enforcedConfiguration` (`platform/configuration`) guarda los valores que impone el modo y `PolicyConfiguration` los añade a los de las políticas. Así usan el mecanismo que VS Code ya aplica por encima de `settings.json`, y una política real del administrador sigue teniendo prioridad.

## 5. Garantías

- **Orden y latencia**: los eventos se aplican en el mismo hilo y normalmente en el mismo fotograma.
- **Fuente única de verdad**: un modelo por documento, un pty por terminal, un repositorio Git por sesión.
- **Solo lectura**: la ventana proyectada descarta teclado, ratón, arrastre y foco.
- **Recuperación**: «Resynchronize Presentation» reconstruye todo; además se comprueba el contenido visible de cada terminal y se vuelve a serializar si difiere.
- **Desconexión del proyector**: solo se cierra la ventana auxiliar. La sesión queda en espera y se reabre al volver la pantalla.

## 6. Límites conocidos

- La barra de menús de macOS, el selector de archivos del sistema y las hojas de permisos son nativos y no se pueden replicar. Durante la presentación se usan menús contextuales y diálogos propios de VSCodium para que sí se vean.
- Los webviews (resultados y Markdown de notebooks, vista previa de Markdown, imágenes, páginas de extensiones) viven en iframes aislados. `getWebviewSnapshot` del servicio nativo lee su documento y sus cambios, y `WebviewMirror` los reconstruye con el tema claro en un iframe sin scripts. Las animaciones y los `canvas` se actualizan dos veces por segundo; los iframes anidados y los vídeos no se muestran.
- Los notebooks, las comparaciones de notebooks o de varios archivos y páginas como la de una extensión calculan sus posiciones para la ventana del docente. Se muestran con la misma disposición y se escalan enteros.
- La ventana usa el modo estándar del navegador (`useStandardsMode`). Una ventana auxiliar normal usa el modo de compatibilidad, donde los porcentajes de altura se calculan de otra forma.
- No se pueden detectar los secretos que se escriban en una terminal.
- Las decoraciones que una extensión define con colores fijos conservan esos colores.

## 7. Riesgos

| Riesgo | Mitigación |
|---|---|
| VS Code cambia `ViewModel` o `TextMateTokenizationFeature` | parche mínimo y pruebas |
| Coste del `MutationObserver` | procesamiento por lotes y sin observar Monaco ni xterm |
| Secretos visibles | pausa, congelado, ocultación de campos de contraseña y diálogos de autenticación |
