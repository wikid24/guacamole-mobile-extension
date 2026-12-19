# Guac Mobile UI

A touch-friendly mobile overlay extension for [Apache Guacamole](https://guacamole.apache.org/) that makes controlling remote desktops and terminals from a phone or tablet fast and reliable—no awkward edge swipes, broken autocorrect, or missing modifier keys.

![Guac Mobile UI Overlay](docs/mobile-overlay.png)

## Features

- **Draggable Top Pill Bar** — Always-accessible floating controls (`Aa`, `⌘ Keys`, `Clip`, `☰ Menu`) you can drag anywhere on screen. Remembers its position across sessions and automatically hides on the Guacamole login and home screens.
- **Raw Mobile Keyboard Input (`Aa`)** — Opens your phone's native keyboard with autocorrect, auto-capitalization, and spellcheck disabled so keystrokes reach the remote session cleanly without garbled IME text.
- **Sticky Modifier Keys** — Tap `Ctrl`, `Alt`, `Shift`, or `Win` to latch it (highlighted in blue), then press any key on your phone's keyboard or the key bar to send shortcuts like `Ctrl+C`, `Alt+Tab`, `Win+R`, or `Ctrl+Shift+T`. Modifiers auto-release after the combo is sent.
- **Swipeable Navigation & Function Keys** — A keyboard-aware bottom bar with quick access to `Esc`, `Tab`, arrow keys (`◀ ▲ ▼ ▶`), `Del`, `Home`, `End`, `PgUp`, `PgDn`, `Ins`, and a toggleable `Fn` row for `F1`–`F12`. Automatically tracks your on-screen keyboard height and compacts when Guacamole's native text input bar is open.
- **Two-Way Clipboard & Keystroke Typer (`Clip`)** — Open a draggable drawer to sync text between your phone and the remote machine, or type text directly as raw keystrokes when clipboard sync isn't available (such as login screens, VM consoles, or over HTTP).
- **One-Tap Guacamole Menu (`☰ Menu`)** — Opens Apache Guacamole's built-in sidebar menu with a single tap instead of swiping from the edge of the screen.

![Guac Mobile UI Clipboard Drawer](docs/clipboard-drawer.png)

## Install

1. Download **`guac-mobile-ui.jar`** from the [latest release](https://github.com/wikid24/guacamole-mobile-extension/releases/latest).
2. Drop `guac-mobile-ui.jar` into your Guacamole `extensions/` folder (`$GUACAMOLE_HOME/extensions/`):

   | Guacamole Setup | Extensions Folder |
   | --- | --- |
   | Bare-metal / VM / LXC (Tomcat, Jetty, etc.) | `/etc/guacamole/extensions/` |
   | All-in-one Docker (`jwetzell`, `oznu`, etc.) | `/config/guacamole/extensions/` (in your mapped `/config` volume) |
   | Official Docker (`guacamole/guacamole`) / Kubernetes | `<GUACAMOLE_HOME>/extensions/` (mount a volume and set `GUACAMOLE_HOME`) |

3. Restart Guacamole and refresh your browser.

> To verify it loaded, check your Guacamole/Tomcat logs for `Extension "Guac Mobile UI" loaded.` To update or uninstall, replace or remove `guac-mobile-ui.jar` and restart Guacamole.
