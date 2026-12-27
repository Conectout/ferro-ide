#![cfg_attr(all(not(debug_assertions), windows), windows_subsystem = "windows")]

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
use tao::{
    dpi::LogicalSize,
    event::{Event, WindowEvent},
    event_loop::{ControlFlow, EventLoop},
    window::{Icon, WindowBuilder},
};
use tower_http::cors::CorsLayer;
use wry::WebViewBuilder;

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

    if let Ok(exe) = std::env::current_exe() {
        let mut cur = exe.parent();
        for _ in 0..4 {
            if let Some(p) = cur {
                let candidate = p.join("sample-workspace");
                if candidate.exists() && candidate.is_dir() {
                    return candidate;
                }
                cur = p.parent();
            }
        }
    }

    if let Ok(cwd) = std::env::current_dir() {
        let sample = cwd.join("sample-workspace");
        if sample.exists() && sample.is_dir() {
            return sample;
        }
    }

    if let Some(home) = dirs::home_dir() {
        let scratch_sample = home
            .join(".gemini")
            .join("antigravity")
            .join("scratch")
            .join("ferro-ide")
            .join("sample-workspace");
        if scratch_sample.exists() && scratch_sample.is_dir() {
            return scratch_sample;
        }
        return home;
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
        "ico" => "image/x-icon",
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

fn load_window_icon() -> Option<Icon> {
    let bytes = include_bytes!("../assets/ferroide-logo.png");
    let img = image::load_from_memory(bytes).ok()?.into_rgba8();
    let (w, h) = img.dimensions();
    Icon::from_rgba(img.into_raw(), w, h).ok()
}

fn main() {
    let args: Vec<String> = std::env::args().collect();
    let mut port: u16 = 4321;
    let mut explicit_port = false;
    let mut headless = false;

    for i in 0..args.len() {
        if args[i] == "--port" {
            if let Some(p) = args.get(i + 1).and_then(|s| s.parse::<u16>().ok()) {
                port = p;
                explicit_port = true;
            }
        } else if args[i] == "--server" || args[i] == "--headless" {
            headless = true;
        }
    }

    let settings = load_settings();
    let initial_ws = resolve_initial_workspace(&args, &settings);

    let (addr_tx, addr_rx) = std::sync::mpsc::channel::<SocketAddr>();
    let ws_for_server = initial_ws.clone();
    let settings_for_server = settings.clone();

    let server_handle = std::thread::spawn(move || {
        let rt = tokio::runtime::Runtime::new().expect("Failed to start Tokio runtime");
        rt.block_on(async move {
            let state = AppState::new(ws_for_server.clone(), settings_for_server);
            state.record_recent_workspace(&ws_for_server).await;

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
                for candidate in port..port.saturating_add(30) {
                    let addr = SocketAddr::from(([127, 0, 0, 1], candidate));
                    if let Ok(l) = tokio::net::TcpListener::bind(addr).await {
                        bound = Some(l);
                        break;
                    }
                }
                bound.expect("Failed to bind FerroIDE port in range 4321..4350")
            };

            let bound_addr = listener.local_addr().expect("Failed to get local addr");
            println!("FerroIDE listening at http://{bound_addr}");
            println!("Active workspace: {}", ws_for_server.display());
            let _ = addr_tx.send(bound_addr);

            axum::serve(listener, app).await.expect("Server error");
        });
    });

    let bound_addr = addr_rx.recv().expect("Server failed to initialize");

    if headless {
        let _ = server_handle.join();
        return;
    }

    // Launch FerroIDE in its own dedicated native WebView2 desktop window (not Chrome!)
    let event_loop = EventLoop::new();
    let window = WindowBuilder::new()
        .with_title("FerroIDE — Professional Rust IDE")
        .with_inner_size(LogicalSize::new(1400.0, 880.0))
        .with_min_inner_size(LogicalSize::new(920.0, 620.0))
        .with_window_icon(load_window_icon())
        .build(&event_loop)
        .expect("Failed to create FerroIDE native window");

    let url = format!("http://{bound_addr}");
    let _webview = WebViewBuilder::new()
        .with_url(&url)
        .with_clipboard(true)
        .with_devtools(true)
        .with_download_started_handler(|_url, dest| {
            // Save downloads directly into user's Downloads folder if WebView2 points elsewhere
            if let Some(dl) = dirs::download_dir() {
                if let Some(fname) = dest.file_name().map(ToOwned::to_owned) {
                    *dest = dl.join(fname);
                }
            }
            true
        })
        .build(&window)
        .expect("Failed to initialize WebView2 inside FerroIDE window");

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        if let Event::WindowEvent {
            event: WindowEvent::CloseRequested,
            ..
        } = event
        {
            *control_flow = ControlFlow::Exit;
        }
    });
}
