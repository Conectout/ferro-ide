mod cargo_ops;
mod fs_ops;
mod git_ops;
mod lsp;
mod msvc_env;
mod settings;
mod state;
mod terminal;

mod embedded {
    include!(concat!(env!("OUT_DIR"), "/embedded_dist.rs"));
}

use axum::{
    body::Body,
    extract::State,
    http::{header, StatusCode, Uri},
    response::{IntoResponse, Response},
    routing::{delete, get, post},
    Json, Router,
};
use settings::{load_settings, save_settings, IdeSettings};
use state::AppState;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use tower_http::cors::CorsLayer;

fn resolve_initial_workspace(args: &[String], settings: &IdeSettings) -> PathBuf {
    for i in 0..args.len() {
        if args[i] == "--workspace" {
            if let Some(p) = args.get(i + 1) {
                let pb = PathBuf::from(p);
                if pb.exists() && pb.is_dir() {
                    return pb;
                }
            }
        }
    }

    if let Some(last) = &settings.last_workspace {
        let pb = PathBuf::from(last);
        if pb.exists() && pb.is_dir() {
            return pb;
        }
    }

    if let Ok(cwd) = std::env::current_dir() {
        let sample = cwd.join("sample-workspace");
        if sample.exists() && sample.is_dir() {
            return sample;
        }
        if let Ok(exe) = std::env::current_exe() {
            if let Some(parent) = exe.parent().and_then(|p| p.parent()).and_then(|p| p.parent()) {
                let exe_sample = parent.join("sample-workspace");
                if exe_sample.exists() && exe_sample.is_dir() {
                    return exe_sample;
                }
            }
        }
    }

    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}

fn resolve_frontend_dir() -> Option<PathBuf> {
    if let Ok(cwd) = std::env::current_dir() {
        let d = cwd.join("frontend").join("dist");
        if d.join("index.html").exists() {
            return Some(d);
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        let mut cur = exe.parent();
        while let Some(p) = cur {
            let d = p.join("frontend").join("dist");
            if d.join("index.html").exists() {
                return Some(d);
            }
            cur = p.parent();
        }
    }
    None
}

fn mime_for_path(path: &str) -> &'static str {
    let ext = Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("");
    match ext {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "svg" => "image/svg+xml",
        "ttf" => "font/ttf",
        "woff2" => "font/woff2",
        "wasm" => "application/wasm",
        _ => "application/octet-stream",
    }
}

async fn serve_spa(uri: Uri) -> Response {
    let raw = uri.path().trim_start_matches('/');
    let rel = if raw.is_empty() { "index.html" } else { raw };

    if !rel.contains("..") {
        if let Some(disk_root) = resolve_frontend_dir() {
            let full = disk_root.join(rel);
            if full.is_file() {
                if let Ok(bytes) = tokio::fs::read(&full).await {
                    return Response::builder()
                        .status(StatusCode::OK)
                        .header(header::CONTENT_TYPE, mime_for_path(rel))
                        .body(Body::from(bytes))
                        .unwrap();
                }
            }
        }
        if let Some(bytes) = embedded::get_embedded_asset(rel) {
            return Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, mime_for_path(rel))
                .body(Body::from(bytes))
                .unwrap();
        }
    }

    if let Some(disk_root) = resolve_frontend_dir() {
        if let Ok(bytes) = tokio::fs::read(disk_root.join("index.html")).await {
            return Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
                .body(Body::from(bytes))
                .unwrap();
        }
    }
    if let Some(bytes) = embedded::get_embedded_asset("index.html") {
        return Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, "text/html; charset=utf-8")
            .body(Body::from(bytes))
            .unwrap();
    }

    (StatusCode::NOT_FOUND, "Frontend assets not found").into_response()
}

async fn get_toolchain() -> Json<msvc_env::ToolchainInfo> {
    let info = tokio::task::spawn_blocking(msvc_env::inspect_toolchain)
        .await
        .unwrap_or_else(|_| msvc_env::ToolchainInfo {
            rustc_version: "Unknown".to_string(),
            cargo_version: "Unknown".to_string(),
            rust_analyzer_version: "Unknown".to_string(),
            has_clippy: false,
            has_rustfmt: false,
            has_miri: false,
            has_msvc_linker: false,
            linker_source: "Unknown".to_string(),
            installed_targets: Vec::new(),
            toolchains: Vec::new(),
        });
    Json(info)
}

async fn get_settings(State(state): State<AppState>) -> Json<IdeSettings> {
    Json(state.settings.read().await.clone())
}

