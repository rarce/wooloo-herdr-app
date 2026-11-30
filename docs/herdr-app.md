# Herdr app — cómo funciona y cómo customizarla

> Investigado el 2026-11-17 sobre la instalación local. Fuente principal: `~/.config/herdr-app/AGENTS.md`
> (la app lo reescribe en cada arranque y es la documentación autoritativa de *esta* versión),
> más `herdr.d.ts` / `gpui-kit.d.ts` y la CLI `herdr-app`.

## 1. Qué hay instalado

| Pieza | Dónde | Versión | Nota |
|---|---|---|---|
| **Herdr app oficial** (`dev.herdr.app`) | `~/Applications/Herdr.app` | 0.1.16 | La que customizamos. Binario `Herdr`. |
| CLI de la app | `~/.local/bin/herdr-app` → symlink al binario de arriba | 0.1.16 | La app crea/repara el symlink al arrancar. |
| **herdr-core** (`hc`) | `~/.local/bin/hc` → `~/.local/share/herdr-core/current/...` | 0.1.21 | Corre todas las terminales y agentes. |
| Herdr TUI | `~/.local/bin/herdr`, config en `~/.config/herdr/config.toml` | — | Otro cliente (terminal). **La app no lee su `config.toml`.** |
| Build antigua "herdr-gpui" | `/Applications/Herdr.app` (`so.pen.herdr-gpui`, binarios `sheprd*`) | 20261104.1 | No es la oficial; usa `~/.config/herdr/config-gpui.toml`. Ignorar. |

**Home de la app:** `~/.config/herdr-app` (se cambia con `HERDR_APP_HOME`).

## 2. Arquitectura

Dos programas:

- **`herdr-app`** — la ventana: spaces, tabs, layouts, paneles. Se redibuja *en vivo* desde los archivos de
  `~/.config/herdr-app` (los cambios aplican en ~1 s).
- **herdr-core (`hc`)** — ejecuta todas las terminales/agentes. Siguen vivas aunque la ventana se cierre o se actualice.
  La app es solo un cliente.

Toda la UI por defecto (sidebar de spaces, lista de agentes, barra de tabs, menús, diálogos, toasts) está construida
con las mismas piezas que podemos usar nosotros: **layouts JSON + mods JavaScript**.

### Modelo de datos

- **Space**: lugar de trabajo en una máquina (local o remota vía `hc machine ls`). Sin nombre explícito se llama
  como el repo/carpeta de su primera terminal.
- **Tab**: una pieza de trabajo dentro del space; sus terminales y splits. Puede estar *settled* (guardada, sigue corriendo).
- **Pane**: una terminal en pantalla **o un mod** (`pane.split {direction, mod, props}`).
- **Agent**: terminal cuyo programa reporta estado vía OSC 7501: `working`, `blocked`, `idle`, `done`.
  Prioridad para agregar estado: blocked > done > working > idle.
- **Sub-agent**: terminal lanzada por un agente con `hc run` (tiene `parent`).
- Una terminal con labels `herdr.space=<id>` y `herdr.tab=<id>` aparece en ese space/tab, aunque la lances tú:
  `hc run --keep --label herdr.space=<id> --label herdr.tab=<id> -- claude`.

## 3. Los archivos (`~/.config/herdr-app`)

| Archivo | Qué decide | ¿Lo editamos? |
|---|---|---|
| `layouts/<name>.json` | La ventana entera y su look (árbol de bloques, tema, fuentes, fondos, marcos de pane) | Sí, **solo clones/propios** |
| `keys.json` | Qué hace cada tecla | Sí |
| `settings.json` | "La persona": zoom, sonidos, fuentes/tema por defecto, worktrees, etc. | Sí |
| `mods/<name>/` | Paneles: programas JS pequeños (`main.js` + `mod.json` + assets) | Sí, **solo clones/propios** |
| `programs.json` | Nombre/icono/color de programas (sobre la tabla built-in de 124) | Sí (no existe aún) |
| `themes/<name>.json` | Temas propios | Sí |
| `AGENTS.md`, `*.d.ts`, `icons/`, `frame/` | Docs, tipos, iconos, pantallas propias de la app | **No** (se reescriben al arrancar) |
| `view.json`, `shared.json`, `data/`, `seen.json`, `installed.json`, `window.json`, `layouts/.state/` | Estado/bookkeeping | **No** (los escribe Herdr) |

