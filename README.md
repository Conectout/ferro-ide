<div align="center">

<img src="assets/ferroide-logo.png" alt="FerroIDE Logo" width="128" height="128" />

# FerroIDE

**A fast, full-featured Rust IDE powered by a Rust (`Axum` + `Tokio`) backend, `rust-analyzer` LSP, native ConPTY terminal, and Monaco Editor.**

[![Rust Edition](https://img.shields.io/badge/Rust-2024%20Edition-e47843?style=for-the-badge&logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![Backend](https://img.shields.io/badge/Backend-Axum%20%2B%20Tokio-232730?style=for-the-badge&logo=rust&logoColor=e47843)](https://github.com/tokio-rs/axum)
[![Frontend](https://img.shields.io/badge/Editor-Monaco%20%2B%20React-1d2430?style=for-the-badge&logo=react&logoColor=58a6ff)](https://microsoft.github.io/monaco-editor/)
[![LSP](https://img.shields.io/badge/LSP-rust--analyzer-2d5f4c?style=for-the-badge)](https://rust-analyzer.github.io/)
[![Platform](https://img.shields.io/badge/Platform-Windows%20(ConPTY%20%2B%20MSVC)-1b2029?style=for-the-badge&logo=windows&logoColor=white)](#compiler--toolchain-integration)

<br />

[![Download FerroIDE-Setup.exe](https://img.shields.io/badge/Download-FerroIDE--Setup.exe%20(Installer)-238651?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/Conectout/ferro-ide/releases/latest/download/FerroIDE-Setup.exe)
[![Portable ferro-ide.exe](https://img.shields.io/badge/Portable-ferro--ide.exe-1f242d?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/Conectout/ferro-ide/releases/latest/download/ferro-ide.exe)
[![View Releases](https://img.shields.io/badge/GitHub-Releases-1f242d?style=for-the-badge&logo=github&logoColor=white)](https://github.com/Conectout/ferro-ide/releases)

> **Native Desktop Window + Desktop Shortcut:** Run [`FerroIDE-Setup.exe`](https://github.com/Conectout/ferro-ide/releases/latest/download/FerroIDE-Setup.exe) to install FerroIDE, create your **Desktop shortcut**, and launch FerroIDE in its **own standalone WebView2 desktop window** (not Chrome).

</div>

---

<div align="center">
  <img src="assets/ferroide-workbench.png" alt="FerroIDE Workbench Preview" width="100%" />
</div>

---

## Compiler & Toolchain Integration

> **Does FerroIDE bundle an internal copy of `rustc`?**  
> **No** — FerroIDE does not ship a standalone compiler binary inside the repository. Instead, it connects directly to your installed Rust toolchain (`rustc`, `cargo`, `rustup`, `rust-analyzer`, `clippy`, `rustfmt`, and optional `miri`) so you always compile with the exact Rust version and targets managed by `rustup`.

### Zero-Friction Windows MSVC Auto-Detection
On Windows, Rust's MSVC target (`x86_64-pc-windows-msvc`) requires Visual Studio's `link.exe` and Windows SDK paths. FerroIDE includes built-in MSVC environment detection ([`src/msvc_env.rs`](src/msvc_env.rs)) that automatically locates Visual Studio `vcvars64.bat` and injects `PATH`, `LIB`, `INCLUDE`, and SDK variables into Cargo builds, `rust-analyzer`, and the integrated terminal — **no Developer Command Prompt needed**.

You can inspect `rustc`, `cargo`, `rust-analyzer`, `clippy`, `rustfmt`, `miri`, installed target triples, and MSVC linker status anytime under **Settings → Toolchain Status**.

---

## Key Features

### Smart Rust Editor & `rust-analyzer` LSP
- **Monaco Editor** (bundled locally via Vite — zero external CDN dependency) with Rust & TOML syntax highlighting, minimap, multi-tab editing, and side-by-side split view.
- **Full `rust-analyzer` WebSocket Bridge** ([`src/lsp.rs`](src/lsp.rs)):
  - Context-aware autocomplete with snippets and documentation
  - Hover type signatures & docstrings
  - Go to Definition (`F12` / `Ctrl+Click`), Find References (`Shift+F12`), and Cross-file Rename (`F2`)
  - Inlay type, parameter, and chaining hints
  - Code Actions / Quick Fixes (`Ctrl+.`) and live File Symbol Outline
- **Inline Error Lens** displaying compiler/LSP diagnostics directly on source lines.
- **Optional Vim Keybindings** (`monaco-vim`) with live mode indicator in the status bar.

### Cargo Suite & Crate Manager
- **One-Click Cargo Actions:** `Run` (`Ctrl+F5`), `Build` (`Ctrl+B`), `Check`, `Clippy`, `Test`, `Bench`, `Miri` (`cargo +nightly miri test`), and **Download `.exe`** (compiles your Rust project in `--release` mode and downloads the `.exe` directly from the browser) with real-time ANSI output and clickable `file:line:col` jump links.
- **Multi-Crate Workspace Controls:** Select target package (`-p`), binary target (`--bin`), profile (`Debug` / `Release`), target triple (`--target`), custom `RUSTFLAGS`, `--features`, `--all-features`, and CLI run arguments.
- **Visual Crate Manager:** Add crates (`cargo add` with version/features/`--dev`), remove crates (`cargo remove`), update `Cargo.lock`, and build & preview crate documentation (`cargo doc --no-deps`) directly inside an IDE tab.
- **Structured Test Explorer:** Parses `cargo test` results (`ok` / `FAILED` / `ignored`) with per-test re-run buttons.
- **Formatting & Explanations:** Format active buffer or workspace with `rustfmt` (`Shift+Alt+F` or format-on-save) and inspect any compiler error code (`E0382`, `E0502`, etc.) via `rustc --explain`.

### Advanced Rust Visualization & Workspace Tools
- **Macro Expansion Inspector:** Expand declarative and procedural macros under the cursor via `rust-analyzer/expandMacro`.
- **Interactive Crate Dependency Graph:** Visual SVG dependency graph showing workspace crates and transitive dependencies alongside raw `cargo tree` output.
- **Integrated ConPTY Terminal:** Multi-tab PowerShell and CMD terminal powered by `portable-pty` and `xterm.js` with full ANSI color and resize support.
- **Git Source Control:** Branch status, stage/unstage, commit, and Monaco Side-by-Side Diff Viewer comparing `HEAD` against your working tree.
- **Project & Workspace Wizard:** Browse local folders, switch recent workspaces, or scaffold new `--bin`, `--lib`, or multi-crate Rust workspaces (`edition 2024` / `2021`).
- **5 Built-in Themes:** `Dark Pro` (default), `Zed Minimalist`, `Warm Rustacean`, `High Contrast`, and `Light`, persisted in `~/.ferro-ide/settings.json`.

---

## Architecture

```mermaid
flowchart LR
    UI["Monaco + React Workbench\n(xterm.js, SVG Dep Graph, DiffEditor)"]
    API["REST API\n(/api/fs, /api/cargo, /api/git, /api/settings)"]
    LSP["/ws/lsp\nJSON-RPC 2.0"]
    CARGO["/ws/cargo\nStreaming Runner"]
    PTY["/ws/terminal\nConPTY Bridge"]

    RA["rust-analyzer"]
    TOOL["cargo / rustc / clippy / rustfmt"]
    SH["PowerShell / CMD"]
    MSVC["Auto-Detected MSVC Env\n(vcvars64.bat)"]

    UI <--> API
    UI <--> LSP <--> RA
    UI <--> CARGO <--> TOOL
    UI <--> PTY <--> SH
    MSVC -. injects PATH/LIB/INCLUDE .-> RA
    MSVC -.-> TOOL
    MSVC -.-> SH
```

---

## Quick Start

### Option A: Direct Windows Installer (`FerroIDE-Setup.exe` — Recommended)
1. Download [`FerroIDE-Setup.exe`](https://github.com/Conectout/ferro-ide/releases/latest/download/FerroIDE-Setup.exe) (or portable [`ferro-ide.exe`](https://github.com/Conectout/ferro-ide/releases/latest/download/ferro-ide.exe)) from [GitHub Releases](https://github.com/Conectout/ferro-ide/releases).
2. Run `FerroIDE-Setup.exe` — it installs to `%LOCALAPPDATA%\Programs\FerroIDE`, creates a **Desktop shortcut (`FerroIDE`)** and Start Menu shortcut, and launches FerroIDE in its **own native desktop window** (WebView2).
3. Make sure your system has Rust installed (`rustup component add rust-analyzer clippy rustfmt`).

#### Note on Windows Defender SmartScreen
Both `FerroIDE-Setup.exe` and `ferro-ide.exe` embed Windows PE metadata (`CompanyName: CONECTOUT`) and a SHA-256 Authenticode signature (`assets/CONECTOUT-Publisher.cer`). Because it is currently signed with a self-signed certificate rather than a paid CA-issued certificate (e.g. Microsoft Trusted Signing / DigiCert / Sectigo), Windows SmartScreen may still show *"Windows protected your PC"* on first download from the internet:
- On your own PC, click **More info → Run anyway** (or run `Unblock-File .\FerroIDE-Setup.exe` in PowerShell, or import `assets/CONECTOUT-Publisher.cer` into your Trusted Root/Publishers store).
- For zero-prompt public downloads across arbitrary Windows machines, sign the release binaries with a publicly trusted Code Signing certificate.

### Option B: Build from Source

#### Prerequisites
1. **Rust Toolchain** via [rustup.rs](https://rustup.rs/):
   ```powershell
   rustup component add rust-analyzer clippy rustfmt
   ```
2. **Node.js** (v18+ / v24+ for building the frontend bundle)
3. **Windows MSVC Build Tools** (Visual Studio C++ workload — auto-detected by FerroIDE)

### Build & Launch

#### 1. Build the Frontend Bundle
```powershell
npm.cmd --prefix frontend install
npm.cmd --prefix frontend run build
```

#### 2. Build & Run the Rust IDE Server
```powershell
cargo build --release
.\launch-ferro-ide.ps1
```
Or start the binary directly with any Rust project path:
```powershell
.\target\release\ferro-ide.exe --port 4321 --workspace "C:\path\to\your\rust\project" --open
```

> A starter multi-crate workspace ([`sample-workspace/`](sample-workspace)) with `ferro_core` (declarative macros + unit tests) and `ferro_app` (CLI binary) is bundled so you can test `rust-analyzer`, Cargo runs, macro expansion, dependency graphing, and tests immediately.

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl + S` | Save file (runs `rustfmt` & `clippy` if enabled) |
| `Ctrl + P` | Quick Open workspace file |
| `Ctrl + Shift + P` | Open Command Palette |
| `Ctrl + Shift + F` | Search across workspace files |
| `Ctrl + F5` | `cargo run` |
| `Ctrl + B` | `cargo build` |
| `Shift + Alt + F` | Format current file with `rustfmt` |
| `F12` / `Shift + F12` | Go to Definition / Find All References |
| `F2` | Rename Symbol across workspace |
| `Ctrl + .` | Show `rust-analyzer` Quick Fixes & Code Actions |

---

## Project Structure

```text
ferro-ide/
├── assets/                     # Logo & workbench preview images
├── src/                        # Rust Axum backend server
│   ├── main.rs                 # HTTP/WS router & static asset server
│   ├── msvc_env.rs             # Automatic Visual Studio vcvars64 detection & toolchain probe
│   ├── lsp.rs                  # WebSocket <-> rust-analyzer stdio JSON-RPC bridge
│   ├── cargo_ops.rs            # Streaming Cargo runner, diagnostics parser, fmt, doc, deps
│   ├── terminal.rs             # Windows ConPTY (portable-pty) terminal WebSocket
│   ├── fs_ops.rs               # Workspace wizard, folder browser, file CRUD, search
│   ├── git_ops.rs              # Git status, diff, stage, unstage, commit
│   ├── settings.rs             # Persisted IDE settings (~/.ferro-ide/settings.json)
│   └── state.rs                # Shared application state
├── frontend/                   # React + TypeScript + Vite + Monaco UI
│   ├── public/favicon.png      # FerroIDE app icon
│   └── src/                    # Workbench, LSP client, Monaco providers, xterm, modals
├── sample-workspace/           # Bundled multi-crate Rust sample project
│   └── crates/
│       ├── ferro_core/         # Library crate with define_metric! macro & unit tests
│       └── ferro_app/          # Binary crate consuming ferro_core
└── launch-ferro-ide.ps1        # One-click Windows launcher
```
