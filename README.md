# herdr-app-customize

Personalizaciones para la app de escritorio de Herdr. El layout `custom` añade un explorador de archivos, un editor integrado, paneles de cambios y GitHub, métricas del equipo y cuotas de Claude Code y Codex. [Herdr](https://herdr.dev)

## Capturas

Las capturas se tomaron en Herdr con un proyecto de demostración. Las métricas del equipo, las cuotas y la actividad de GitHub son ficticias.

![Terminal de Herdr con el explorador de archivos y los paneles de GitHub, métricas y cuotas](docs/screenshots/workspace.png)

![Editor integrado de Herdr con resaltado de sintaxis y el diff de un archivo en el panel Changes](docs/screenshots/editor.png)

## Instalación

Abre Herdr al menos una vez para que cree sus directorios de configuración. Desde la raíz del repositorio, enlaza los archivos y activa el layout.

```sh
scripts/link.sh
herdr-app do layout.switch --name custom
```

Usa el botón **Panel** para mostrar **Files**, **Changes** y **GitHub**. El panel de GitHub requiere `gh` con una sesión iniciada.

## Estructura

- `mods/<name>/`, `layouts/<name>.json` y `keys.json`: piezas propias, enlazadas desde `~/.config/herdr-app` con `scripts/link.sh`.
- `scripts/reload.sh [--watch]`: recarga la app tras editar (la app no detecta cambios dentro de un destino enlazado).
- [Guía de personalización y registro de cambios](docs/herdr-app.md)