async fn update_settings(
    State(state): State<AppState>,
    Json(new_settings): Json<IdeSettings>,
) -> Result<Json<IdeSettings>, (StatusCode, String)> {
    save_settings(&new_settings)
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?;
    *state.settings.write().await = new_settings.clone();
    Ok(Json(new_settings))
}

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mut port: u16 = 4321;
    let mut explicit_port = false;
    let mut auto_open = args.len() == 1;

    for i in 0..args.len() {
        if args[i] == "--port" {
            if let Some(p) = args.get(i + 1).and_then(|s| s.parse::<u16>().ok()) {
                port = p;
                explicit_port = true;
            }
        } else if args[i] == "--open" {
            auto_open = true;
        } else if args[i] == "--no-open" {
            auto_open = false;
        }
    }

    let settings = load_settings();
    let initial_ws = resolve_initial_workspace(&args, &settings);
    let state = AppState::new(initial_ws.clone(), settings);
    state.record_recent_workspace(&initial_ws).await;

    // Warm MSVC env detection in background so HTTP server binds immediately
    tokio::task::spawn_blocking(|| {
        let _ = msvc_env::get_msvc_env();
    });

    let api_router = Router::new()
        .route("/api/toolchain", get(get_toolchain))
        .route("/api/settings", get(get_settings).put(update_settings))
        .route("/api/workspace", get(fs_ops::get_workspace))
        .route("/api/workspace/open", post(fs_ops::open_workspace))
        .route("/api/workspace/create", post(fs_ops::create_workspace))
        .route("/api/fs/browse-dirs", get(fs_ops::browse_dirs))
        .route("/api/fs/tree", get(fs_ops::get_tree))
        .route("/api/fs/file", get(fs_ops::read_file).put(fs_ops::write_file))
        .route("/api/fs/create", post(fs_ops::create_entry))
        .route("/api/fs/rename", post(fs_ops::rename_entry))
        .route("/api/fs/delete", delete(fs_ops::delete_entry))
        .route("/api/fs/search", get(fs_ops::search_files))
        .route("/api/cargo/stop", post(cargo_ops::stop_cargo))
        .route("/api/cargo/fmt", post(cargo_ops::fmt_code))
        .route("/api/cargo/explain", post(cargo_ops::explain_error))
        .route("/api/cargo/dependencies", get(cargo_ops::get_dependencies))
        .route("/api/cargo/add", post(cargo_ops::add_crate))
        .route("/api/cargo/remove", post(cargo_ops::remove_crate))
        .route("/api/cargo/update", post(cargo_ops::update_crates))
        .route("/api/cargo/doc", post(cargo_ops::build_docs))
        .route("/api/cargo/download-exe", get(cargo_ops::download_exe))
        .route("/api/git/status", get(git_ops::git_status))
        .route("/api/git/diff", get(git_ops::git_diff))
        .route("/api/git/stage", post(git_ops::git_stage))
        .route("/api/git/unstage", post(git_ops::git_unstage))
        .route("/api/git/commit", post(git_ops::git_commit))
        .route("/api/git/init", post(git_ops::git_init))
        .route("/docs/*path", get(cargo_ops::serve_docs))
        .route("/ws/lsp", get(lsp::ws_lsp))
        .route("/ws/cargo", get(cargo_ops::ws_cargo))
        .route("/ws/terminal", get(terminal::ws_terminal))
        .layer(CorsLayer::permissive())
        .with_state(state);

    let app = api_router.fallback(serve_spa);

    let listener = if explicit_port {
        let addr = SocketAddr::from(([127, 0, 0, 1], port));
        tokio::net::TcpListener::bind(addr)
            .await
            .expect("Failed to bind FerroIDE port")
    } else {
        let mut bound = None;
        for candidate in port..port.saturating_add(20) {
            let addr = SocketAddr::from(([127, 0, 0, 1], candidate));
            if let Ok(l) = tokio::net::TcpListener::bind(addr).await {
                bound = Some(l);
                break;
            }
        }
        bound.expect("Failed to bind any FerroIDE port in range 4321..4340")
    };

    let bound_addr = listener.local_addr().expect("Failed to get local addr");
    println!("FerroIDE listening at http://{bound_addr}");
    println!("Active workspace: {}", initial_ws.display());
    println!(
        "Frontend source: {}",
        resolve_frontend_dir()
            .map(|p| p.display().to_string())
            .unwrap_or_else(|| "Embedded standalone bundle".to_string())
    );

    if auto_open {
        let url = format!("http://{bound_addr}");
        let _ = open::that(url);
    }

    axum::serve(listener, app).await.expect("Server error");
}
