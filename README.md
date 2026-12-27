# FerroIDE — Professional Rust IDE

FerroIDE is a local Rust IDE powered by an asynchronous Rust backend (`axum` + `tokio` + `portable-pty` + `rust-analyzer` bridge) and a Monaco-based workbench UI.

## Included Features
- **Full Rust LSP (`rust-analyzer`)**: Autocomplete, hover types & docs, go-to-definition (`F12` / Ctrl+Click), find references (`Shift+F12`), rename symbol (`F2`), quick fixes (`Ctrl+.`), inlay type/parameter hints, and file symbol outline.
- **Cargo Suite & Crate Manager**: Run (`Ctrl+F5`), Build (`Ctrl+B`), Check, Clippy, Test Explorer (all tests + single-test runner), `rustfmt` (`Shift+Alt+F`), `cargo add`/`remove`/`update`, target triple selector, Debug/Release profiles, custom `RUSTFLAGS`, and `--features`.
- **Advanced Rust Tools**:
  - **Macro Expansion Inspector** (`rust-analyzer/expandMacro` on cursor)
  - **Interactive Crate Dependency Graph** + `cargo tree` viewer
  - **Compiler Error Explainer** (`rustc --explain <code>`)
  - **Cargo Doc Builder & Built-in Docs Viewer** (`cargo doc --no-deps`)
  - **Benchmarks (`cargo bench`) & Miri Check (`cargo +nightly miri test`)**
- **Integrated Windows ConPTY Terminal**: Multi-tab interactive PowerShell / CMD terminal (`xterm.js`) with MSVC linker environment auto-detected.
- **Git Source Control**: Branch indicator, working tree status, stage/unstage, commit, and Monaco Side-by-Side Diff Viewer.
- **Customization & Settings**: 5 themes (Dark Pro, Zed Minimalist, Warm Rustacean, High Contrast, Light), Vim keybindings mode, font/tab settings, auto-save, format-on-save, clippy-on-save, and inline error lens.

## Quick Launch
Run from PowerShell:
```powershell
.\launch-ferro-ide.ps1
```
Or launch the compiled binary directly with any workspace path:
```powershell
.\target\release\ferro-ide.exe --port 4321 --workspace "C:\path\to\your\rust\project" --open
```

## Keyboard Shortcuts
- `Ctrl+S` — Save (with optional `rustfmt` & Clippy on save)
- `Ctrl+P` — Quick Open file
- `Ctrl+Shift+P` — Command Palette
- `Ctrl+Shift+F` — Search across workspace
- `Ctrl+F5` — Cargo Run
- `Ctrl+B` — Cargo Build
- `Shift+Alt+F` — Format active file
- `F12` / `Shift+F12` / `F2` — Go to Definition / Find References / Rename Symbol
