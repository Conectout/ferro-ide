#![cfg_attr(all(not(debug_assertions), windows), windows_subsystem = "windows")]

use serde::Deserialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use tao::{
    dpi::LogicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoopBuilder},
    window::{Icon, WindowBuilder},
};
use wry::WebViewBuilder;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const FERRO_IDE_EXE: &[u8] = include_bytes!("../../target/release/ferro-ide.exe");
const FERRO_ICO: &[u8] = include_bytes!("../../assets/ferroide.ico");
const FERRO_LOGO_PNG: &[u8] = include_bytes!("../../assets/ferroide-logo.png");

const SAMPLE_ROOT_TOML: &str = include_str!("../../sample-workspace/Cargo.toml");
const SAMPLE_CORE_TOML: &str = include_str!("../../sample-workspace/crates/ferro_core/Cargo.toml");
const SAMPLE_CORE_LIB: &str = include_str!("../../sample-workspace/crates/ferro_core/src/lib.rs");
const SAMPLE_APP_TOML: &str = include_str!("../../sample-workspace/crates/ferro_app/Cargo.toml");
const SAMPLE_APP_MAIN: &str = include_str!("../../sample-workspace/crates/ferro_app/src/main.rs");

#[derive(Debug, Clone)]
enum UserEvent {
    InstallFinished(Result<(String, bool), String>),
    CloseWindow,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct IpcMessage {
    action: String,
    #[serde(default)]
    desktop_shortcut: bool,
    #[serde(default)]
    start_menu_shortcut: bool,
    #[serde(default)]
    launch_after: bool,
}

fn hide_console(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
}

fn default_install_dir() -> PathBuf {
    let base = dirs::data_local_dir().unwrap_or_else(|| PathBuf::from(r"C:\Program Files"));
    base.join("Programs").join("FerroIDE")
}

fn create_shortcut(lnk_path: &Path, target: &Path, icon: &Path, work_dir: &Path) -> Result<(), String> {
    if let Some(parent) = lnk_path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let esc = |p: &Path| p.to_string_lossy().replace('\'', "''");
    let script = format!(
        "$ws = New-Object -ComObject WScript.Shell; \
         $s = $ws.CreateShortcut('{}'); \
         $s.TargetPath = '{}'; \
         $s.WorkingDirectory = '{}'; \
         $s.IconLocation = '{}'; \
         $s.Description = 'FerroIDE — Professional Rust IDE'; \
         $s.Save()",
        esc(lnk_path),
        esc(target),
        esc(work_dir),
        esc(icon),
    );
    let mut cmd = Command::new("powershell.exe");
    cmd.args(["-NoProfile", "-NonInteractive", "-Command", &script]);
    hide_console(&mut cmd);
    let out = cmd.output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).to_string());
    }
    Ok(())
}

fn register_uninstall(install_dir: &Path, exe_path: &Path, icon_path: &Path) {
    let key = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\FerroIDE";
    let uninstaller = install_dir.join("FerroIDE-Setup.exe");
    let uninstall_cmd = format!("\"{}\" --uninstall", uninstaller.display());

    let pairs = [
        ("DisplayName", "FerroIDE"),
        ("Publisher", "CONECTOUT"),
        ("DisplayVersion", "0.2.0"),
        ("InstallLocation", &install_dir.to_string_lossy()),
        ("DisplayIcon", &icon_path.to_string_lossy()),
        ("UninstallString", &uninstall_cmd),
        ("URLInfoAbout", "https://ferroide.conectout.com"),
    ];

    for (name, val) in pairs {
        let mut cmd = Command::new("reg.exe");
        cmd.args(["add", key, "/v", name, "/t", "REG_SZ", "/d", val, "/f"]);
        hide_console(&mut cmd);
        let _ = cmd.output();
    }
    let _ = exe_path;
}

