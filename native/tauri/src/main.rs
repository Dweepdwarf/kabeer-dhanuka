#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use keyring::Entry;
use rand::RngCore;
use std::process::{Child, Command};
use std::sync::Mutex;

const SERVICE_NAME: &str = "jarvis.assistant.vault";

struct SidecarState {
    token: String,
    child: Mutex<Option<Child>>,
}

fn generate_token() -> String {
    let mut bytes = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{:02x}", b)).collect()
}

#[tauri::command]
fn get_sidecar_token(state: tauri::State<'_, SidecarState>) -> String {
    state.token.clone()
}

#[tauri::command]
fn keychain_set(key: String, value: String) -> Result<(), String> {
    let entry = Entry::new(SERVICE_NAME, &key).map_err(|e| e.to_string())?;
    entry.set_password(&value).map_err(|e| e.to_string())
}

#[tauri::command]
fn keychain_get(key: String) -> Result<Option<String>, String> {
    let entry = Entry::new(SERVICE_NAME, &key).map_err(|e| e.to_string())?;
    match entry.get_password() {
        Ok(val) => Ok(Some(val)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn keychain_delete(key: String) -> Result<(), String> {
    let entry = Entry::new(SERVICE_NAME, &key).map_err(|e| e.to_string())?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

fn spawn_python_sidecar(token: &str) -> Option<Child> {
    Command::new("python")
        .args(["-m", "uvicorn", "backend.main:app", "--host", "127.0.0.1", "--port", "8765"])
        .env("JARVIS_SIDECAR_TOKEN", token)
        .spawn()
        .ok()
}

fn main() {
    let token = generate_token();
    let child = spawn_python_sidecar(&token);

    tauri::Builder::default()
        .manage(SidecarState {
            token,
            child: Mutex::new(child),
        })
        .invoke_handler(tauri::generate_handler![
            get_sidecar_token,
            keychain_set,
            keychain_get,
            keychain_delete
        ])
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                let state = window.state::<SidecarState>();
                if let Ok(mut guard) = state.child.lock() {
                    if let Some(mut proc) = guard.take() {
                        let _ = proc.kill();
                    }
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running JARVIS desktop shell");
}