Si un archivo es inválido la app mantiene la última versión buena y escribe el motivo en `<name>.error`
(`layout.error`, `keys.error`, `settings.error`, `programs.error`). **Revisar tras cada edición**, junto con
`herdr-app status` (campo `errors`).

### Regla de oro: lo "shipped" es de solo lectura

Layouts (`main`, `terminals`, `win98`) y mods incluidos se reemplazan enteros en cada arranque. Si se editan,
el próximo arranque los mueve a `<name>-edited` y restaura el original. Para cambiarlos:

```sh
herdr-app do layout.clone '{"name":"main","as":"my-layout"}'   # clona y cambia a él
herdr-app do mod.clone    '{"name":"files","as":"my-files"}'
```

Un layout clonado sigue apuntando a los mods originales: clona también el mod y cambia `content.mod` en tu layout.
Para cambios **solo de look** no hace falta clonar: `settings.json` rellena lo que el layout no define
(el layout `main` no define look propio, así que settings decide).

## 4. Del layout `main` al layout `custom`

### Estructura del layout `main`

```
root (row, titlebar: none, traffic_lights [12,16], bg canvas, terminal_padding [14,12])
├── sidebar (column, 268px, min 44, max 480, bg chrome)
│   ├── brand           block 46px   mod workspace-chrome   (window_drag)
│   ├── sidebar-lists   column
│   │   ├── spaces      block w1     mod spaces
│   │   └── agents      block w1     mod agents
│   └── sidebar-footer  block 69px   mod workspace-chrome {footer:true}
└── work (column)
    ├── tabs            block 42px   mod tabs (window_drag)
    ├── work-body (row, padding 8, gap 8)
    │   ├── main        block {tab:"active"}  pane frames: gap 8, radius 10, header mod "pane" 30px, lone
    │   └── panel (column, hidden, 368px) → stack panel-body [files | changes]   (en `custom`: columna files / changes)
    └── status          block 28px   mod workspace-status
```

### Cambios aplicados

- **2026-11-17 — Explorador de archivos activado.** Se usa el mod incluido `files`: un árbol del folder del
  pane enfocado en el space activo (también en máquinas remotas), con marcas de git status y vista previa.
  Estaba oculto porque la pantalla de bienvenida dejó `shared("workspace.panels") = []`; ahora es `["files"]`,
  así que la barra de tabs muestra el botón **Files** (arriba a la derecha), que abre o cierra el panel. El
  panel se recuerda por space. Solo la bienvenida escribe esa clave (`app.welcome` permite cambiarla);
  se cambió con un mod temporal que llamó a `setShared` una vez y luego se borró. Para añadir también
  **Changes**: `["files","changes"]`.
- **2026-11-20 — Panel Changes activado.** `workspace.panels = ["files","changes"]` (mismo método). Botón
  **Changes** junto a Files: lista de archivos modificados, diff y caja de mensaje + **Commit**
  (`git add -A` + `git commit -m`, todo junto). No hace push/pull ni staging por archivo.
- **2026-11-20 — lazygit en `cmd-g`.** `brew install lazygit` (0.66.3) y en `keys.json` → `global`:
  `"cmd-g": {"command":"pane.split","args":{"direction":"right","argv":["lazygit"]}}`. Al editar `keys.json`
  la app deja de añadir automáticamente los atajos por defecto de versiones nuevas.
