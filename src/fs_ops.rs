use crate::msvc_env;
use crate::state::AppState;
use axum::{
    extract::{Query, State},
    http::StatusCode,
    Json,
};
use ignore::WalkBuilder;
use serde::{Deserialize, Serialize};
use std::path::{Component, Path, PathBuf};
use std::process::Command;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileNode {
    pub name: String,
    pub path: String,
    pub kind: String,
    pub size: u64,
    pub extension: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub children: Option<Vec<FileNode>>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CargoTargetInfo {
    pub name: String,
    pub kind: Vec<String>,
    pub src_path: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CargoDepInfo {
    pub name: String,
    pub req: String,
    pub kind: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CargoPackageInfo {
    pub name: String,
    pub version: String,
    pub edition: String,
    pub manifest_path: String,
    pub targets: Vec<CargoTargetInfo>,
    pub dependencies: Vec<CargoDepInfo>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceInfo {
    pub path: String,
    pub name: String,
    pub is_cargo_workspace: bool,
    pub is_git_repo: bool,
    pub packages: Vec<CargoPackageInfo>,
    pub recent_workspaces: Vec<String>,
    pub metadata_error: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PathQuery {
    pub path: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TreeQuery {
    pub show_target: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenWorkspaceBody {
    pub path: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateWorkspaceBody {
    pub parent_dir: String,
    pub name: String,
    pub kind: String,
    pub edition: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseQuery {
    pub path: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirEntryItem {
    pub name: String,
    pub path: String,
    pub is_cargo: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowseResponse {
    pub current: String,
    pub parent: Option<String>,
    pub dirs: Vec<DirEntryItem>,
    pub shortcuts: Vec<DirEntryItem>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteFileBody {
    pub path: String,
    pub content: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateEntryBody {
    pub path: String,
    pub kind: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenameEntryBody {
    pub old_path: String,
    pub new_path: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchQuery {
    pub q: String,
    pub case_sensitive: Option<bool>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchMatch {
    pub path: String,
    pub line: usize,
    pub column: usize,
    pub preview: String,
}

pub fn normalize_rel_path(rel: &str) -> Result<PathBuf, (StatusCode, String)> {
    let trimmed = rel.trim().replace('\\', "/");
    let p = Path::new(&trimmed);
    let mut clean = PathBuf::new();
    for comp in p.components() {
        match comp {
            Component::Normal(c) => clean.push(c),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err((
                    StatusCode::BAD_REQUEST,
                    format!("Invalid workspace-relative path: {rel}"),
                ));
            }
        }
    }
    Ok(clean)
}

pub fn resolve_in_workspace(root: &Path, rel: &str) -> Result<PathBuf, (StatusCode, String)> {
    let clean = normalize_rel_path(rel)?;
    Ok(root.join(clean))
}

pub fn to_rel_slash(root: &Path, full: &Path) -> String {
    full.strip_prefix(root)
        .unwrap_or(full)
        .to_string_lossy()
        .replace('\\', "/")
}

pub fn load_cargo_metadata(root: &Path) -> (Vec<CargoPackageInfo>, Option<String>) {
    let manifest = root.join("Cargo.toml");
    if !manifest.exists() {
        return (Vec::new(), None);
    }

    let mut cmd = Command::new("cargo");
    cmd.args(["metadata", "--no-deps", "--format-version", "1"])
        .current_dir(root);
    msvc_env::apply_env_std(&mut cmd, None);

    match cmd.output() {
        Ok(out) if out.status.success() => {
            let parsed: Result<serde_json::Value, _> = serde_json::from_slice(&out.stdout);
            match parsed {
                Ok(val) => {
                    let mut packages = Vec::new();
                    if let Some(arr) = val.get("packages").and_then(|p| p.as_array()) {
                        for pkg in arr {
                            let name = pkg
                                .get("name")
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .to_string();
                            let version = pkg
                                .get("version")
                                .and_then(|v| v.as_str())
                                .unwrap_or("0.1.0")
                                .to_string();
                            let edition = pkg
                                .get("edition")
                                .and_then(|v| v.as_str())
                                .unwrap_or("2021")
                                .to_string();
                            let manifest_path = pkg
                                .get("manifest_path")
                                .and_then(|v| v.as_str())
                                .map(|s| to_rel_slash(root, Path::new(s)))
                                .unwrap_or_default();

                            let mut targets = Vec::new();
                            if let Some(t_arr) = pkg.get("targets").and_then(|t| t.as_array()) {
                                for t in t_arr {
                                    let t_name = t
                                        .get("name")
                                        .and_then(|v| v.as_str())
                                        .unwrap_or("")
                                        .to_string();
                                    let kind = t
                                        .get("kind")
                                        .and_then(|v| v.as_array())
                                        .map(|ks| {
                                            ks.iter()
                                                .filter_map(|k| k.as_str().map(ToString::to_string))
                                                .collect()
                                        })
                                        .unwrap_or_default();
                                    let src_path = t
                                        .get("src_path")
                                        .and_then(|v| v.as_str())
                                        .map(|s| to_rel_slash(root, Path::new(s)))
                                        .unwrap_or_default();
                                    targets.push(CargoTargetInfo {
                                        name: t_name,
                                        kind,
                                        src_path,
                                    });
                                }
                            }

                            let mut dependencies = Vec::new();
                            if let Some(d_arr) = pkg.get("dependencies").and_then(|d| d.as_array()) {
                                for d in d_arr {
                                    dependencies.push(CargoDepInfo {
                                        name: d
                                            .get("name")
                                            .and_then(|v| v.as_str())
                                            .unwrap_or("")
                                            .to_string(),
                                        req: d
                                            .get("req")
                                            .and_then(|v| v.as_str())
                                            .unwrap_or("*")
                                            .to_string(),
                                        kind: d
                                            .get("kind")
                                            .and_then(|v| v.as_str())
                                            .map(ToString::to_string),
                                    });
                                }
                            }

                            packages.push(CargoPackageInfo {
                                name,
                                version,
                                edition,
                                manifest_path,
                                targets,
                                dependencies,
                            });
                        }
                    }
                    (packages, None)
                }
                Err(e) => (Vec::new(), Some(format!("Failed to parse cargo metadata: {e}"))),
            }
        }
        Ok(out) => (
            Vec::new(),
            Some(String::from_utf8_lossy(&out.stderr).trim().to_string()),
        ),
        Err(e) => (Vec::new(), Some(format!("Failed to run cargo metadata: {e}"))),
    }
}

pub async fn build_workspace_info(state: &AppState) -> WorkspaceInfo {
    let root = state.get_workspace().await;
    let root_clone = root.clone();
    let (packages, metadata_error) =
        tokio::task::spawn_blocking(move || load_cargo_metadata(&root_clone))
            .await
            .unwrap_or((Vec::new(), Some("Metadata task panicked".to_string())));

    let settings = state.settings.read().await;
    let name = root
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| root.to_string_lossy().to_string());

    WorkspaceInfo {
        path: root.to_string_lossy().to_string(),
        name,
        is_cargo_workspace: root.join("Cargo.toml").exists(),
        is_git_repo: root.join(".git").exists(),
        packages,
        recent_workspaces: settings.recent_workspaces.clone(),
        metadata_error,
    }
}

pub async fn get_workspace(State(state): State<AppState>) -> Json<WorkspaceInfo> {
    Json(build_workspace_info(&state).await)
}

pub async fn open_workspace(
    State(state): State<AppState>,
    Json(body): Json<OpenWorkspaceBody>,
) -> Result<Json<WorkspaceInfo>, (StatusCode, String)> {
    let candidate = PathBuf::from(body.path.trim());
    if !candidate.exists() || !candidate.is_dir() {
        return Err((
            StatusCode::BAD_REQUEST,
            format!("Directory does not exist: {}", candidate.display()),
        ));
    }
    let canonical = dunce_strip_prefix(&candidate);
    {
        let mut ws = state.workspace_root.write().await;
        *ws = canonical.clone();
    }
    state.record_recent_workspace(&canonical).await;
    Ok(Json(build_workspace_info(&state).await))
}

fn dunce_strip_prefix(p: &Path) -> PathBuf {
    match std::fs::canonicalize(p) {
        Ok(c) => {
            let s = c.to_string_lossy().to_string();
            if let Some(stripped) = s.strip_prefix(r"\\?\") {
                PathBuf::from(stripped)
            } else {
                c
            }
        }
        Err(_) => p.to_path_buf(),
    }
}

pub async fn create_workspace(
    State(state): State<AppState>,
    Json(body): Json<CreateWorkspaceBody>,
) -> Result<Json<WorkspaceInfo>, (StatusCode, String)> {
    let parent = PathBuf::from(body.parent_dir.trim());
    if !parent.exists() || !parent.is_dir() {
        return Err((
            StatusCode::BAD_REQUEST,
            format!("Parent directory does not exist: {}", parent.display()),
        ));
    }
    let name = body.name.trim().to_string();
    if name.is_empty()
        || !name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err((
            StatusCode::BAD_REQUEST,
            "Crate name must contain only letters, numbers, '-' or '_'.".to_string(),
        ));
    }

    let project_dir = parent.join(&name);
    if project_dir.exists() {
        return Err((
            StatusCode::CONFLICT,
            format!("Target directory already exists: {}", project_dir.display()),
        ));
    }

    let edition = body.edition.unwrap_or_else(|| "2024".to_string());
    let kind = body.kind.clone();
    let project_dir_clone = project_dir.clone();

    let res = tokio::task::spawn_blocking(move || -> Result<(), String> {
        if kind == "workspace" {
            std::fs::create_dir_all(project_dir_clone.join("crates")).map_err(|e| e.to_string())?;
            let root_toml = format!(
                "[workspace]\nresolver = \"2\"\nmembers = [\n    \"crates/{name}_core\",\n    \"crates/{name}_app\",\n]\n\n[workspace.package]\nversion = \"0.1.0\"\nedition = \"{edition}\"\n"
            );
            std::fs::write(project_dir_clone.join("Cargo.toml"), root_toml)
                .map_err(|e| e.to_string())?;

            let mut cmd1 = Command::new("cargo");
            cmd1.args(["new", "--lib", "--edition", &edition, &format!("crates/{name}_core")])
                .current_dir(&project_dir_clone);
            msvc_env::apply_env_std(&mut cmd1, None);
            let out1 = cmd1.output().map_err(|e| e.to_string())?;
            if !out1.status.success() {
                return Err(String::from_utf8_lossy(&out1.stderr).to_string());
            }

            let mut cmd2 = Command::new("cargo");
            cmd2.args(["new", "--bin", "--edition", &edition, &format!("crates/{name}_app")])
                .current_dir(&project_dir_clone);
            msvc_env::apply_env_std(&mut cmd2, None);
            let out2 = cmd2.output().map_err(|e| e.to_string())?;
            if !out2.status.success() {
                return Err(String::from_utf8_lossy(&out2.stderr).to_string());
            }

            let app_toml_path = project_dir_clone
                .join("crates")
                .join(format!("{name}_app"))
                .join("Cargo.toml");
            let mut app_toml =
                std::fs::read_to_string(&app_toml_path).map_err(|e| e.to_string())?;
            app_toml.push_str(&format!("{name}_core = {{ path = \"../{name}_core\" }}\n"));
            std::fs::write(app_toml_path, app_toml).map_err(|e| e.to_string())?;
        } else {
            let flag = if kind == "lib" { "--lib" } else { "--bin" };
            let mut cmd = Command::new("cargo");
            cmd.args(["new", flag, "--edition", &edition, &name])
                .current_dir(&parent);
            msvc_env::apply_env_std(&mut cmd, None);
            let out = cmd.output().map_err(|e| e.to_string())?;
            if !out.status.success() {
                return Err(String::from_utf8_lossy(&out.stderr).to_string());
            }
        }
        Ok(())
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    res.map_err(|e| (StatusCode::BAD_REQUEST, e))?;

    let canonical = dunce_strip_prefix(&project_dir);
    {
        let mut ws = state.workspace_root.write().await;
        *ws = canonical.clone();
    }
    state.record_recent_workspace(&canonical).await;
    Ok(Json(build_workspace_info(&state).await))
}

pub async fn browse_dirs(
    State(state): State<AppState>,
    Query(q): Query<BrowseQuery>,
) -> Json<BrowseResponse> {
    let active = state.get_workspace().await;
    let current_path = match q.path.as_deref() {
        Some(p) if !p.trim().is_empty() => PathBuf::from(p.trim()),
        _ => active.parent().unwrap_or(&active).to_path_buf(),
    };

    let current = if current_path.exists() && current_path.is_dir() {
        dunce_strip_prefix(&current_path)
    } else {
        active.clone()
    };

    let parent = current.parent().map(|p| p.to_string_lossy().to_string());
    let mut dirs = Vec::new();

    if let Ok(entries) = std::fs::read_dir(&current) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                let name = entry.file_name().to_string_lossy().to_string();
                if name.starts_with('$') || name.eq_ignore_ascii_case("System Volume Information") {
                    continue;
                }
                dirs.push(DirEntryItem {
                    name,
                    path: path.to_string_lossy().to_string(),
                    is_cargo: path.join("Cargo.toml").exists(),
                });
            }
        }
    }
    dirs.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));

    let mut shortcuts = Vec::new();
    if let Some(docs) = dirs::document_dir() {
        shortcuts.push(DirEntryItem {
            name: "Documents".to_string(),
            path: docs.to_string_lossy().to_string(),
            is_cargo: false,
        });
    }
    if let Some(desk) = dirs::desktop_dir() {
        shortcuts.push(DirEntryItem {
            name: "Desktop".to_string(),
            path: desk.to_string_lossy().to_string(),
            is_cargo: false,
        });
    }
    if let Some(home) = dirs::home_dir() {
        shortcuts.push(DirEntryItem {
            name: "Home Directory".to_string(),
            path: home.to_string_lossy().to_string(),
            is_cargo: false,
        });
    }
    for letter in b'C'..=b'Z' {
        let drive = format!("{}:\\", letter as char);
        let dp = Path::new(&drive);
        if dp.exists() {
            shortcuts.push(DirEntryItem {
                name: format!("Drive ({}:)", letter as char),
                path: drive,
                is_cargo: false,
            });
        }
    }

    Json(BrowseResponse {
        current: current.to_string_lossy().to_string(),
        parent,
        dirs,
        shortcuts,
    })
}

fn read_dir_tree(root: &Path, dir: &Path, show_target: bool, depth: usize) -> Vec<FileNode> {
    if depth > 12 {
        return Vec::new();
    }
    let mut nodes = Vec::new();
    let Ok(entries) = std::fs::read_dir(dir) else {
        return nodes;
    };

    for entry in entries.flatten() {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if name == ".git" || name == "node_modules" {
            continue;
        }
        if !show_target && name == "target" {
            continue;
        }
        let rel = to_rel_slash(root, &path);
        let is_dir = path.is_dir();
        if is_dir {
            let children = read_dir_tree(root, &path, show_target, depth + 1);
            nodes.push(FileNode {
                name,
                path: rel,
                kind: "dir".to_string(),
                size: 0,
                extension: String::new(),
                children: Some(children),
            });
        } else {
            let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
            let extension = path
                .extension()
                .map(|e| e.to_string_lossy().to_string())
                .unwrap_or_default();
            nodes.push(FileNode {
                name,
                path: rel,
                kind: "file".to_string(),
                size,
                extension,
                children: None,
            });
        }
    }

    nodes.sort_by(|a, b| match (a.kind.as_str(), b.kind.as_str()) {
        ("dir", "file") => std::cmp::Ordering::Less,
        ("file", "dir") => std::cmp::Ordering::Greater,
        _ => a.name.to_lowercase().cmp(&b.name.to_lowercase()),
    });
    nodes
}

pub async fn get_tree(
    State(state): State<AppState>,
    Query(q): Query<TreeQuery>,
) -> Json<Vec<FileNode>> {
    let root = state.get_workspace().await;
    let show_target = match q.show_target {
        Some(v) => v,
        None => state.settings.read().await.show_target_dir,
    };
    let nodes = tokio::task::spawn_blocking(move || read_dir_tree(&root, &root, show_target, 0))
        .await
        .unwrap_or_default();
    Json(nodes)
}

pub async fn read_file(
    State(state): State<AppState>,
    Query(q): Query<PathQuery>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let root = state.get_workspace().await;
    let full = resolve_in_workspace(&root, &q.path)?;
    if !full.exists() || !full.is_file() {
        return Err((StatusCode::NOT_FOUND, format!("File not found: {}", q.path)));
    }
    let bytes = tokio::fs::read(&full)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    let content = String::from_utf8_lossy(&bytes).to_string();
    Ok(Json(serde_json::json!({
        "path": to_rel_slash(&root, &full),
        "content": content,
        "size": bytes.len(),
    })))
}

pub async fn write_file(
    State(state): State<AppState>,
    Json(body): Json<WriteFileBody>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let root = state.get_workspace().await;
    let full = resolve_in_workspace(&root, &body.path)?;
    if let Some(parent) = full.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    }
    tokio::fs::write(&full, body.content.as_bytes())
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(serde_json::json!({
        "ok": true,
        "path": to_rel_slash(&root, &full),
    })))
}

pub async fn create_entry(
    State(state): State<AppState>,
    Json(body): Json<CreateEntryBody>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let root = state.get_workspace().await;
    let full = resolve_in_workspace(&root, &body.path)?;
    if full.exists() {
        return Err((StatusCode::CONFLICT, format!("Already exists: {}", body.path)));
    }
    if body.kind == "dir" {
        tokio::fs::create_dir_all(&full)
            .await
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    } else {
        if let Some(parent) = full.parent() {
            tokio::fs::create_dir_all(parent)
                .await
                .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
        }
        tokio::fs::write(&full, b"")
            .await
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    }
    Ok(Json(serde_json::json!({
        "ok": true,
        "path": to_rel_slash(&root, &full),
    })))
}

pub async fn rename_entry(
    State(state): State<AppState>,
    Json(body): Json<RenameEntryBody>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let root = state.get_workspace().await;
    let old_full = resolve_in_workspace(&root, &body.old_path)?;
    let new_full = resolve_in_workspace(&root, &body.new_path)?;
    if !old_full.exists() {
        return Err((StatusCode::NOT_FOUND, format!("Not found: {}", body.old_path)));
    }
    if new_full.exists() {
        return Err((StatusCode::CONFLICT, format!("Target already exists: {}", body.new_path)));
    }
    if let Some(parent) = new_full.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    }
    tokio::fs::rename(&old_full, &new_full)
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    Ok(Json(serde_json::json!({
        "ok": true,
        "path": to_rel_slash(&root, &new_full),
    })))
}

pub async fn delete_entry(
    State(state): State<AppState>,
    Query(q): Query<PathQuery>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let root = state.get_workspace().await;
    let full = resolve_in_workspace(&root, &q.path)?;
    if !full.exists() {
        return Err((StatusCode::NOT_FOUND, format!("Not found: {}", q.path)));
    }
    if full.is_dir() {
        tokio::fs::remove_dir_all(&full)
            .await
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    } else {
        tokio::fs::remove_file(&full)
            .await
            .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    }
    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn search_files(
    State(state): State<AppState>,
    Query(q): Query<SearchQuery>,
) -> Json<Vec<SearchMatch>> {
    let root = state.get_workspace().await;
    let query = q.q;
    let case_sensitive = q.case_sensitive.unwrap_or(false);
    if query.trim().is_empty() {
        return Json(Vec::new());
    }

    let matches = tokio::task::spawn_blocking(move || {
        let mut results = Vec::new();
        let needle = if case_sensitive {
            query.clone()
        } else {
            query.to_lowercase()
        };

        let walker = WalkBuilder::new(&root)
            .hidden(false)
            .filter_entry(|entry| {
                let name = entry.file_name().to_string_lossy();
                name != ".git" && name != "target" && name != "node_modules"
            })
            .build();

        for entry in walker.flatten() {
            if !entry.file_type().is_some_and(|ft| ft.is_file()) {
                continue;
            }
            if entry.metadata().map(|m| m.len()).unwrap_or(0) > 1_000_000 {
                continue;
            }
            let Ok(content) = std::fs::read_to_string(entry.path()) else {
                continue;
            };
            let rel = to_rel_slash(&root, entry.path());
            for (idx, line) in content.lines().enumerate() {
                let hay = if case_sensitive {
                    line.to_string()
                } else {
                    line.to_lowercase()
                };
                if let Some(pos) = hay.find(&needle) {
                    results.push(SearchMatch {
                        path: rel.clone(),
                        line: idx + 1,
                        column: pos + 1,
                        preview: line.trim().chars().take(180).collect(),
                    });
                    if results.len() >= 300 {
                        return results;
                    }
                }
            }
        }
        results
    })
    .await
    .unwrap_or_default();

    Json(matches)
}
