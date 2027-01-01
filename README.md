# BennuGD 2 / 3 para VS Code

Esta extensión permite programar en BennuGD2 y BennuGD3 dentro de VS Code. Incluye el motor 3D `libmod_3d`.

## Qué hace

- **Colores** del lenguaje completo, sin distinguir mayúsculas de minúsculas. Colorea comentarios `/* */`, el preprocesador, las constantes y las teclas `_ESC`.
- **Autocompletado** de unas 1500 funciones de todos los módulos, incluidas las 719 de `libmod_3d`. También de constantes, variables del motor (`x`, `graph`, `mouse.x`…) y de tu propio código (procesos, funciones, variables, `CONST`, `TYPE`, `#define`), aunque esté en otros archivos por `include`.
  - Las funciones de los módulos que has importado aparecen primero.
  - Solo se ofrecen las funciones que existen en el motor elegido.
- **Ayuda de parámetros** con el nombre de cada uno, por ejemplo `g3d_set_fsr3(int on, float scale, float sharpness)`, y todas las sobrecargas.
- **Información al pasar el ratón** en español, sacada del manual de BennuGD3 y de la documentación de libmod_3d, con un enlace a esa documentación.
- **Ir a definición** (F12), **esquema** del archivo y **búsqueda de símbolos** (Ctrl+T).
- **Errores en el editor**: se subraya la palabra exacta y el cursor salta al primer error. Los avisos también se marcan.
- **Compilar y ejecutar** sin bloquear VS Code. Lo que escribe el juego (`say`) aparece en directo, y el juego se detiene con una tecla.
- Con **BennuGD3**, además:
  - crear paquetes para Linux, AppImage, Windows, macOS, Android, Switch, PS3 y PS4 (`bgd3c -t …`);
  - traducir a C nativo (`bgd3c -t c`).
- **Snippets**: `main`, `main3d` (escena 3D mínima), `process`, `process3d`, `function`, `if`, `for`, `from`, `switch`, etc.

## Teclas

| Tecla | Acción |
|---|---|
| F10 | Compilar |
| F11 | Compilar y ejecutar |
| Mayús+F11 | Detener el juego |

También hay botones ▶ en la barra del editor. Todas las órdenes aparecen en la paleta de comandos (Ctrl+Mayús+P) bajo «BennuGD».

## Elegir motor

En la barra de estado aparece **BennuGD3** o **BennuGD2**. Haz clic para cambiarlo; queda guardado en el área de trabajo.

En modo automático se usa BennuGD3 si está instalado. Si no, se usa BennuGD2.

Los compiladores se buscan en este orden:

1. La carpeta que indiques en los ajustes `bennugd.bennugd3.binDir` o `bennugd.bennugd2.binDir`.
2. El `PATH`.
3. `~/BennuGD3/build/<plataforma>/bin` y `~/BennuGD2/build/<plataforma>/bin`, que es donde los deja `./build.sh`.

## Ajustes útiles

| Ajuste | Para qué |
|---|---|
| `bennugd.mainFile` | El `.prg` principal del proyecto. Si no lo pones, se compila el archivo activo o, si es un `include`, el `.prg` que lo incluye. |
| `bennugd.renderer3d` | `auto`, `vulkan` u `opengl` para libmod_3d. La extensión pone las variables de entorno de cada motor. |
| `bennugd.env` | Variables de entorno extra, por ejemplo `{"G3D_LOG": "3"}`. |
| `bennugd.compilerArgs` / `bennugd.runArgs` | Opciones del compilador (`-g`, `-i carpeta`…) y argumentos del juego. |
| `bennugd.runIn` | `output` (panel de salida) o `terminal` (si el juego lee del teclado de la consola). |
| `bennugd.completion.case` | Escribir las funciones en minúsculas (por defecto) o en mayúsculas. |

## Tareas

La extensión trae el *problem matcher* `$bennugd`, para usarlo en tus propias tareas (`tasks.json`):

```json
{ "label": "compilar", "type": "shell", "command": "bgd3c juego.prg", "problemMatcher": "$bennugd" }
```

## Regenerar la lista de funciones

La lista (`data/bennugd.json`) se genera desde las fuentes de los motores:

- las tablas `FUNC(...)`, `constants_def`, `globals_def` y `locals_def` de cada módulo;
- el manual de BennuGD3 (`docs/manual/es`);
- `DOCUMENTACION_MOTOR_3D.md` de libmod_3d.

Cuando un módulo gane funciones nuevas, ejecuta:

```sh
python3 tools/gen_functions.py --bgd2 ~/BennuGD2 --bgd3 ~/BennuGD3
npm test            # pruebas sin abrir VS Code
npm run package     # crea el .vsix (vsce necesita Node 20 o más)
```

## Instalación

Descarga el `.vsix`. En VS Code abre Extensiones, pulsa el menú ⋯ y elige «Instalar desde VSIX…».

Desde la terminal:

```sh
code --install-extension bennugd2-2.0.0.vsix
```

## Créditos

- SplinterGU, por BennuGD2, BennuGD3 y su manual.
- Rubén Hernández (Rufidj), por la extensión y `libmod_3d`.

Si quieres contribuir, eres bienvenido.
