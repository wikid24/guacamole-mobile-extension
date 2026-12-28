# Guac Mobile UI

A touch-friendly mobile overlay extension for [Apache Guacamole](https://guacamole.apache.org/) that makes controlling remote desktops and terminals from a phone or tablet fast and reliable—with a draggable floating pill bar, dedicated Backspace button, sticky modifier keys, swipeable navigation/Fn keys, and a two-way clipboard drawer.

![Guac Mobile UI Overlay](docs/mobile-overlay.png)

## Features

- **Draggable, Collapsible Top Pill Bar** — Always-accessible floating controls (`Aa`, `⌫`, `⌘ Keys`, `📋 Clip`, `☰ Menu` on mobile; compact `⌘ Keys`, `📋 Clip`, `☰ Menu` on desktop). Drag `⋮⋮` anywhere on screen, tap `⋮⋮` to collapse/expand into a tiny pill, or double-tap `⋮⋮` to recenter. Automatically hides on login, disconnect, and status modals, and shifts clear of the desktop sidebar menu when open.
- **Dedicated `⌫` Backspace Button** — Instant, hold-to-repeat Backspace right in the top pill bar (and in the keys bar) that keeps your mobile keyboard open—no fighting unreliable mobile keyboard backspace events.
- **Raw Mobile Keyboard Input (`Aa`)** — Opens your phone's keyboard without shifting or resizing the remote desktop display, with autocorrect/spellcheck hints disabled and clean stateless character forwarding (or focuses Guacamole's native text box when using *Text input* mode).
- **Sticky Modifier Keys** — Tap `Ctrl`, `Alt`, `Shift`, or `⊞ Win` to latch it (highlighted in blue), then press any key on your phone's keyboard or the key bar to send combos like `Ctrl+C`, `Alt+Tab`, `Win+R`, or `Ctrl+Alt+Del`. Modifiers auto-release after the combo is sent.
- **Swipeable Navigation & Pinned Function Keys** — A keyboard-aware bottom bar with hold-to-repeat arrow keys (`◀ ▲ ▼ ▶`), `⌫`, `Del`, `PgUp`, `PgDn`, plus `Esc`, `Tab`, `Home`, `End`, `Ins`, and a pinned `Fn` toggle (`F1`–`F12`) always one tap away. Automatically docks cleanly above Guacamole's *Text input* bar and *On-screen keyboard*.
- **Two-Way Clipboard & Keystroke Typer (`📋 Clip`)** — Open a draggable drawer to push/pull text with the remote clipboard, or type text directly as raw keystrokes when clipboard sync isn't available (such as login screens, VM consoles, or over HTTP). Press `Esc` to dismiss on desktop.
- **Full-Width Mobile Guacamole Menu (`☰ Menu`)** — Opens Apache Guacamole's sidebar menu cleanly across the full mobile screen with full vertical scrolling and the pill bar always accessible on top, without blocking browser "Paste" permission popups.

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

## Known Issues

- **Android keyboard autocorrect / auto-capitalization:** Some Android virtual keyboards ignore browser `autocorrect="off"` and `autocapitalize="none"` hints, which can alter, auto-capitalize, or duplicate characters sent to the remote session. As a workaround, turn off autocorrect/auto-capitalization in your keyboard settings or use **`📋 Clip` → Type Keys** for exact commands.
- **Android keyboard Backspace key:** On certain Android keyboards and browsers, pressing the virtual keyboard's Backspace key may not register on the first tap or may require multiple presses. Use the dedicated on-screen **`⌫`** button in the floating top pill bar (or in the special keys bar) instead—it sends Backspace immediately and supports press-and-hold repeat.