fn perform_install(
    desktop_shortcut: bool,
    start_menu_shortcut: bool,
) -> Result<PathBuf, String> {
    let install_dir = default_install_dir();
    fs::create_dir_all(&install_dir).map_err(|e| e.to_string())?;

    let target_exe = install_dir.join("ferro-ide.exe");
    let target_ico = install_dir.join("ferroide.ico");

    fs::write(&target_exe, FERRO_IDE_EXE)
        .map_err(|e| format!("Failed to write ferro-ide.exe (close FerroIDE if open): {e}"))?;
    fs::write(&target_ico, FERRO_ICO).map_err(|e| e.to_string())?;

    // Copy self for Windows Apps & Features uninstaller
    if let Ok(self_exe) = std::env::current_exe() {
        let uninst_copy = install_dir.join("FerroIDE-Setup.exe");
        if self_exe != uninst_copy {
            let _ = fs::copy(&self_exe, &uninst_copy);
        }
    }

    // Write bundled sample-workspace so first launch opens immediately into a working multi-crate Rust project
    let sample_dir = install_dir.join("sample-workspace");
    let core_src = sample_dir.join("crates").join("ferro_core").join("src");
    let app_src = sample_dir.join("crates").join("ferro_app").join("src");
    fs::create_dir_all(&core_src).map_err(|e| e.to_string())?;
    fs::create_dir_all(&app_src).map_err(|e| e.to_string())?;
    fs::write(sample_dir.join("Cargo.toml"), SAMPLE_ROOT_TOML).map_err(|e| e.to_string())?;
    fs::write(sample_dir.join("crates").join("ferro_core").join("Cargo.toml"), SAMPLE_CORE_TOML)
        .map_err(|e| e.to_string())?;
    fs::write(core_src.join("lib.rs"), SAMPLE_CORE_LIB).map_err(|e| e.to_string())?;
    fs::write(sample_dir.join("crates").join("ferro_app").join("Cargo.toml"), SAMPLE_APP_TOML)
        .map_err(|e| e.to_string())?;
    fs::write(app_src.join("main.rs"), SAMPLE_APP_MAIN).map_err(|e| e.to_string())?;

    if desktop_shortcut {
        let desktop = dirs::desktop_dir()
            .or_else(|| dirs::home_dir().map(|h| h.join("Desktop")))
            .ok_or("Could not resolve Desktop folder")?;
        create_shortcut(
            &desktop.join("FerroIDE.lnk"),
            &target_exe,
            &target_ico,
            &install_dir,
        )?;
    }

    if start_menu_shortcut {
        if let Some(roaming) = dirs::config_dir() {
            let start_menu = roaming
                .join("Microsoft")
                .join("Windows")
                .join("Start Menu")
                .join("Programs");
            create_shortcut(
                &start_menu.join("FerroIDE.lnk"),
                &target_exe,
                &target_ico,
                &install_dir,
            )?;
        }
    }

    register_uninstall(&install_dir, &target_exe, &target_ico);
    Ok(install_dir)
}

fn perform_uninstall() {
    if let Some(desktop) = dirs::desktop_dir().or_else(|| dirs::home_dir().map(|h| h.join("Desktop"))) {
        let _ = fs::remove_file(desktop.join("FerroIDE.lnk"));
    }
    if let Some(roaming) = dirs::config_dir() {
        let start_menu_lnk = roaming
            .join("Microsoft")
            .join("Windows")
            .join("Start Menu")
            .join("Programs")
            .join("FerroIDE.lnk");
        let _ = fs::remove_file(start_menu_lnk);
    }

    let mut reg_cmd = Command::new("reg.exe");
    reg_cmd.args([
        "delete",
        r"HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\FerroIDE",
        "/f",
    ]);
    hide_console(&mut reg_cmd);
    let _ = reg_cmd.output();

    let install_dir = default_install_dir();
    let _ = fs::remove_file(install_dir.join("ferro-ide.exe"));
    let _ = fs::remove_file(install_dir.join("ferroide.ico"));
    let _ = fs::remove_dir_all(install_dir.join("sample-workspace"));
}

fn launch_installed_ide(install_dir: &Path) {
    let exe = install_dir.join("ferro-ide.exe");
    let _ = Command::new(&exe).current_dir(install_dir).spawn();
}

fn load_window_icon() -> Option<Icon> {
    let img = image::load_from_memory(FERRO_LOGO_PNG).ok()?.into_rgba8();
    let (w, h) = img.dimensions();
    Icon::from_rgba(img.into_raw(), w, h).ok()
}

