use crate::msvc_env;
use crate::state::AppState;
use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        State,
    },
    response::IntoResponse,
};
use futures::{SinkExt, StreamExt};
use std::process::Stdio;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;

pub async fn ws_lsp(ws: WebSocketUpgrade, State(state): State<AppState>) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_lsp(socket, state))
}

async fn handle_lsp(socket: WebSocket, state: AppState) {
    let root = state.get_workspace().await;
    let settings = state.settings.read().await.clone();
    let ra_bin = if settings.rust_analyzer_path.trim().is_empty() {
        "rust-analyzer".to_string()
    } else {
        settings.rust_analyzer_path
    };

    let mut cmd = Command::new(&ra_bin);
    cmd.current_dir(&root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    msvc_env::apply_env_tokio(&mut cmd, Some(&settings.custom_rustflags));

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            let (mut tx, _) = socket.split();
            let err_msg = serde_json::json!({
                "jsonrpc": "2.0",
                "method": "ferro/lspStatus",
                "params": {
                    "state": "error",
                    "message": format!("Failed to start {ra_bin}: {e}")
                }
            });
            let _ = tx.send(Message::Text(err_msg.to_string())).await;
            return;
        }
    };

    let Some(mut stdin) = child.stdin.take() else {
        return;
    };
    let Some(stdout) = child.stdout.take() else {
        return;
    };
    let stderr = child.stderr.take();

    let (mut ws_tx, mut ws_rx) = socket.split();
    let (out_tx, mut out_rx) = tokio::sync::mpsc::unbounded_channel::<String>();

    let out_tx_err = out_tx.clone();
    if let Some(stderr) = stderr {
        tokio::spawn(async move {
            let mut reader = BufReader::new(stderr).lines();
            while let Ok(Some(line)) = reader.next_line().await {
                let note = serde_json::json!({
                    "jsonrpc": "2.0",
                    "method": "ferro/lspLog",
                    "params": { "message": line }
                });
                if out_tx_err.send(note.to_string()).is_err() {
                    break;
                }
            }
        });
    }

    let read_stdout_task = tokio::spawn(async move {
        let mut reader = BufReader::new(stdout);
        loop {
            let mut content_length: Option<usize> = None;
            loop {
                let mut header_line = String::new();
                match reader.read_line(&mut header_line).await {
                    Ok(0) | Err(_) => return,
                    Ok(_) => {
                        let trimmed = header_line.trim();
                        if trimmed.is_empty() {
                            break;
                        }
                        if let Some((k, v)) = trimmed.split_once(':') {
                            if k.trim().eq_ignore_ascii_case("Content-Length") {
                                if let Ok(len) = v.trim().parse::<usize>() {
                                    content_length = Some(len);
                                }
                            }
                        }
                    }
                }
            }

            let Some(len) = content_length else {
                continue;
            };
            let mut body = vec![0u8; len];
            if reader.read_exact(&mut body).await.is_err() {
                return;
            }
            let text = String::from_utf8_lossy(&body).to_string();
            if out_tx.send(text).is_err() {
                return;
            }
        }
    });

    let ws_send_task = tokio::spawn(async move {
        while let Some(msg) = out_rx.recv().await {
            if ws_tx.send(Message::Text(msg)).await.is_err() {
                break;
            }
        }
    });

    while let Some(Ok(msg)) = ws_rx.next().await {
        match msg {
            Message::Text(json_text) => {
                let frame = format!("Content-Length: {}\r\n\r\n{}", json_text.len(), json_text);
                if stdin.write_all(frame.as_bytes()).await.is_err() {
                    break;
                }
                let _ = stdin.flush().await;
            }
            Message::Close(_) => break,
            _ => {}
        }
    }

    let _ = child.kill().await;
    read_stdout_task.abort();
    ws_send_task.abort();
}
