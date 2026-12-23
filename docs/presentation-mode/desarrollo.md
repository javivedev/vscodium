# Compilar, probar y actualizar

## Dónde está cada cosa

| Ruta | Contenido |
|---|---|
| `src/presentation/` | Archivos nuevos. `prepare_vscode.sh` los copia a `vscode/` |
| `patches/90-presentation-mode.patch` | Cambios en archivos originales de VS Code |
| `test/presentation-mode/e2e.mjs` | Prueba completa de los escenarios de aceptación |
| `dev/presentation-setup.sh`, `dev/presentation-patch.sh` | Preparar `vscode/` y regenerar el parche |
| `build/osx/package_local.sh` | Crear el `.dmg` sin certificado |

## Compilar la aplicación

Requisitos: macOS en Apple Silicon, herramientas de línea de comandos de Xcode, `jq`, la versión de Node de `.nvmrc` y unos 15 GB libres. Rust solo hace falta si se quita `SHOULD_BUILD_CLI=no`; sin él la aplicación no incluye los túneles remotos.

```bash
SHOULD_BUILD_CLI=no SHOULD_BUILD_REH=no SHOULD_BUILD_REH_WEB=no DISABLE_UPDATE=yes ./dev/build.sh
./build/osx/package_local.sh
```

**`dev/build.sh` borra `vscode/` antes de empezar.** Si has cambiado algo ahí, ejecuta antes `dev/presentation-patch.sh`. El resultado queda en `VSCode-darwin-arm64/VSCodium.app`. `package_local.sh` crea a partir de ella `VSCode-darwin-arm64/presentation/VSCodium Presentation.app`, con nombre, identificador y carpetas propios, y el `.dmg` en `assets/`. `DISABLE_UPDATE=yes` evita que el canal oficial reemplace esta versión.

### Firma y notarización

`prepare_assets.sh` ya firma y notariza si se definen las variables `CERTIFICATE_OSX_*`, como en VSCodium. Hace falta una cuenta de Apple Developer.

## Desarrollar

```bash
DISABLE_UPDATE=yes ./dev/build.sh -o   # descarga el código, sin compilar
```

`-o` no aplica los parches. Hay que ejecutar `prepare_vscode.sh` con las mismas variables que define `dev/build.sh`, y después:

```bash
./dev/presentation-setup.sh
cd vscode
npm run electron
npm run gulp compile-extensions
npm run gulp compile-extension-media
cp node_modules/@vscode/codicons/dist/codicon.ttf src/vs/base/browser/ui/codicons/codicon/
npm run transpile-client
./scripts/code.sh
```

Los archivos nuevos se editan en `src/presentation/` y se copian con `cp -R src/presentation/* vscode/`; después, `npm run transpile-client`. Los archivos originales se editan en `vscode/` y `dev/presentation-patch.sh` actualiza el parche.

## Probar

```bash
cd vscode
npm run typecheck-client
./scripts/test.sh --glob "**/contrib/{presentation,studentMode}/**/*.test.js"
cd ..
node test/presentation-mode/e2e.mjs
node test/presentation-mode/e2e.mjs --app "VSCode-darwin-arm64/presentation/VSCodium Presentation.app"
```

`typecheck-client` muestra errores en `nativeManagedSettingsService.test.ts` y `baseIssueReporterService.ts`, archivos que este proyecto no toca. No debe aparecer ninguno más.

La prueba completa abre ventanas reales con un perfil temporal y no toca tus ajustes. No uses el teclado ni el ratón mientras se ejecuta. Si solo hay una pantalla, simula la segunda; la desconexión siempre se simula. `PM_SCREENSHOTS=<carpeta>` guarda capturas.

Comprobación manual antes de publicar, con un proyector: pantalla completa, desconectar y conectar el cable, y suspender el equipo.

## Instaladores de Linux y Windows

`.github/workflows/presentation-packages.yml` compila una vez por sistema, empaqueta para x64 y arm64 con los mismos scripts que VSCodium y después instala cada paquete en un equipo de su procesador y ejecuta la prueba completa. Se lanza al subir cambios a `master` o a mano, en **Actions → Presentation Mode - Linux & Windows**.

`.github/workflows/presentation-mode.yml` compila en los Mac Intel de GitHub, porque los que tienen Apple Silicon casi nunca están disponibles. `ci-build-macos.yml` hace lo mismo. Genera el `.dmg` de Apple Silicon y comprueba que todos sus binarios son de ese procesador. Las pruebas se ejecutan con una versión para Intel del mismo código, que no se publica: el `.dmg` no se arranca en GitHub, así que hay que probarlo en un Mac antes de publicar una versión. GitHub retirará los Mac Intel en otoño de 2027.

Si GitHub tampoco tiene un Mac Intel libre, cancela el trabajo sin ejecutar nada y la compilación queda en rojo. `.github/workflows/retry-unassigned.yml` repite entonces solo ese trabajo, hasta seis intentos en total. Si un trabajo se ejecutó y falló, no repite nada: ese fallo hay que corregirlo.

`PRESENTATION_EDITION=yes` hace que `prepare_vscode.sh` use `build/presentation_identity.sh`, que da a la aplicación su nombre, sus identificadores y sus carpetas. Los identificadores `win32*AppId` no deben cambiar: Windows los usa para reconocer una versión anterior.

## Publicar una versión

En **Actions → Presentation Mode - Release**, pulsa **Run workflow**. Toma los instaladores de la última compilación correcta de `master` y los publica en **Releases** con nombres fijos, que son los que enlaza el README.

Si falta el de macOS para ese mismo commit, la versión queda como borrador. Añádele un `.dmg` compilado en un Mac desde ese commit, con el nombre `VSCodium-Presentation-macos-arm64.dmg`, y publícala.

## Actualizar a una versión nueva de VSCodium

La tarea **Upstream Sync** (`.github/workflows/upstream-sync.yml`) busca novedades cada día y abre un pull request con ellas. Indica si hay conflictos y si los parches se aplican a la versión nueva. `master` no cambia hasta que se acepta. También se puede lanzar a mano en **Actions → Upstream Sync → Run workflow**.

- Necesita **Settings → Actions → General → Allow GitHub Actions to create and approve pull requests**.
- Acéptalo con **Create a merge commit**. Con *Squash* o *Rebase*, los mismos cambios vuelven a aparecer la próxima vez.
- Para compilar y probar la app con las novedades antes de aceptarlas, lanza **Presentation Mode** con la casilla marcada.

Si hay conflictos, o si un parche no se aplica, hazlo a mano:

```bash
git fetch upstream
git merge upstream/master
```

1. Resuelve los conflictos. Los únicos archivos de VSCodium modificados son `prepare_vscode.sh` y, si procede, la documentación.
2. Compila. Si `90-presentation-mode.patch` no se aplica, `prepare_vscode.sh` se detiene e indica el archivo.
3. Para rehacerlo, en `vscode/`: guarda el estado sin el parche con `git add -A && git commit -m "VSCODIUM HELPER: patched baseline"` (sin incluir los archivos de `src/presentation/`), aplica lo posible con `git apply --reject ../patches/90-presentation-mode.patch`, corrige los `.rej` y ejecuta `dev/presentation-patch.sh`.
4. Ejecuta la comprobación de tipos y todas las pruebas.

Lo más sensible a cambios de VS Code es `ViewModel` (`createViewTokens`), `TextMateTokenizationFeature` (segundo registro de gramáticas), `PolicyConfiguration` (Modo Estudiante) y las clases CSS del Workbench que usa `workbenchProjector.ts`. Lo último no lo detecta el compilador, sino la prueba completa.