- **2026-11-20 — Layout `custom`: Files y Changes apilados.** Clonado de `main` (`layout.clone`) y activo.
  El panel derecho deja de ser un stack y pasa a ser una columna: `files` (weight 1) arriba y `changes`
  (weight 1) abajo, con un divisor arrastrable entre ambos. La barra de tabs usa `custom-tabs` (clon de `tabs`):
  un único botón **Files · Changes** que abre o cierra el panel, recordado por space (en el original el estado
  era "qué hijo del stack"; ahora es solo abierto o cerrado). Volver al original: `cmd-shift-l` o
  `herdr-app do layout.switch --name main`.
- **2026-11-20 — Panel GitHub (mod propio `github`).** Tercera sección del panel derecho en `custom`, debajo de
  Changes (columna `files` / `changes` / `github`, weight 1 cada uno). Muestra las PRs e issues **abiertas** (hasta 50)
  del repo del pane enfocado en el space activo, usando `gh` (`gh repo view`, `gh pr list`, `gh issue list` con
  `cwd` = carpeta del pane; en spaces remotos se ejecuta en esa máquina). Pestañas *Pull requests* / *Issues* con
  contadores (la elegida se recuerda). Las PRs muestran: estado del CI (punto verde, amarillo o rojo según
  `statusCheckRollup`), badges `draft` / `approved` / `changes` / `review`, rama, autor y antigüedad. Las issues
  muestran hasta 3 labels con su color. Clic en una fila → la abre en el navegador; clic en el nombre del repo
  → abre el repo; `↻` refresca. Se refresca solo cada 60 s y al cambiar de space o de carpeta. El botón de la
  barra de tabs pasó a llamarse **Panel**.
- **2026-11-20 — Files y Changes como pestañas (mod propio `panel-tabs`).** El panel derecho de `custom` queda así:
  `panel-top` (column, weight 2) = [`panel-tabs` block 34px, `panel-body` stack `files | changes`] y debajo `github`
  (weight 1). `panel-tabs` es una barra de pestañas genérica para cualquier stack:
  props `{stack, tabs:[{id,label,icon?}]}`; lee el hijo activo de `layout()` y cambia con `layout.select`.
  **Trampa:** AGENTS.md dice que un stack admite `"header": "tabs"`, pero 0.1.16 lo rechaza
  (`expected struct Header`): solo acepta `{content:{mod}, height, ...}` y no hay ningún ejemplo de cabecera
  de stack, así que la barra de pestañas es un bloque aparte.
- **2026-11-20 — Sección Host bajo Agents (mod propio `host-stats`).** Bloque de 150px al final de `sidebar-lists`
  en `custom`. Muestra CPU, MEM, DISK y GPU de la máquina del space activo (local, o remota vía `exec(..., {on})`)
  con barras (color de acento; amarillo ≥70 %, rojo ≥90 %) y detalle (GB usados/total, espacio libre). Refresco cada 5 s.
  `probe.sh` (sh, sin root) se lee una vez y se ejecuta con `sh -c` en el host:
  macOS → `top -l 2` (CPU), `vm_stat` (memoria usada = active + wired + compressor), `df` de `/System/Volumes/Data`,
  `ioreg` IOAccelerator "Device Utilization %" (GPU Apple Silicon); Linux → `/proc/stat` (2 muestras),
  `/proc/meminfo` (MemTotal − MemAvailable), `df -kP /`, `nvidia-smi` si existe. Lo que no se puede medir se muestra
  como "—". Probado en macOS y en Linux con un contenedor Debian. Con el sidebar más estrecho
  de 160px se dibuja compacto (solo porcentajes).
- **2026-11-20 — Host: historial e identificadores.** Clic en CPU, MEM, DISK o GPU despliega debajo un sparkline de
  barras con las últimas 60 muestras (5 min, por máquina, solo en memoria), con min/avg/max; una métrica abierta
  a la vez, que se recuerda en `localStorage`. El bloque crece de 150 a 202px con `layout.resize {id:"host"}`
  (el id llega por `props.block`; `props.open` abre una métrica desde el layout). Detalle de CPU: cores
  (incluye la distinción entre P-cores y E-cores en Apple Silicon); detalle de GPU: el identificador abreviado y sus cores (en
  Linux, el nombre que da `nvidia-smi`).
  **Trampa:** en 0.1.16 `init(props, cx)` recibe `null` como primer argumento; dentro de `init` hay que leer `props()`.
