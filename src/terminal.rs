use crate::msvc_env;
use crate::state::AppState;
use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Query, State,
    },
    response::IntoResponse,
};
use futures::{SinkExt, StreamExt};
use portable_pty::{native_pty_system, CommandBuilder, PtySize};
use serde::Deserialize;
use std::io::{Read, Write};

#[derive(Debug, Deserialize)]
pub struct TerminalQuery {
    pub cols: Option<u16>,
    pub rows: Option<u16>,
    pub shell: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ResizeMsg {
    #[serde(rename = "type")]
    kind: String,
    cols: u16,
    rows: u16,
}

pub async fn ws_terminal(
    ws: WebSocketUpgrade,
    State(state): State<AppState>,
    Query(q): Query<TerminalQuery>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_terminal(socket, state, q))
}

async fn handle_terminal(socket: WebSocket, state: AppState, q: TerminalQuery) {
    let root = state.get_workspace().await;
    let custom_flags = state.settings.read().await.custom_rustflags.clone();
    let cols = q.cols.unwrap_or(110).max(20);
    let rows = q.rows.unwrap_or(28).max(5);

    let pty_system = native_pty_system();
    let pair = match pty_system.openpty(PtySize {
        rows,
        cols,
        pixel_width: 0,
        pixel_height: 0,
    }) {
        Ok(p) => p,
        Err(e) => {
            let (mut tx, _) = socket.split();
            let _ = tx
                .send(Message::Text(format!("\r\n[PTY Error: {e}]\r\n")))
                .await;
            return;
        }
    };

    let shell_choice = q.shell.unwrap_or_else(|| "powershell".to_string());
    let mut cmd = if shell_choice == "cmd" {
        CommandBuilder::new("cmd.exe")
    } else {
        let mut c = CommandBuilder::new("powershell.exe");
        c.arg("-NoLogo");
        c
    };
    cmd.cwd(&root);
    cmd.env("TERM", "xterm-256color");
    cmd.env("CARGO_TERM_COLOR", "always");
    for (k, v) in msvc_env::get_msvc_env() {
        cmd.env(k, v);
    }
    if !custom_flags.trim().is_empty() {
        cmd.env("RUSTFLAGS", custom_flags.trim());
    }

    let mut child = match pair.slave.spawn_command(cmd) {
        Ok(c) => c,
        Err(e) => {
            let (mut tx, _) = socket.split();
            let _ = tx
                .send(Message::Text(format!("\r\n[Failed to spawn shell: {e}]\r\n")))
                .await;
            return;
        }
    };
    drop(pair.slave);

    let mut reader = match pair.master.try_clone_reader() {
        Ok(r) => r,
        Err(_) => return,
    };
    let mut writer = match pair.master.take_writer() {
        Ok(w) => w,
        Err(_) => return,
    };

    let (out_tx, mut out_rx) = tokio::sync::mpsc::unbounded_channel::<Vec<u8>>();

    std::thread::spawn(move || {
        let mut buf = [0u8; 4096];
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    if out_tx.send(buf[..n].to_vec()).is_err() {
                        break;
                    }
                }
            }
        }
    });

    let (mut ws_tx, mut ws_rx) = socket.split();

    let send_task = tokio::spawn(async move {
        while let Some(chunk) = out_rx.recv().await {
            let text = String::from_utf8_lossy(&chunk).to_string();
            if ws_tx.send(Message::Text(text)).await.is_err() {
                break;
            }
        }
    });

    while let Some(Ok(msg)) = ws_rx.next().await {
        match msg {
            Message::Text(txt) => {
                if txt.starts_with("{\"type\":\"resize\"") {
                    if let Ok(r) = serde_json::from_str::<ResizeMsg>(&txt) {
                        if r.kind == "resize" {
                            let _ = pair.master.resize(PtySize {
                                rows: r.rows.max(4),
                                cols: r.cols.max(10),
                                pixel_width: 0,
                                pixel_height: 0,
                            });
                            continue;
                        }
                    }
                }
                if writer.write_all(txt.as_bytes()).is_err() {
                    break;
                }
                let _ = writer.flush();
            }
            Message::Binary(bin) => {
                if writer.write_all(&bin).is_err() {
                    break;
                }
                let _ = writer.flush();
            }
            Message::Close(_) => break,
            _ => {}
        }
    }

    let _ = child.kill();
    send_task.abort();
}
