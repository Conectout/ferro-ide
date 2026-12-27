use crate::fs_ops::resolve_in_workspace;
use crate::msvc_env;
use crate::state::AppState;
use axum::{
    extract::{Query, State},
    http::StatusCode,
    Json,
};
use serde::{Deserialize, Serialize};
use std::process::Command;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitFileChange {
    pub path: String,
    pub status: String,
    pub staged: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStatusResponse {
    pub is_repo: bool,
    pub branch: String,
    pub changes: Vec<GitFileChange>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitPathBody {
    pub path: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitBody {
    pub message: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitDiffQuery {
    pub path: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitDiffResponse {
    pub path: String,
    pub original: String,
    pub modified: String,
}

pub async fn git_status(State(state): State<AppState>) -> Json<GitStatusResponse> {
    let root = state.get_workspace().await;
    let res = tokio::task::spawn_blocking(move || {
        if !root.join(".git").exists() {
            return GitStatusResponse {
                is_repo: false,
                branch: String::new(),
                changes: Vec::new(),
            };
        }
        let mut branch_cmd = Command::new("git");
        branch_cmd
            .args(["rev-parse", "--abbrev-ref", "HEAD"])
            .current_dir(&root);
        msvc_env::hide_console_std(&mut branch_cmd);
        let branch_out = branch_cmd.output();
        let branch = branch_out
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
            .unwrap_or_else(|| "HEAD".to_string());

        let mut status_cmd = Command::new("git");
        status_cmd
            .args(["status", "--porcelain=v1"])
            .current_dir(&root);
        msvc_env::hide_console_std(&mut status_cmd);
        let status_out = status_cmd.output();
        let mut changes = Vec::new();
        if let Ok(out) = status_out {
            let text = String::from_utf8_lossy(&out.stdout);
            for line in text.lines() {
                if line.len() < 4 {
                    continue;
                }
                let idx = line.chars().next().unwrap_or(' ');
                let wt = line.chars().nth(1).unwrap_or(' ');
                let path = line[3..].trim().trim_matches('"').replace('\\', "/");
                if idx != ' ' && idx != '?' {
                    changes.push(GitFileChange {
                        path: path.clone(),
                        status: idx.to_string(),
                        staged: true,
                    });
                }
                if wt != ' ' || idx == '?' {
                    let st = if idx == '?' { "U".to_string() } else { wt.to_string() };
                    changes.push(GitFileChange {
                        path,
                        status: st,
                        staged: false,
                    });
                }
            }
        }
        GitStatusResponse {
            is_repo: true,
            branch,
            changes,
        }
    })
    .await
    .unwrap_or(GitStatusResponse {
        is_repo: false,
        branch: String::new(),
        changes: Vec::new(),
    });
    Json(res)
}

pub async fn git_diff(
    State(state): State<AppState>,
    Query(q): Query<GitDiffQuery>,
) -> Result<Json<GitDiffResponse>, (StatusCode, String)> {
    let root = state.get_workspace().await;
    let full = resolve_in_workspace(&root, &q.path)?;
    let rel = q.path.replace('\\', "/");
    let rel_clone = rel.clone();

    let (original, modified) = tokio::task::spawn_blocking(move || {
        let mut head_cmd = Command::new("git");
        head_cmd
            .args(["show", &format!("HEAD:{rel_clone}")])
            .current_dir(&root);
        msvc_env::hide_console_std(&mut head_cmd);
        let head_out = head_cmd.output();
        let original = head_out
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
            .unwrap_or_default();
        let modified = std::fs::read_to_string(&full).unwrap_or_default();
        (original, modified)
    })
    .await
    .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;

    Ok(Json(GitDiffResponse {
        path: rel,
        original,
        modified,
    }))
}

pub async fn git_stage(
    State(state): State<AppState>,
    Json(body): Json<GitPathBody>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let root = state.get_workspace().await;
    let rel = body.path.replace('\\', "/");
    let mut cmd = Command::new("git");
    cmd.args(["add", "--", &rel]).current_dir(&root);
    msvc_env::hide_console_std(&mut cmd);
    let out = cmd
        .output()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    if !out.status.success() {
        return Err((
            StatusCode::BAD_REQUEST,
            String::from_utf8_lossy(&out.stderr).to_string(),
        ));
    }
    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn git_unstage(
    State(state): State<AppState>,
    Json(body): Json<GitPathBody>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let root = state.get_workspace().await;
    let rel = body.path.replace('\\', "/");
    let mut cmd = Command::new("git");
    cmd.args(["restore", "--staged", "--", &rel]).current_dir(&root);
    msvc_env::hide_console_std(&mut cmd);
    let out = cmd
        .output()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    if !out.status.success() {
        return Err((
            StatusCode::BAD_REQUEST,
            String::from_utf8_lossy(&out.stderr).to_string(),
        ));
    }
    Ok(Json(serde_json::json!({ "ok": true })))
}

pub async fn git_commit(
    State(state): State<AppState>,
    Json(body): Json<GitCommitBody>,
) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let root = state.get_workspace().await;
    let msg = body.message.trim().to_string();
    if msg.is_empty() {
        return Err((StatusCode::BAD_REQUEST, "Commit message cannot be empty".to_string()));
    }
    let mut cmd = Command::new("git");
    cmd.args(["commit", "-m", &msg]).current_dir(&root);
    msvc_env::hide_console_std(&mut cmd);
    let out = cmd
        .output()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    if !out.status.success() {
        return Err((
            StatusCode::BAD_REQUEST,
            String::from_utf8_lossy(&out.stderr).to_string(),
        ));
    }
    Ok(Json(serde_json::json!({
        "ok": true,
        "output": String::from_utf8_lossy(&out.stdout).to_string(),
    })))
}

pub async fn git_init(State(state): State<AppState>) -> Result<Json<serde_json::Value>, (StatusCode, String)> {
    let root = state.get_workspace().await;
    let mut cmd = Command::new("git");
    cmd.args(["init"]).current_dir(&root);
    msvc_env::hide_console_std(&mut cmd);
    let out = cmd
        .output()
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    if !out.status.success() {
        return Err((
            StatusCode::BAD_REQUEST,
            String::from_utf8_lossy(&out.stderr).to_string(),
        ));
    }
    Ok(Json(serde_json::json!({ "ok": true })))
}
