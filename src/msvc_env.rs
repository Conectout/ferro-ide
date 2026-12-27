use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;

static MSVC_ENV: OnceLock<HashMap<String, String>> = OnceLock::new();

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolchainInfo {
    pub rustc_version: String,
    pub cargo_version: String,
    pub rust_analyzer_version: String,
    pub has_clippy: bool,
    pub has_rustfmt: bool,
    pub has_miri: bool,
    pub has_msvc_linker: bool,
    pub linker_source: String,
    pub installed_targets: Vec<String>,
    pub toolchains: Vec<String>,
}

fn find_vcvars64() -> Option<PathBuf> {
    let fixed_candidates = [
        r"C:\Program Files\Microsoft Visual Studio\18\Community\VC\Auxiliary\Build\vcvars64.bat",
        r"C:\Program Files\Microsoft Visual Studio\18\Professional\VC\Auxiliary\Build\vcvars64.bat",
        r"C:\Program Files\Microsoft Visual Studio\18\Enterprise\VC\Auxiliary\Build\vcvars64.bat",
        r"C:\Program Files\Microsoft Visual Studio\18\BuildTools\VC\Auxiliary\Build\vcvars64.bat",
        r"C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Auxiliary\Build\vcvars64.bat",
        r"C:\Program Files\Microsoft Visual Studio\2022\Professional\VC\Auxiliary\Build\vcvars64.bat",
        r"C:\Program Files\Microsoft Visual Studio\2022\Enterprise\VC\Auxiliary\Build\vcvars64.bat",
        r"C:\Program Files\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat",
        r"C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat",
        r"C:\Program Files (x86)\Microsoft Visual Studio\2019\BuildTools\VC\Auxiliary\Build\vcvars64.bat",
    ];

    for c in fixed_candidates {
        let p = PathBuf::from(c);
        if p.exists() {
            return Some(p);
        }
    }

    for root in [
        r"C:\Program Files\Microsoft Visual Studio",
        r"C:\Program Files (x86)\Microsoft Visual Studio",
    ] {
        let root_path = Path::new(root);
        if let Ok(years) = std::fs::read_dir(root_path) {
            for year in years.flatten() {
                if let Ok(editions) = std::fs::read_dir(year.path()) {
                    for edition in editions.flatten() {
                        let candidate = edition.path().join("VC/Auxiliary/Build/vcvars64.bat");
                        if candidate.exists() {
                            return Some(candidate);
                        }
                    }
                }
            }
        }
    }

    None
}

fn check_link_in_path(path_var: &str) -> bool {
    path_var
        .split(';')
        .filter(|s| !s.is_empty())
        .any(|dir| Path::new(dir).join("link.exe").exists())
}

pub fn get_msvc_env() -> &'static HashMap<String, String> {
    MSVC_ENV.get_or_init(|| {
        let mut captured = HashMap::new();
        let current_path = std::env::var("PATH").unwrap_or_default();
        if check_link_in_path(&current_path) {
            return captured;
        }

        if let Some(vcvars) = find_vcvars64() {
            let probe_bat = std::env::temp_dir().join("ferro_ide_vcvars_probe.cmd");
            let bat_body = format!("@echo off\r\ncall \"{}\" >nul\r\nset\r\n", vcvars.display());
            if std::fs::write(&probe_bat, bat_body).is_ok() {
                let mut probe_cmd = Command::new("cmd");
                probe_cmd.args(["/d", "/c"]).arg(&probe_bat);
                hide_console_std(&mut probe_cmd);
                if let Ok(output) = probe_cmd.output() {
                    let _ = std::fs::remove_file(&probe_bat);
                    if output.status.success() {
                        let stdout = String::from_utf8_lossy(&output.stdout);
                        for line in stdout.lines() {
                            if let Some((k, v)) = line.split_once('=') {
                                let upper = k.to_ascii_uppercase();
                                if matches!(
                                    upper.as_str(),
                                    "PATH"
                                        | "LIB"
                                        | "LIBPATH"
                                        | "INCLUDE"
                                        | "WINDOWSSDKDIR"
                                        | "WINDOWSSDKVERSION"
                                        | "VCINSTALLDIR"
                                        | "VCTOOLSINSTALLDIR"
                                ) {
                                    captured.insert(k.to_string(), v.to_string());
                                }
                            }
                        }
                    }
                }
            }
        }
        captured
    })
}

pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub fn hide_console_std(cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
}

pub fn hide_console_tokio(cmd: &mut tokio::process::Command) {
    #[cfg(windows)]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
}

pub fn apply_env_std(cmd: &mut Command, custom_rustflags: Option<&str>) {
    hide_console_std(cmd);
    for (k, v) in get_msvc_env() {
        cmd.env(k, v);
    }
    if let Some(flags) = custom_rustflags {
        let trimmed = flags.trim();
        if !trimmed.is_empty() {
            cmd.env("RUSTFLAGS", trimmed);
        }
    }
}

pub fn apply_env_tokio(cmd: &mut tokio::process::Command, custom_rustflags: Option<&str>) {
    hide_console_tokio(cmd);
    for (k, v) in get_msvc_env() {
        cmd.env(k, v);
    }
    if let Some(flags) = custom_rustflags {
        let trimmed = flags.trim();
        if !trimmed.is_empty() {
            cmd.env("RUSTFLAGS", trimmed);
        }
    }
}

fn run_capture(program: &str, args: &[&str]) -> String {
    let mut cmd = Command::new(program);
    cmd.args(args);
    apply_env_std(&mut cmd, None);
    match cmd.output() {
        Ok(out) => {
            let stdout = String::from_utf8_lossy(&out.stdout).trim().to_string();
            let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
            if !stdout.is_empty() {
                stdout
            } else {
                stderr
            }
        }
        Err(_) => "Not installed".to_string(),
    }
}

pub fn inspect_toolchain() -> ToolchainInfo {
    let rustc_version = run_capture("rustc", &["--version"]);
    let cargo_version = run_capture("cargo", &["--version"]);
    let rust_analyzer_version = run_capture("rust-analyzer", &["--version"]);
    let components = run_capture("rustup", &["component", "list", "--installed"]);
    let targets_raw = run_capture("rustup", &["target", "list", "--installed"]);
    let toolchains_raw = run_capture("rustup", &["toolchain", "list"]);

    let installed_targets = targets_raw
        .lines()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "Not installed")
        .map(ToString::to_string)
        .collect();

    let toolchains = toolchains_raw
        .lines()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "Not installed")
        .map(ToString::to_string)
        .collect();

    let current_path = std::env::var("PATH").unwrap_or_default();
    let msvc = get_msvc_env();
    let has_msvc_linker = check_link_in_path(&current_path)
        || msvc
            .iter()
            .find(|(k, _)| k.eq_ignore_ascii_case("PATH"))
            .is_some_and(|(_, v)| check_link_in_path(v));

    let linker_source = if check_link_in_path(&current_path) {
        "System PATH".to_string()
    } else if has_msvc_linker {
        find_vcvars64()
            .map(|p| format!("Auto-detected ({})", p.display()))
            .unwrap_or_else(|| "Auto-detected MSVC".to_string())
    } else {
        "Missing link.exe (MSVC Build Tools needed)".to_string()
    };

    ToolchainInfo {
        rustc_version,
        cargo_version,
        rust_analyzer_version,
        has_clippy: components.contains("clippy") || run_capture("cargo", &["clippy", "--version"]).contains("clippy"),
        has_rustfmt: components.contains("rustfmt") || run_capture("rustfmt", &["--version"]).contains("rustfmt"),
        has_miri: components.contains("miri"),
        has_msvc_linker,
        linker_source,
        installed_targets,
        toolchains,
    }
}