fn build_installer_html(install_dir: &Path) -> String {
    let dir_escaped = install_dir
        .to_string_lossy()
        .replace('\\', "\\\\")
        .replace('<', "&lt;");
    format!(
        r#"<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
  * {{ box-sizing: border-box; }}
  body {{
    margin: 0;
    background: #12151a;
    color: #e2e7f0;
    font-family: "Segoe UI", system-ui, sans-serif;
    padding: 24px;
    user-select: none;
  }}
  .card {{
    background: #181c24;
    border: 1px solid #2b3342;
    border-radius: 12px;
    padding: 22px;
  }}
  .head {{ display: flex; align-items: center; gap: 14px; margin-bottom: 16px; }}
  .badge {{
    width: 48px; height: 48px; border-radius: 12px;
    background: linear-gradient(135deg, #e47843, #b53f1a);
    display: grid; place-items: center;
    font-weight: 800; font-size: 20px; color: #fff;
  }}
  h1 {{ margin: 0; font-size: 20px; }}
  .sub {{ color: #8c96a8; font-size: 12.5px; margin-top: 2px; }}
  .path-box {{
    background: #101318;
    border: 1px solid #282f3d;
    border-radius: 8px;
    padding: 9px 12px;
    font-family: Consolas, monospace;
    font-size: 12px;
    color: #b7c2d4;
    margin: 10px 0 16px;
    word-break: break-all;
  }}
  label {{
    display: flex; align-items: center; gap: 8px;
    font-size: 13px; margin-bottom: 10px; cursor: pointer;
  }}
  input[type="checkbox"] {{ accent-color: #e47843; width: 15px; height: 15px; }}
  .actions {{
    display: flex; justify-content: flex-end; gap: 10px; margin-top: 20px;
  }}
  button {{
    height: 36px; padding: 0 16px; border-radius: 8px;
    border: 1px solid #323b4d; background: #222834; color: #e2e7f0;
    font-weight: 600; font-size: 13px; cursor: pointer;
  }}
  button.primary {{
    background: #e47843; border-color: transparent; color: #fff;
  }}
  button:disabled {{ opacity: 0.55; cursor: not-allowed; }}
  .status {{
    margin-top: 12px; font-size: 12.5px; min-height: 20px; color: #4ec98b;
  }}
  .status.err {{ color: #f16d6d; }}
</style>
</head>
<body>
  <div class="card">
    <div class="head">
      <div class="badge">Fe</div>
      <div>
        <h1>FerroIDE Setup (v0.2.0)</h1>
        <div class="sub">CONECTOUT · Standalone Native Rust IDE</div>
      </div>
    </div>
    <div style="font-size:12px;color:#8c96a8;">Install Location:</div>
    <div class="path-box">{dir_escaped}</div>
    <label><input id="desktop" type="checkbox" checked /> Create Desktop shortcut (FerroIDE)</label>
    <label><input id="startmenu" type="checkbox" checked /> Create Start Menu shortcut</label>
    <label><input id="launch" type="checkbox" checked /> Launch FerroIDE in its own window after install</label>
    <div id="status" class="status"></div>
    <div class="actions">
      <button id="closeBtn" onclick="window.ipc.postMessage(JSON.stringify({{action:'close'}}))">Cancel</button>
      <button id="installBtn" class="primary" onclick="startInstall()">Install FerroIDE</button>
    </div>
  </div>
  <script>
    function startInstall() {{
      document.getElementById('installBtn').disabled = true;
      document.getElementById('status').className = 'status';
      document.getElementById('status').textContent = 'Installing FerroIDE and creating shortcuts...';
      window.ipc.postMessage(JSON.stringify({{
        action: 'install',
        desktopShortcut: document.getElementById('desktop').checked,
        startMenuShortcut: document.getElementById('startmenu').checked,
        launchAfter: document.getElementById('launch').checked
      }}));
    }}
    window.__onInstallResult = function(ok, msg) {{
      const st = document.getElementById('status');
      const btn = document.getElementById('installBtn');
      const closeBtn = document.getElementById('closeBtn');
      if (ok) {{
        st.className = 'status';
        st.textContent = 'Installed! Desktop shortcut created at ' + msg;
        btn.style.display = 'none';
        closeBtn.textContent = 'Finish';
        closeBtn.className = 'primary';
      }} else {{
        st.className = 'status err';
        st.textContent = msg;
        btn.disabled = false;
      }}
    }};
  </script>
</body>
</html>"#
    )
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    if args.iter().any(|a| a.eq_ignore_ascii_case("--uninstall")) {
        perform_uninstall();
        return;
    }
    if args
        .iter()
        .any(|a| a == "--silent" || a.eq_ignore_ascii_case("/S") || a == "-S")
    {
        if let Err(e) = perform_install(true, true) {
            eprintln!("Install error: {e}");
            std::process::exit(1);
        }
        return;
    }

    let install_dir = default_install_dir();
    let html = build_installer_html(&install_dir);

    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    let window = WindowBuilder::new()
        .with_title("FerroIDE Setup — CONECTOUT")
        .with_inner_size(LogicalSize::new(540.0, 420.0))
        .with_resizable(false)
        .with_window_icon(load_window_icon())
        .build(&event_loop)
        .expect("Failed to create installer window");

    let webview = WebViewBuilder::new()
        .with_html(html)
        .with_ipc_handler(move |req| {
            if let Ok(msg) = serde_json::from_str::<IpcMessage>(req.body()) {
                if msg.action == "close" {
                    let _ = proxy.send_event(UserEvent::CloseWindow);
                } else if msg.action == "install" {
                    let p = proxy.clone();
                    let launch = msg.launch_after;
                    let desktop = msg.desktop_shortcut;
                    let start = msg.start_menu_shortcut;
                    std::thread::spawn(move || {
                        let res = perform_install(desktop, start)
                            .map(|dir| (dir.to_string_lossy().to_string(), launch));
                        let _ = p.send_event(UserEvent::InstallFinished(res));
                    });
                }
            }
        })
        .build(&window)
        .expect("Failed to build installer WebView");

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            }
            | Event::UserEvent(UserEvent::CloseWindow) => {
                *control_flow = ControlFlow::Exit;
            }
            Event::UserEvent(UserEvent::InstallFinished(res)) => match res {
                Ok((dir_str, launch_after)) => {
                    let js = format!(
                        "window.__onInstallResult(true, {})",
                        serde_json::to_string(&dir_str).unwrap_or_default()
                    );
                    let _ = webview.evaluate_script(&js);
                    if launch_after {
                        launch_installed_ide(Path::new(&dir_str));
                        *control_flow = ControlFlow::Exit;
                    }
                }
                Err(err) => {
                    let js = format!(
                        "window.__onInstallResult(false, {})",
                        serde_json::to_string(&err).unwrap_or_default()
                    );
                    let _ = webview.evaluate_script(&js);
                }
            },
            _ => {}
        }
    });
}
