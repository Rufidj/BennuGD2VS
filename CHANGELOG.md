# Cambios

## 2.0.0 (2027-01-01)

**Motores**
- Añadido soporte para BennuGD3 (`bgd3c` / `bgd3i`, `.dcb3`), sin perder BennuGD2 (`bgdc` / `bgdi`).
- El motor se elige desde la barra de estado o con el ajuste `bennugd.engine`. En modo `auto` se usa BennuGD3 si está instalado.
- Los compiladores se buscan en el PATH y también en `~/BennuGD3/build/<plataforma>/bin` y `~/BennuGD2/build/<plataforma>/bin`.
- Con BennuGD3 hay dos comandos nuevos:
  - *Crear paquete para una plataforma*: `bgd3c -t linux|appimage|windows|android…`.
  - *Traducir a C nativo*: `bgd3c -t c`.

**Motor 3D (libmod_3d)**
- Autocompletado, ayuda de parámetros y documentación de las 719 funciones `G3D_*` y sus constantes.
- Nuevo ajuste `bennugd.renderer3d` (auto / vulkan / opengl). Pone las variables de entorno que necesita cada motor, y `G3D_GLSL2SPV` si se usa Vulkan.

**Lenguaje**
- Hay 1536 funciones de todos los módulos, generadas desde las tablas reales de exportación. Casi 1000 llevan descripción en español, tomada del manual de BennuGD3 y de la documentación de libmod_3d.
- La ayuda de parámetros:
  - reconoce la llamada en la que está el cursor, aunque haya paréntesis anidados;
  - elige la sobrecarga adecuada;
  - no aparece dentro de cadenas ni comentarios.
- Hover con firma, descripción, módulo y enlace a la documentación.
- Se reconocen los símbolos del proyecto, también los de los `include`:
  - procesos y funciones;
  - variables globales, locales y privadas (cada privada solo dentro de su proceso);
  - `CONST`, `TYPE` y `#define`.
- Ir a definición, esquema del documento y búsqueda de símbolos en el área de trabajo.
- Autocompletado de campos (`mouse.`, `screen.`, campos de tus `TYPE`) y de módulos en `import "`.
- Gramática de colores nueva:
  - no distingue mayúsculas de minúsculas;
  - colorea comentarios `/* */`, cadenas con escapes, números hexadecimales, el preprocesador, todas las palabras reservadas y las constantes.
- Sangrado automático con BEGIN/IF/LOOP/…/END.
- Snippets nuevos: programa 2D, escena 3D, proceso, proceso 3D, bucles, SWITCH…
- Los archivos `.inc` también se reconocen.

**Arreglos**
- Compilar fallaba con `parseErrors is not defined`, así que los errores nunca se marcaban en el editor.
- Ejecutar no mostraba nada hasta que se cerraba el juego, y lo cortaba si escribía más de 1 MB. Ahora la salida aparece en directo y el juego se detiene con Mayús+F11.
- F11 ahora compila antes de ejecutar, para no lanzar un `.dcb` viejo.
- Los errores se marcan sobre la palabra exacta (`token error`), y el cursor salta al primero.
- Los avisos (`warning`) también se marcan.
- Si el archivo activo es un `include`, se compila el `.prg` que lo incluye, o el indicado en `bennugd.mainFile`.
- F10 y F11 solo actúan en archivos BennuGD y no chocan con el depurador.
- Eliminada la dependencia `which`.

## 1.0.0

- Primera versión: colores básicos, autocompletado, compilar (F10) y ejecutar (F11) con BennuGD2.