- **2026-11-20 — Sección Quota bajo Host (mod propio `agent-quota`).** Muestra la quota **restante** de Claude Code y
  Codex (barra que se vacía; amarillo ≤30 %, rojo ≤10 %), el tiempo hasta el reset (`↺ 3d 21h`) y el plan. Refresco
  cada 5 min y con clic en `↻`; el bloque se ajusta solo a la cantidad de filas (`layout.resize`, `props.block = "quota"`).
  Mismo método que [CodexBar](https://github.com/steipete/CodexBar) (`docs/claude.md`, `docs/codex.md`):
  - Claude: `GET https://api.anthropic.com/api/oauth/usage` con `Authorization: Bearer`, `anthropic-beta: oauth-2025-04-20`
    y UA `claude-cli/<versión> (external, cli)`. Token de `security find-generic-password -s "Claude Code-credentials" -w`
    (`claudeAiOauth.accessToken`), o de `~/.claude/.credentials.json`. Ventanas: `five_hour`, `seven_day`,
    `seven_day_opus/sonnet` y `limits[]` con `kind: weekly_scoped` (por modelo, p. ej. "Fable 7d").
  - Codex: `GET https://chatgpt.com/backend-api/wham/usage` con `Authorization: Bearer` + `ChatGPT-Account-Id`
    (de `~/.codex/auth.json`). `rate_limit.primary_window` / `secondary_window` se etiquetan por
    `limit_window_seconds` (en plan prolite la *primary* es la **semanal**), más `additional_rate_limits` y
    `rate_limit_reset_credits`.
  - Los tokens se leen en cada consulta y no se guardan, escriben ni loguean. Un token vencido **no** se renueva
    aquí (rotaría el refresh token del CLI); al usar el CLI se renueva. Siempre se consulta desde este computador.
  - Alternativas evaluadas: el CLI `codexbar usage --json` y los datos locales de la status line o de `~/.codex/sessions`.
- **2026-11-20 — Editor propio como tab (mods `editor`, `files-editor`, `changes-editor`).** Clic en un archivo de
  Files lo abre en una tab **Editor** del space (una por space; si ya existe, se reutiliza y el archivo se abre como
  pestaña interna). Diseño tomado de [ReidenXerx/herdr-editor](https://github.com/ReidenXerx/herdr-editor)
  (Apache-2.0), reimplementado y recortado: sin formateador, editor externo ni "go to line", y sin `exec`.
  - El editor es el componente nativo `Editor`/`EditorState` de `gpui-base` (el de gpui-component, stack de Zed).
    Un editor web en JS (CodeMirror, Monaco) **no es viable**: los mods corren sin DOM.
  - ⌘S guarda con `writeTextFile(path, text, expected)`: si un agente cambió el archivo, no pisa; la barra ofrece
    Reload u Overwrite. Sin cambios pendientes, sigue los cambios del disco (cada 2 s). Revert, Wrap (⌥Z),
    Preview de Markdown (⇧⌘V) — atajos, seguimiento del disco y conflicto ("Changed on disk") verificados a mano. Solo lectura: archivos remotos y de ≥ 1 MiB. Cerrar el último archivo cierra la tab.
  - Protocolo (`mods/editor/open.js`, copiado igual en `files-editor`): si el space tiene pane `editor`, shared
    `editor.open = {space, file, root, machine, nonce}` + `tab.select` + `pane.focus`; si no,
    `tab.new {name:"Editor", mod:"editor", props:{space, file, root, machine}, focus:true}`.
  - Estado compartido: `editor.session` (archivos abiertos por space; los que ya no existen se descartan al
    restaurar), `editor.prefs` (wrap) y `editor.where` (carpeta del archivo activo).
  - **Trampa:** un pane de mod no tiene `cwd`, así que con la tab Editor enfocada Files/Changes/GitHub caían a la
    carpeta del space (`~`). Por eso `files-editor`, `changes-editor` (clones de los shipped de 0.1.16) y `github`
    leen `editor.where[space]` cuando el pane enfocado es el editor. El layout `custom` usa los dos clones.
  - **Ojo al probar:** `tab.new {focus:true}` le quita el teclado a la terminal donde estés escribiendo. Para probar
    desde la CLI, usar `focus:false` y `tab.select` un instante.

## Desarrollo: mods y layouts en este repo

Los mods, layouts y `keys.json` propios viven en este repo (`mods/<name>/`, `layouts/<name>.json`, `keys.json`;
también `settings.json`/`programs.json` si se añaden) y la config los enlaza con symlinks:

```sh
scripts/link.sh            # crea o actualiza los symlinks en ~/.config/herdr-app (nunca pisa archivos reales)
scripts/reload.sh          # recarga la app tras editar
scripts/reload.sh --watch  # recarga sola al guardar (requiere `brew install fswatch`)
```

**Trampa verificada:** la app **no** detecta ediciones dentro del destino de un symlink. Sí recarga cuando se
toca el propio enlace (`touch -h`), y eso es lo que hace `reload.sh`. Los archivos `gpui-kit.d.ts` y `jsconfig.json`
que la app escribe dentro de cada mod están en `.gitignore`.
`keys.json` está verificado a través del symlink: un archivo inválido genera `keys.error` y la app sigue con la
versión anterior. Ojo: la tecla de escape `ctrl-alt-shift-escape` aparta `keys.json` (`keys.json.reset-<time>`),
es decir, mueve el symlink; después de usarla, ejecutar `scripts/link.sh` para volver a enlazarlo. Antes de dar un mod por terminado:
`herdr-app check ~/.config/herdr-app/mods/<name>`.

## 5. Palancas de customización (de menor a mayor esfuerzo)

### 5.1 `settings.json` — look global sin clonar nada

```json
{
  "zoom": 1.0,
  "theme": { "light": "paper", "dark": "graphite" },
  "colors": { "accent": "#ff8800" },
  "font": "JetBrains Mono", "font_size": 14, "font_weight": 500, "ui_font": "Geist",
  "font_ligatures": true,
  "terminal_line_height": 1.1, "terminal_cell_width": 1, "terminal_scroll_speed": 1,
  "sounds": { "enabled": true, "done": "sounds/done.mp3", "blocked": "sounds/blocked.mp3" },
  "worktrees": { "directory": "~/devel/worktrees" },
  "option_as_alt": "left",
  "copy_on_select": true, "pane_scrollbars": true, "minimum_contrast": 1,
  "telemetry": false
}
```

- Temas incluidos: `graphite`, `ink`, `moss` (oscuros), `paper` (claro), más archivos en `themes/` (`atom-one-dark`).
- Colores de tema por nombre: `background, canvas, chrome, surface, popover, raised, hover, selected, border, input,
  foreground, muted, dim, accent, accent_foreground, solid, solid_foreground, selection, working, blocked, done, idle,
  unknown, ansi0..15`.
- Precedencia: **theme picker > layout > settings.json > defaults de Herdr**.

### 5.2 Tema propio — `themes/<name>.json`

```json
{ "background": "#1e1e2e", "foreground": "#cdd6f4", "selection": "#45475a", "cursor": "#f5e0dc",
  "ansi": ["#45475a","#f38ba8","#a6e3a1","#f9e2af","#89b4fa","#f5c2e7","#94e2d5","#bac2de",
           "#585b70","#f38ba8","#a6e3a1","#f9e2af","#89b4fa","#f5c2e7","#94e2d5","#a6adc8"],
  "colors": { "accent": "#cba6f7" } }
```

Aparece solo en Settings. Un tema con nombre de layout es exclusivo de ese layout.

### 5.3 `keys.json` — atajos

- Secciones: `global`, `layout:<name>`, `terminal`, `mod:<name>` (gana la más específica; `terminal` gana a todas).
- Acciones: `"comando"`, `"comando:valor"`, `"send:<texto>"`, `"<mod>.<comando>"`, `"terminal"` (pasa la tecla al programa),
  o `{ "command": "layout.resize", "args": { "id": "sidebar", "px": 240 } }`.
- No robar ctrl+c/d/l/r/w/a/e/u/k/z/[ a los programas salvo petición explícita.
- Escape hatch inmutable: **`ctrl-alt-shift-escape`** aparta layout y keys (`*.reset-<time>`) y vuelve a `main`.

### 5.4 `programs.json` — cómo se muestran programas/agentes

```json
{ "programs": {
    "lazygit": { "name": "Git", "tile": "#f05032" },
    "claude":  { "run": ["claude"] },
    "mytool":  { "name": "My Tool", "icon": "my-icons/mytool.svg", "tint": true,
                 "tile": "#334155", "color": "#ffffff", "match": ["mytool-dev"] } },
  "shells": ["xonsh"], "interpreters": ["pipx"] }
```

`run` define qué agentes aparecen en el menú "+" (`knownAgents()`). Usar programas o funciones de shell, no aliases.

### 5.5 Layout propio — `layouts/<name>.json`

Árbol de nodos: `block` (contenido: `{mod, props}`, `{terminal}`, `{tab:"active"}`, `{agent:"focused"}`),
`row`, `column`, `stack` (con `header`).

Propiedades útiles: `id`, `size` (`{px}` / `{weight}`), `min`/`max`, `hidden`, `background` (color, gradiente o imagen),
`border`, `radius`, `shadow`, `padding`, `gap`, `divider`, `resizable`, `movable`, `floating`, `window_drag`.
Solo en root: `titlebar`, `traffic_lights`, `window_blur`, `preview`, `terminal_menu`, `toast`, y el look
(`theme`, `colors`, `font`, `font_size`, `ui_font`, `terminal_padding`, `terminal_opacity`, …).
Hoy **solo aplica el look del root**.

- **Pane frames** (en el bloque `{tab:"active"}`): `gap`, `radius`, `background`, `border`, `focus`,
  `header {content:{mod}, height, position: top|bottom, reveal: always|hover}`, `lone`.
- **Floating blocks**: `floating: [{id, content:{mod}, edge, align, peek}]` — `peek` lo convierte en cajón lateral.
- Recetas rápidas: sidebar a la derecha → intercambiar los hijos de `root`; sin sidebar → `"hidden": true`;
  vidrio esmerilado → `"window_blur": true` + fondos con alpha.
- Añadir `"preview": "layouts/<name>.svg"` para que Settings muestre una miniatura.
- `layout.switch` (cmd-shift-l) cicla entre layouts; volver a `main` siempre es posible.

### 5.6 Mods — paneles en JavaScript (gpui-kit)

```
~/.config/herdr-app/mods/<name>/
  main.js     default export: class extends View
  mod.json    { "place": "right|left|top|bottom|none", "size": 320, "focusable": true?, "overlay": {...}? }
  *.js, *.svg, fonts/
```

Sin HTML/CSS/DOM/Node APIs/`setTimeout`. Elementos GPUI encadenados (`div()`, `h_flex()`, `v_flex()`, `.gap()`,
`.bg()`, `.on_click()`…). Esqueleto:

```js
import { View, div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { exec, spaces, theme, run, checking } from "herdr";

export default class Branches extends View {
  init(_props, cx) {
    this.branch = {};
    if (checking()) return;
    cx.timer.every(3000, (cx) => this.refresh(cx));
    this.refresh(cx);
  }
  refresh(cx) {
    cx.spawn(async (cx) => {
      for (const p of spaces()) {
        const r = await exec("git", ["branch", "--show-current"], { cwd: p.folder, on: p.machine });
        this.branch[p.id] = r.stdout.trim();
      }
      cx.notify();
    });
  }
  render(cx) {
    const t = theme();
    return v_flex().size_full().bg(t.surface).p(10).gap(4).text_size(13).children(
      spaces().map((p) =>
        h_flex().id(`b-${p.id}`).gap(8).hover((s) => s.bg(t.raised))
          .on_click(() => run("space.select", { id: p.id }))
          .child(div().text_color(p.active ? t.foreground : t.muted).child(p.name))
          .child(div().text_color(t.dim).child(this.branch[p.id] ?? ""))));
  }
}
```

Reglas clave:

- `render` se re-ejecuta solo cuando cambian datos de Herdr (spaces, agents, focus, theme, shared…) — **no hacer polling de eso**.
- **Nunca guardar un `cx`**; cada callback recibe el suyo.
- Timers (`cx.timer.every`) solo para datos externos; animaciones nativas con `.frames()`, `.spin()`, `.loop()`, `.transition()`.
- Estado: `localStorage` (por copia), `shared(key)`/`setShared` (entre mods).
- Hot reload al guardar cualquier archivo del mod. Cleanup opcional en `async close(cx)` (≤250 ms).
- Si el mod va en un layout que muestra agentes, llamar `setAgentOrder(...)` para que `agent.next/prev` sigan su orden.

API del módulo `herdr` (ver `herdr.d.ts`):
`spaces agents panes terminals machines focused layout layouts theme themes fonts settings keys commands window`
· acciones `run setAgentOrder openOverlay closeOverlay notify setWindowTitle setBadge playSound`
· sistema `exec hc readTextFile writeTextFile watchFolder pickFolder knownAgents home appHome`
· estado `props shared setShared nextCommand placement checking`.

Mods incluidos para leer como ejemplo: `spaces`, `agents`, `tabs`, `pane`, `menu`, `new-menu`, `prompt`, `confirm`,
`help`, `toast`, `picker`, `peek`, `files`, `changes`, `worktree`, `workspace-chrome`, `workspace-status`, `win98`.

Menú contextual y toasts reemplazables por layout: `"terminal_menu": "my-menu"`, `"toast": "my-toast"`.

## 6. CLI de trabajo

```sh
herdr-app status                         # layout, foco, overlays, errores de archivos y mods
herdr-app ls                             # spaces, tabs, terminales
herdr-app commands                       # todos los comandos y argumentos (JSON)
herdr-app do <cmd> [--arg v | '{json}']  # ejecutar un comando (layout.switch, pane.split, tab.new, ...)
herdr-app check ~/.config/herdr-app/mods/<name>   # validar un mod (obligatorio antes de darlo por hecho)
herdr-app shot /tmp/x.png                # captura PNG de la ventana (para revisar visualmente)
herdr-app --skill / hc --skill           # manuales para agentes
```

Comandos más usados al customizar: `layout.clone`, `mod.clone`, `layout.switch {name}`, `layout.reset {name}`,
`layout.toggle|show|hide {id}`, `layout.resize {id, px|weight}`, `app.theme {name}`, `mod.open {name}`, `app.settings {section}`.

## 7. Flujo de trabajo propuesto para este repo

1. **Fuente en este repo** (`herdr-app-customize/`), desplegado a `~/.config/herdr-app/`:
   - `settings.json`, `keys.json`, `programs.json` → merge/copia.
   - `layouts/<mi-layout>.json`, `themes/*.json`, `mods/<mi-mod>/` → copia o symlink
     (*pendiente de verificar que el watcher de la app sigue symlinks; si no, script de copia `rsync`*).
2. Nunca editar archivos shipped; clonar con `layout.clone` / `mod.clone` y traer el clon al repo.
3. Tras cada cambio: revisar `*.error`, `herdr-app status`, `herdr-app check` para mods, y `herdr-app shot` para verlo.
4. Si algo rompe la ventana: `ctrl-alt-shift-escape`.
5. Para compartir: carpeta con `layouts/` + `mods/` + `RECIPE.md` + `preview.png`, repo público con topic
   `herdr-layout` o `herdr-mod` (aparece en herdr.dev/layouts o herdr.dev/mods).
