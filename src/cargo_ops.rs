use crate::fs_ops::to_rel_slash;
use crate::msvc_env;
use crate::state::AppState;
use axum::{
    body::Body,
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Path as AxumPath, Query, State,
    },
    http::{header, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use futures::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::Instant;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command as TokioCommand;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CargoActionRequest {
    pub action: String,
    pub package: Option<String>,
    pub bin: Option<String>,
    pub example: Option<String>,
    pub release: Option<bool>,
    pub target: Option<String>,
    pub features: Option<String>,
    pub all_features: Option<bool>,
    pub test_filter: Option<String>,
    pub args: Option<Vec<String>>,
    pub rustflags: Option<String>,
    pub custom_command: Option<String>,
}

#[derive(Debug, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticItem {
    pub file: String,
    pub line: usize,
    pub column: usize,
    pub end_line: usize,
    pub end_column: usize,
    pub severity: String,
    pub code: Option<String>,
    pub message: String,
    pub rendered: String,
    pub label: Option<String>,
    pub suggested_replacement: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FmtRequest {
    pub path: Option<String>,
    pub content: Option<String>,
    pub workspace_wide: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExplainRequest {
    pub code: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddCrateRequest {
    pub crate_name: String,
    pub version: Option<String>,
    pub features: Option<String>,
    pub dev: Option<bool>,
    pub package: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoveCrateRequest {
    pub crate_name: String,
    pub dev: Option<bool>,
    pub package: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DepGraphNode {
    pub id: String,
    pub name: String,
    pub version: String,
    pub is_workspace_member: bool,
    pub dependencies: Vec<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectDependency {
    pub package: String,
    pub manifest_path: String,
    pub name: String,
    pub spec: String,
    pub section: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DependenciesOverview {
    pub direct: Vec<DirectDependency>,
    pub graph: Vec<DepGraphNode>,
    pub tree_text: String,
}

pub async fn ws_cargo(ws: WebSocketUpgrade, State(state): State<AppState>) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_cargo_ws(socket, state))
}

async fn handle_cargo_ws(socket: WebSocket, state: AppState) {
    let (mut ws_tx, mut ws_rx) = socket.split();
    let (event_tx, mut event_rx) = tokio::sync::mpsc::unbounded_channel::<String>();

    let forward_task = tokio::spawn(async move {
        while let Some(msg) = event_rx.recv().await {
            if ws_tx.send(Message::Text(msg)).await.is_err() {
                break;
            }
        }
    });

    while let Some(Ok(msg)) = ws_rx.next().await {
        if let Message::Text(txt) = msg {
            if let Ok(req) = serde_json::from_str::<CargoActionRequest>(&txt) {
                let st = state.clone();
                let tx = event_tx.clone();
                tokio::spawn(async move {
                    run_cargo_action(st, req, tx).await;
                });
            }
        }
    }

    forward_task.abort();
}

fn build_cargo_args(req: &CargoActionRequest, use_json_diagnostics: bool) -> (String, Vec<String>) {
    let mut args = Vec::new();
    let mut program = "cargo".to_string();

    match req.action.as_str() {
        "miri" => {
            args.push("+nightly".to_string());
            args.push("miri".to_string());
            args.push("test".to_string());
        }
        "custom" => {
            let raw = req.custom_command.as_deref().unwrap_or("check");
            let parts: Vec<String> = raw
                .split_whitespace()
                .map(ToString::to_string)
                .collect();
            if let Some(first) = parts.first() {
                if first == "cargo" || first == "rustc" || first == "rustup" {
                    program = first.clone();
                    args.extend(parts.into_iter().skip(1));
                } else {
                    args.extend(parts);
                }
            }
            return (program, args);
        }
        other => {
            args.push(other.to_string());
        }
    }

    if let Some(pkg) = req.package.as_deref().filter(|s| !s.trim().is_empty()) {
        args.push("-p".to_string());
        args.push(pkg.trim().to_string());
    }
    if req.action == "run" {
        if let Some(bin) = req.bin.as_deref().filter(|s| !s.trim().is_empty()) {
            args.push("--bin".to_string());
            args.push(bin.trim().to_string());
        }
        if let Some(ex) = req.example.as_deref().filter(|s| !s.trim().is_empty()) {
            args.push("--example".to_string());
            args.push(ex.trim().to_string());
        }
    }
    if req.release.unwrap_or(false) && !matches!(req.action.as_str(), "check" | "clippy" | "doc") {
        args.push("--release".to_string());
    }
    if let Some(target) = req.target.as_deref().filter(|s| !s.trim().is_empty()) {
        args.push("--target".to_string());
        args.push(target.trim().to_string());
    }
    if req.all_features.unwrap_or(false) {
        args.push("--all-features".to_string());
    } else if let Some(feats) = req.features.as_deref().filter(|s| !s.trim().is_empty()) {
        args.push("--features".to_string());
        args.push(feats.trim().to_string());
    }

    if use_json_diagnostics && matches!(req.action.as_str(), "check" | "clippy" | "build") {
        args.push("--message-format=json-diagnostic-rendered-ansi".to_string());
    }

    if req.action == "doc" {
        args.push("--no-deps".to_string());
    }

    if req.action == "clippy" {
        args.push("--".to_string());
        args.push("-W".to_string());
        args.push("clippy::all".to_string());
    }

    if req.action == "test" {
        if let Some(filter) = req.test_filter.as_deref().filter(|s| !s.trim().is_empty()) {
            args.push(filter.trim().to_string());
        }
        args.push("--".to_string());
        args.push("--nocapture".to_string());
    } else if req.action == "run" {
        if let Some(extra) = &req.args {
            if !extra.is_empty() {
                args.push("--".to_string());
                args.extend(extra.iter().cloned());
            }
        }
    }

    (program, args)
}

fn parse_compiler_diagnostic(val: &serde_json::Value) -> Option<DiagnosticItem> {
    if val.get("reason")?.as_str()? != "compiler-message" {
        return None;
    }
    let msg = val.get("message")?;
    let level = msg.get("level")?.as_str()?.to_string();
    let text = msg.get("message")?.as_str()?.to_string();
    if text.starts_with("aborting due to") || text.contains("warning emitted") || text.contains("warnings emitted") {
        return None;
    }
    let code = msg
        .get("code")
        .and_then(|c| c.get("code"))
        .and_then(|c| c.as_str())
        .map(ToString::to_string);
    let rendered = msg
        .get("rendered")
        .and_then(|r| r.as_str())
        .unwrap_or("")
        .to_string();

    let spans = msg.get("spans").and_then(|s| s.as_array())?;
    let primary = spans
        .iter()
        .find(|s| s.get("is_primary").and_then(|b| b.as_bool()).unwrap_or(false))
        .or_else(|| spans.first())?;

    let file = primary
        .get("file_name")
        .and_then(|f| f.as_str())
        .unwrap_or("")
        .replace('\\', "/");
    let line = primary.get("line_start").and_then(|n| n.as_u64()).unwrap_or(1) as usize;
    let column = primary.get("column_start").and_then(|n| n.as_u64()).unwrap_or(1) as usize;
    let end_line = primary.get("line_end").and_then(|n| n.as_u64()).unwrap_or(line as u64) as usize;
    let end_column = primary.get("column_end").and_then(|n| n.as_u64()).unwrap_or((column + 1) as u64) as usize;
    let label = primary
        .get("label")
        .and_then(|l| l.as_str())
        .map(ToString::to_string);
    let suggested_replacement = primary
        .get("suggested_replacement")
        .and_then(|l| l.as_str())
        .map(ToString::to_string);

    Some(DiagnosticItem {
        file,
        line,
        column,
        end_line,
        end_column,
        severity: level,
        code,
        message: text,
        rendered,
        label,
        suggested_replacement,
    })
}

async fn run_cargo_action(
    state: AppState,
    req: CargoActionRequest,
    tx: tokio::sync::mpsc::UnboundedSender<String>,
) {
    let root = state.get_workspace().await;
    let settings = state.settings.read().await.clone();
    let rustflags = req
        .rustflags
        .clone()
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| settings.custom_rustflags.clone());

    if req.action == "miri" {
        let mut check_miri = Command::new("cargo");
        check_miri.args(["+nightly", "miri", "--version"]);
        msvc_env::apply_env_std(&mut check_miri, None);
        let ok = check_miri.output().is_ok_and(|o| o.status.success());
        if !ok {
            let _ = tx.send(
                serde_json::json!({
                    "type": "started",
                    "action": "miri",
                    "command": "cargo +nightly miri test"
                })
                .to_string(),
            );
            let _ = tx.send(
                serde_json::json!({
                    "type": "output",
                    "stream": "stderr",
                    "line": "\x1b[33mMiri requires the Rust nightly toolchain with the miri component.\x1b[0m\nRun in the integrated terminal:\n  rustup toolchain install nightly\n  rustup +nightly component add miri\nThen re-run Miri Check from the toolbar."
                })
                .to_string(),
            );
            let _ = tx.send(
                serde_json::json!({
                    "type": "finished",
                    "action": "miri",
                    "code": 1,
                    "durationMs": 0
                })
                .to_string(),
            );
            return;
        }
    }

    let json_mode = matches!(req.action.as_str(), "check" | "clippy" | "build");
    let (program, args) = build_cargo_args(&req, json_mode);
    let display_cmd = format!("{program} {}", args.join(" "));

    let _ = tx.send(
        serde_json::json!({
            "type": "started",
            "action": req.action,
            "command": display_cmd,
        })
        .to_string(),
    );

    let start = Instant::now();
    let mut cmd = TokioCommand::new(&program);
    cmd.args(&args)
        .current_dir(&root)
        .env("CARGO_TERM_COLOR", "always")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    msvc_env::apply_env_tokio(&mut cmd, Some(&rustflags));

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            let _ = tx.send(
                serde_json::json!({
                    "type": "output",
                    "stream": "stderr",
                    "line": format!("Failed to spawn `{program}`: {e}")
                })
                .to_string(),
            );
            let _ = tx.send(
                serde_json::json!({
                    "type": "finished",
                    "action": req.action,
                    "code": -1,
                    "durationMs": 0
                })
                .to_string(),
            );
            return;
        }
    };

    if let Some(pid) = child.id() {
        *state.active_cargo_pid.lock().await = Some(pid);
    }

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let action_name = req.action.clone();

    let tx_out = tx.clone();
    let action_out = action_name.clone();
    let out_handle = tokio::spawn(async move {
        if let Some(out) = stdout {
            let mut lines = BufReader::new(out).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                if json_mode && line.trim_start().starts_with('{') {
                    if let Ok(val) = serde_json::from_str::<serde_json::Value>(&line) {
                        if let Some(diag) = parse_compiler_diagnostic(&val) {
                            if !diag.rendered.is_empty() {
                                let _ = tx_out.send(
                                    serde_json::json!({
                                        "type": "output",
                                        "stream": "stdout",
                                        "line": diag.rendered.trim_end(),
                                    })
                                    .to_string(),
                                );
                            }
                            let _ = tx_out.send(
                                serde_json::json!({
                                    "type": "diagnostic",
                                    "diagnostic": diag,
                                })
                                .to_string(),
                            );
                            continue;
                        }
                        if val.get("reason").and_then(|r| r.as_str()) == Some("build-finished") {
                            continue;
                        }
                        continue;
                    }
                }

                if action_out == "test" {
                    let trimmed = line.trim();
                    if let Some(rest) = trimmed.strip_prefix("test ") {
                        if let Some((name, status_part)) = rest.split_once(" ... ") {
                            let status = if status_part.starts_with("ok") {
                                "ok"
                            } else if status_part.starts_with("FAILED") {
                                "failed"
                            } else if status_part.starts_with("ignored") {
                                "ignored"
                            } else {
                                "unknown"
                            };
                            if status != "unknown" {
                                let _ = tx_out.send(
                                    serde_json::json!({
                                        "type": "testResult",
                                        "test": {
                                            "name": name.trim(),
                                            "status": status,
                                        }
                                    })
                                    .to_string(),
                                );
                            }
                        }
                    }
                }

                let _ = tx_out.send(
                    serde_json::json!({
                        "type": "output",
                        "stream": "stdout",
                        "line": line,
                    })
                    .to_string(),
                );
            }
        }
    });

    let tx_err = tx.clone();
    let err_handle = tokio::spawn(async move {
        if let Some(err) = stderr {
            let mut lines = BufReader::new(err).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let _ = tx_err.send(
                    serde_json::json!({
                        "type": "output",
                        "stream": "stderr",
                        "line": line,
                    })
                    .to_string(),
                );
            }
        }
    });

    let status = child.wait().await;
    let _ = out_handle.await;
    let _ = err_handle.await;
    *state.active_cargo_pid.lock().await = None;

    let code = status.map(|s| s.code().unwrap_or(0)).unwrap_or(-1);
    let duration_ms = start.elapsed().as_millis() as u64;

    let _ = tx.send(
        serde_json::json!({
            "type": "finished",
            "action": action_name,
            "code": code,
            "durationMs": duration_ms,
        })
        .to_string(),
    );
}

