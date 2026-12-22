# Modo Estudiante

Reduce la ayuda automática para que el alumno escriba el código. Es independiente del modo presentación. Se activa con **Toggle Student Mode** o con `education.studentMode.enabled`.

| Ajuste | Valor inicial | Efecto |
|---|---|---|
| `education.studentMode.enabled` | `false` | Activa el modo |
| `education.studentMode.disableAutomaticSuggestions` | `true` | Sin sugerencias al escribir, fragmentos, ayuda de parámetros, sugerencias en línea ni sugerencias en la terminal |
| `education.studentMode.disableAI` | `true` | Desactiva las funciones de IA y bloquea `blockedExtensions` |
| `education.studentMode.blockedExtensions` | lista de extensiones de IA conocidas | Extensiones que no se ejecutan |
| `education.studentMode.allowedExtensions` | `{}` | Si no está vacía, solo se permiten estas extensiones. Mismo formato que `extensions.allowed` |

Siguen funcionando Git, la terminal, el depurador, el resaltado, los errores y la navegación. Las sugerencias se pueden pedir a mano con `Ctrl+Espacio`.

Mientras está activo, los valores que impone tienen prioridad sobre `settings.json`, también sobre los de un lenguaje o de una carpeta.

## Impedir que el alumno lo desactive

Sin administración, el alumno puede desactivar el modo. Para impedirlo, define la política **`StudentMode`** desde una cuenta de administrador. Una política tiene prioridad sobre cualquier ajuste del usuario.

Políticas: `StudentMode`, `StudentModeDisableAutomaticSuggestions`, `StudentModeDisableAI`, `StudentModeBlockedExtensions` y `StudentModeAllowedExtensions`.

- **macOS**: la compilación genera el perfil de ejemplo `Contents/Resources/app/policies/com.vscodium.mobileconfig` dentro de la aplicación. Edita una copia, cambia el identificador `com.vscodium` por `com.vscodium.presentation` si usas VSCodium Presentation, deja solo las políticas que quieras imponer, pon `StudentMode` en `<true/>` e instálalo con el MDM del centro o desde Ajustes del Sistema.
- **Windows**: plantillas ADMX de la carpeta `policies` de la aplicación, con las directivas de grupo.
- **Linux**: archivo de políticas en `/etc`, como en VS Code.

La imposición mediante un perfil instalado no se ha probado en un equipo gestionado; la prioridad de las políticas está cubierta por pruebas unitarias.

## Lo que no puede impedir

El modo solo actúa dentro de esta aplicación. No evita usar otro editor, un navegador, el móvil, una herramienta de IA en la terminal ni otra copia de VSCodium. En un examen hay que combinarlo con la administración del equipo y de la red. Una extensión de IA que no esté en la lista de bloqueo funcionará, salvo que se use una lista de extensiones permitidas.
