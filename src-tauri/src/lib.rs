use std::{
    fs::{File, OpenOptions},
    io::{BufWriter, Write},
    path::PathBuf,
    sync::Mutex,
    time::Duration,
};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::{
    io::{AsyncBufReadExt, BufReader},
    net::TcpStream,
    sync::oneshot,
    time,
};

const CONNECT_TIMEOUT: Duration = Duration::from_secs(5);
const EMIT_INTERVAL: Duration = Duration::from_millis(50);

/// Holds the stop signal of the active session, if any.
#[derive(Default)]
struct Session {
    stop: Mutex<Option<oneshot::Sender<()>>>,
}

#[derive(Clone, Serialize)]
struct Status {
    state: &'static str,
    message: String,
}

fn emit_status(app: &AppHandle, state: &'static str, message: impl Into<String>) {
    let _ = app.emit(
        "status",
        Status {
            state,
            message: message.into(),
        },
    );
}

#[tauri::command]
async fn connect(
    app: AppHandle,
    session: State<'_, Session>,
    host: String,
    port: u16,
    log_path: Option<String>,
) -> Result<(), String> {
    if session.stop.lock().unwrap().is_some() {
        return Err("Already connected".into());
    }

    // Open the log file first so a bad path fails before we touch the network.
    let file = match log_path.filter(|p| !p.trim().is_empty()) {
        Some(p) => {
            let path = PathBuf::from(p);
            if let Some(dir) = path.parent().filter(|d| !d.as_os_str().is_empty()) {
                std::fs::create_dir_all(dir)
                    .map_err(|e| format!("Cannot create folder {}: {e}", dir.display()))?;
            }
            let f = OpenOptions::new()
                .create(true)
                .append(true)
                .open(&path)
                .map_err(|e| format!("Cannot open {}: {e}", path.display()))?;
            Some(BufWriter::new(f))
        }
        None => None,
    };

    let addr = format!("{}:{}", host.trim(), port);
    emit_status(&app, "connecting", format!("Connecting to {addr}..."));
    let stream = match time::timeout(CONNECT_TIMEOUT, TcpStream::connect(&addr)).await {
        Ok(Ok(s)) => s,
        Ok(Err(e)) => return Err(format!("Connect to {addr} failed: {e}")),
        Err(_) => return Err(format!("Connect to {addr} timed out")),
    };

    let (tx, rx) = oneshot::channel();
    {
        let mut slot = session.stop.lock().unwrap();
        if slot.is_some() {
            return Err("Already connected".into());
        }
        *slot = Some(tx);
    }
    emit_status(&app, "connected", format!("Connected to {addr}"));

    tauri::async_runtime::spawn(async move {
        let reason = pump(&app, stream, file, rx).await;
        app.state::<Session>().stop.lock().unwrap().take();
        emit_status(&app, "disconnected", reason);
    });
    Ok(())
}

#[tauri::command]
fn disconnect(session: State<'_, Session>) {
    if let Some(tx) = session.stop.lock().unwrap().take() {
        let _ = tx.send(());
    }
}

/// Reads lines until EOF, error or stop; returns the reason it ended.
async fn pump(
    app: &AppHandle,
    stream: TcpStream,
    mut file: Option<BufWriter<File>>,
    mut stop: oneshot::Receiver<()>,
) -> String {
    let mut reader = BufReader::new(stream);
    let mut buf = Vec::new();
    let mut batch: Vec<String> = Vec::new();
    let mut tick = time::interval(EMIT_INTERVAL);

    let flush =|batch: &mut Vec<String>, file: &mut Option<BufWriter<File>>| {
        if !batch.is_empty() {
            let _ = app.emit("log-lines", std::mem::take(batch));
        }
        if let Some(f) = file {
            if let Err(e) = f.flush() {
                emit_status(app, "warning", format!("Log file write failed, logging stopped: {e}"));
                *file = None;
            }
        }
    };

    let reason = loop {
        tokio::select! {
            _ = &mut stop => break "Disconnected".to_string(),
            _ = tick.tick() => flush(&mut batch, &mut file),
            // read_until keeps partial data in `buf` if another branch wins, so it is safe here.
            r = reader.read_until(b'\n', &mut buf) => match r {
                Ok(0) => {
                    if !buf.is_empty() {
                        handle_line(&buf, &mut batch, &mut file, app);
                    }
                    break "Connection closed by remote host".to_string();
                }
                Ok(_) => {
                    handle_line(&buf, &mut batch, &mut file, app);
                    buf.clear();
                }
                Err(e) => break format!("Read error: {e}"),
            }
        }
    };
    flush(&mut batch, &mut file);
    reason
}

fn handle_line(
    raw: &[u8],
    batch: &mut Vec<String>,
    file: &mut Option<BufWriter<File>>,
    app: &AppHandle,
) {
    // Write the bytes exactly as received.
    if let Some(f) = file {
        if let Err(e) = f.write_all(raw) {
            emit_status(app, "warning", format!("Log file write failed, logging stopped: {e}"));
            *file = None;
        }
    }
    let text = String::from_utf8_lossy(raw);
    batch.push(text.trim_end_matches(['\r', '\n']).to_string());
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Session::default())
        .invoke_handler(tauri::generate_handler![connect, disconnect])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