pub async fn stop_cargo(State(state): State<AppState>) -> Json<serde_json::Value> {
    let pid_opt = { *state.active_cargo_pid.lock().await };
    if let Some(pid) = pid_opt {
        #[cfg(windows)]
        {
            let mut cmd = Command::new("taskkill");
            cmd.args(["/PID", &pid.to_string(), "/T", "/F"]);
            msvc_env::hide_console_std(&mut cmd);
            let _ = cmd.output();
        }
        #[cfg(not(windows))]
        {
            let _ = Command::new("kill")
                .args(["-9", &pid.to_string()])
                .output();
        }
        *state.active_cargo_pid.lock().await = None;
        return Json(serde_json::json!({ "stopped": true, "pid": pid }));
    }
    Json(serde_json::json!({ "stopped": false }))
}

pub async fn fmt_code(
    State(state): State<AppState>,
    Json(body): Json<FmtRequest>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let root = state.get_workspace().await;

    if body.workspace_wide.unwrap_or(false) {
        let out = tokio::task::spawn_blocking(move || {
            let mut cmd = Command::new("cargo");
            cmd.args(["fmt"]).current_dir(&root);
            msvc_env::apply_env_std(&mut cmd, None);
            cmd.output()
        })
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

        if !out.status.success() {
            return Err((
                StatusCode::BAD_REQUEST,
                String::from_utf8_lossy(&out.stderr).to_string(),
            ));
        }
        return Ok(Json(serde_json::json!({ "ok": true })));
    }

    let content = body.content.unwrap_or_default();
    let edition = body
        .path
        .as_deref()
        .and_then(|_| {
            std::fs::read_to_string(root.join("Cargo.toml"))
                .ok()
                .and_then(|t| {
                    if t.contains("edition = \"2024\"") {
                        Some("2024")
                    } else if t.contains("edition = \"2021\"") {
                        Some("2021")
                    } else {
                        None
                    }
                })
        })
        .unwrap_or("2024")
        .to_string();

    let formatted = tokio::task::spawn_blocking(move || -> Result<String, String> {
        use std::io::Write;
        let mut cmd = Command::new("rustfmt");
        cmd.args(["--edition", &edition, "--emit", "stdout"])
            .current_dir(&root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        msvc_env::hide_console_std(&mut cmd);
        let mut child = cmd.spawn().map_err(|e| e.to_string())?;
        if let Some(mut stdin) = child.stdin.take() {
            stdin.write_all(content.as_bytes()).map_err(|e| e.to_string())?;
        }
        let out = child.wait_with_output().map_err(|e| e.to_string())?;
        if !out.status.success() {
            return Err(String::from_utf8_lossy(&out.stderr).to_string());
        }
        Ok(String::from_utf8_lossy(&out.stdout).to_string())
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
    .map_err(|e| (StatusCode::BAD_REQUEST, e))?;

    Ok(Json(serde_json::json!({
        "ok": true,
        "formatted": formatted,
    })))
}

pub async fn explain_error(
    Json(body): Json<ExplainRequest>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let code = body.code.trim().to_string();
    if code.is_empty() {
        return Err((StatusCode::BAD_REQUEST, "Missing error code".to_string()));
    }
    let out = tokio::task::spawn_blocking(move || {
        let mut cmd = Command::new("rustc");
        cmd.args(["--explain", &code]);
        msvc_env::hide_console_std(&mut cmd);
        cmd.output()
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    if !out.status.success() {
        return Err((
            StatusCode::BAD_REQUEST,
            String::from_utf8_lossy(&out.stderr).to_string(),
        ));
    }
    Ok(Json(serde_json::json!({
        "explanation": String::from_utf8_lossy(&out.stdout).to_string(),
    })))
}

pub async fn get_dependencies(
    State(state): State<AppState>,
) -> Result<Json<DependenciesOverview>, (StatusCode, String)> {
    let root = state.get_workspace().await;
    if !root.join("Cargo.toml").exists() {
        return Ok(Json(DependenciesOverview {
            direct: Vec::new(),
            graph: Vec::new(),
            tree_text: "Not a Cargo project".to_string(),
        }));
    }

    let overview = tokio::task::spawn_blocking(move || -> Result<DependenciesOverview, String> {
        let mut meta_cmd = Command::new("cargo");
        meta_cmd
            .args(["metadata", "--format-version", "1"])
            .current_dir(&root);
        msvc_env::apply_env_std(&mut meta_cmd, None);
        let meta_out = meta_cmd.output().map_err(|e| e.to_string())?;
        if !meta_out.status.success() {
            return Err(String::from_utf8_lossy(&meta_out.stderr).to_string());
        }
        let meta: serde_json::Value =
            serde_json::from_slice(&meta_out.stdout).map_err(|e| e.to_string())?;

        let workspace_members: Vec<String> = meta
            .get("workspace_members")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|x| x.as_str().map(ToString::to_string))
                    .collect()
            })
            .unwrap_or_default();

        let mut pkg_map = std::collections::HashMap::new();
        let mut direct = Vec::new();

        if let Some(pkgs) = meta.get("packages").and_then(|v| v.as_array()) {
            for p in pkgs {
                let id = p.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let name = p.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let version = p.get("version").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let manifest_raw = p.get("manifest_path").and_then(|v| v.as_str()).unwrap_or("");
                let is_member = workspace_members.contains(&id);
                pkg_map.insert(id.clone(), (name.clone(), version.clone(), is_member));

                if is_member {
                    let rel_manifest = to_rel_slash(&root, std::path::Path::new(manifest_raw));
                    if let Ok(toml_text) = std::fs::read_to_string(manifest_raw) {
                        if let Ok(doc) = toml_text.parse::<toml::Value>() {
                            for section in ["dependencies", "dev-dependencies", "build-dependencies"] {
                                if let Some(tbl) = doc.get(section).and_then(|v| v.as_table()) {
                                    for (dep_name, dep_val) in tbl {
                                        let spec = match dep_val {
                                            toml::Value::String(s) => s.clone(),
                                            toml::Value::Table(t) => {
                                                if let Some(v) = t.get("version").and_then(|x| x.as_str()) {
                                                    v.to_string()
                                                } else if let Some(p) = t.get("path").and_then(|x| x.as_str()) {
                                                    format!("path: {p}")
                                                } else if t.get("workspace").and_then(|x| x.as_bool()) == Some(true) {
                                                    "workspace = true".to_string()
                                                } else {
                                                    "custom".to_string()
                                                }
                                            }
                                            _ => "*".to_string(),
                                        };
                                        direct.push(DirectDependency {
                                            package: name.clone(),
                                            manifest_path: rel_manifest.clone(),
                                            name: dep_name.clone(),
                                            spec,
                                            section: section.to_string(),
                                        });
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        let mut graph = Vec::new();
        if let Some(nodes) = meta
            .get("resolve")
            .and_then(|r| r.get("nodes"))
            .and_then(|n| n.as_array())
        {
            for node in nodes {
                let id = node.get("id").and_then(|v| v.as_str()).unwrap_or("").to_string();
                let Some((name, version, is_member)) = pkg_map.get(&id).cloned() else {
                    continue;
                };
                let deps = node
                    .get("dependencies")
                    .and_then(|d| d.as_array())
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|x| x.as_str())
                            .filter_map(|dep_id| pkg_map.get(dep_id).map(|(n, _, _)| n.clone()))
                            .collect()
                    })
                    .unwrap_or_default();
                graph.push(DepGraphNode {
                    id,
                    name,
                    version,
                    is_workspace_member: is_member,
                    dependencies: deps,
                });
            }
        }

        let mut tree_cmd = Command::new("cargo");
        tree_cmd.args(["tree"]).current_dir(&root);
        msvc_env::apply_env_std(&mut tree_cmd, None);
        let tree_text = tree_cmd
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
            .unwrap_or_default();

        Ok(DependenciesOverview {
            direct,
            graph,
            tree_text,
        })
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
    .map_err(|e| (StatusCode::BAD_REQUEST, e))?;

    Ok(Json(overview))
}

pub async fn add_crate(
    State(state): State<AppState>,
    Json(body): Json<AddCrateRequest>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let root = state.get_workspace().await;
    let crate_spec = match body.version.as_deref().map(str::trim) {
        Some(v) if !v.is_empty() => format!("{}@{}", body.crate_name.trim(), v),
        _ => body.crate_name.trim().to_string(),
    };

    let out = tokio::task::spawn_blocking(move || {
        let mut cmd = Command::new("cargo");
        cmd.arg("add").arg(&crate_spec).current_dir(&root);
        if let Some(pkg) = body.package.as_deref().filter(|s| !s.trim().is_empty()) {
            cmd.args(["-p", pkg.trim()]);
        }
        if body.dev.unwrap_or(false) {
            cmd.arg("--dev");
        }
        if let Some(feats) = body.features.as_deref().filter(|s| !s.trim().is_empty()) {
            cmd.args(["--features", feats.trim()]);
        }
        msvc_env::apply_env_std(&mut cmd, None);
        cmd.output()
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let combined = format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    if !out.status.success() {
        return Err((StatusCode::BAD_REQUEST, combined));
    }
    Ok(Json(serde_json::json!({ "ok": true, "output": combined })))
}

pub async fn remove_crate(
    State(state): State<AppState>,
    Json(body): Json<RemoveCrateRequest>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let root = state.get_workspace().await;
    let name = body.crate_name.trim().to_string();

    let out = tokio::task::spawn_blocking(move || {
        let mut cmd = Command::new("cargo");
        cmd.arg("remove").arg(&name).current_dir(&root);
        if let Some(pkg) = body.package.as_deref().filter(|s| !s.trim().is_empty()) {
            cmd.args(["-p", pkg.trim()]);
        }
        if body.dev.unwrap_or(false) {
            cmd.arg("--dev");
        }
        msvc_env::apply_env_std(&mut cmd, None);
        cmd.output()
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let combined = format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    if !out.status.success() {
        return Err((StatusCode::BAD_REQUEST, combined));
    }
    Ok(Json(serde_json::json!({ "ok": true, "output": combined })))
}

pub async fn update_crates(
    State(state): State<AppState>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let root = state.get_workspace().await;
    let out = tokio::task::spawn_blocking(move || {
        let mut cmd = Command::new("cargo");
        cmd.arg("update").current_dir(&root);
        msvc_env::apply_env_std(&mut cmd, None);
        cmd.output()
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    let combined = format!(
        "{}{}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    if !out.status.success() {
        return Err((StatusCode::BAD_REQUEST, combined));
    }
    Ok(Json(serde_json::json!({ "ok": true, "output": combined })))
}

pub async fn build_docs(
    State(state): State<AppState>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let root = state.get_workspace().await;
    let out = tokio::task::spawn_blocking(move || {
        let mut cmd = Command::new("cargo");
        cmd.args(["doc", "--no-deps"]).current_dir(&root);
        msvc_env::apply_env_std(&mut cmd, None);
        let res = cmd.output()?;
        let doc_dir = root.join("target").join("doc");
        let mut entry = None;
        if let Ok(entries) = std::fs::read_dir(&doc_dir) {
            for e in entries.flatten() {
                let p = e.path();
                if p.is_dir() && p.join("index.html").exists() {
                    let name = e.file_name().to_string_lossy().to_string();
                    entry = Some(format!("/docs/{name}/index.html"));
                    break;
                }
            }
        }
        Ok::<_, std::io::Error>((res, entry))
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    if !out.0.status.success() {
        return Err((
            StatusCode::BAD_REQUEST,
            String::from_utf8_lossy(&out.0.stderr).to_string(),
        ));
    }
    Ok(Json(serde_json::json!({
        "ok": true,
        "entryUrl": out.1.unwrap_or_else(|| "/docs/".to_string()),
    })))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadExeQuery {
    pub package: Option<String>,
    pub bin: Option<String>,
    pub release: Option<bool>,
}

pub async fn download_exe(
    State(state): State<AppState>,
    Query(q): Query<DownloadExeQuery>,
) -> Result<Response, (StatusCode, String)> {
    let root = state.get_workspace().await;
    if !root.join("Cargo.toml").exists() {
        return Err((
            StatusCode::BAD_REQUEST,
            "Current workspace does not contain a Cargo.toml project.".to_string(),
        ));
    }

    let settings = state.settings.read().await.clone();
    let release = q.release.unwrap_or(true);
    let pkg = q.package.clone().filter(|s| !s.trim().is_empty());
    let bin = q.bin.clone().filter(|s| !s.trim().is_empty());

    let exe_path = tokio::task::spawn_blocking(move || -> Result<PathBuf, String> {
        let mut cmd = Command::new("cargo");
        cmd.args(["build", "--message-format=json"]).current_dir(&root);
        if release {
            cmd.arg("--release");
        }
        if let Some(ref p) = pkg {
            cmd.args(["-p", p.trim()]);
        }
        if let Some(ref b) = bin {
            cmd.args(["--bin", b.trim()]);
        }
        if settings.all_features {
            cmd.arg("--all-features");
        } else if !settings.cargo_features.trim().is_empty() {
            cmd.args(["--features", settings.cargo_features.trim()]);
        }
        msvc_env::apply_env_std(&mut cmd, Some(&settings.custom_rustflags));

        let out = cmd.output().map_err(|e| e.to_string())?;
        let stdout = String::from_utf8_lossy(&out.stdout);
        let mut matched_exe: Option<PathBuf> = None;

        for line in stdout.lines() {
            let Ok(val) = serde_json::from_str::<serde_json::Value>(line) else {
                continue;
            };
            if val.get("reason").and_then(|r| r.as_str()) != Some("compiler-artifact") {
                continue;
            }
            let is_bin = val
                .get("target")
                .and_then(|t| t.get("kind"))
                .and_then(|k| k.as_array())
                .is_some_and(|arr| arr.iter().any(|x| x.as_str() == Some("bin")));
            if !is_bin {
                continue;
            }
            if let Some(exec) = val.get("executable").and_then(|e| e.as_str()) {
                let target_name = val
                    .get("target")
                    .and_then(|t| t.get("name"))
                    .and_then(|n| n.as_str())
                    .unwrap_or("");
                if let Some(ref wanted_bin) = bin {
                    if target_name == wanted_bin.trim() {
                        matched_exe = Some(PathBuf::from(exec));
                    }
                } else {
                    matched_exe = Some(PathBuf::from(exec));
                }
            }
        }

        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(if stderr.is_empty() {
                "Cargo build failed — check Build Output for errors.".to_string()
            } else {
                stderr
            });
        }

        matched_exe.ok_or_else(|| {
            "No binary executable target found in this workspace (library crates do not produce a .exe)."
                .to_string()
        })
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
    .map_err(|e| (StatusCode::BAD_REQUEST, e))?;

    let bytes = tokio::fs::read(&exe_path)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let filename = exe_path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| "app.exe".to_string());

    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/octet-stream")
        .header(
            header::CONTENT_DISPOSITION,
            format!("attachment; filename=\"{filename}\""),
        )
        .body(Body::from(bytes))
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))
}

pub async fn serve_docs(
    State(state): State<AppState>,
    AxumPath(subpath): AxumPath<String>,
) -> Response {
    let root = state.get_workspace().await;
    let doc_root = root.join("target").join("doc");
    let clean = subpath.replace('\\', "/");
    if clean.contains("..") {
        return (StatusCode::BAD_REQUEST, "Invalid path").into_response();
    }
    let mut full: PathBuf = doc_root.join(clean.trim_start_matches('/'));
    if full.is_dir() {
        full = full.join("index.html");
    }
    let Ok(bytes) = tokio::fs::read(&full).await else {
        return (StatusCode::NOT_FOUND, "Doc file not found — run Build Docs first").into_response();
    };
    let mime = match full.extension().and_then(|e| e.to_str()) {
        Some("html") => "text/html; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("js") => "application/javascript; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("woff2") => "font/woff2",
        Some("json") => "application/json",
        _ => "application/octet-stream",
    };
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .body(Body::from(bytes))
        .unwrap_or_else(|_| (StatusCode::INTERNAL_SERVER_ERROR, "Response error").into_response())
}
