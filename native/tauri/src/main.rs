#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use keyring::Entry;
use rand::RngCore;
use std::process::{Child, Command};
use std::sync::Mutex;
use tauri::{Manager, Url, WebviewUrl, WebviewWindowBuilder};

const SERVICE_NAME: &str = "jarvis.assistant.vault";

/// Strict allowlist for isolated social/mail child WebView2 windows.
/// External origins NEVER receive access to `get_sidecar_token` or `keychain_*`.
fn resolve_allowed_social_target(site: &str) -> Result<(&'static str, &'static str, &'static str), String> {
    match site.trim().to_lowercase().as_str() {
        "whatsapp" => Ok(("social_whatsapp", "JARVIS Connect — WhatsApp", "https://web.whatsapp.com")),
        "instagram" => Ok(("social_instagram", "JARVIS Connect — Instagram", "https://www.instagram.com")),
        "gmail" => Ok(("social_gmail", "JARVIS Connect — Gmail", "https://mail.google.com")),
        _ => Err("Unsupported site. Allowed values: whatsapp, instagram, gmail.".to_string()),
    }
}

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

#[tauri::command]
fn open_social_window(app: tauri::AppHandle, site: String) -> Result<String, String> {
    let (label, title, raw_url) = resolve_allowed_social_target(&site)?;
    if let Some(existing) = app.get_webview_window(label) {
        let _ = existing.show();
        let _ = existing.set_focus();
        return Ok(format!("Focused existing {} window.", title));
    }
    let parsed: Url = raw_url.parse().map_err(|e: url::ParseError| e.to_string())?;
    WebviewWindowBuilder::new(&app, label, WebviewUrl::External(parsed))
        .title(title)
        .inner_size(1120.0, 760.0)
        .min_inner_size(760.0, 520.0)
        .resizable(true)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(format!("Opened isolated {} window.", title))
}

#[tauri::command]
fn focus_social_window(app: tauri::AppHandle, site: String) -> Result<bool, String> {
    let (label, _, _) = resolve_allowed_social_target(&site)?;
    if let Some(win) = app.get_webview_window(label) {
        let _ = win.show();
        let _ = win.set_focus();
        return Ok(true);
    }
    Ok(false)
}

#[tauri::command]
fn close_social_window(app: tauri::AppHandle, site: String) -> Result<bool, String> {
    let (label, _, _) = resolve_allowed_social_target(&site)?;
    if let Some(win) = app.get_webview_window(label) {
        let _ = win.close();
        return Ok(true);
    }
    Ok(false)
}

#[tauri::command]
fn list_social_windows(app: tauri::AppHandle) -> Vec<String> {
    ["whatsapp", "instagram", "gmail"]
        .iter()
        .filter(|site| {
            resolve_allowed_social_target(site)
                .ok()
                .and_then(|(label, _, _)| app.get_webview_window(label))
                .is_some()
        })
        .map(|s| (*s).to_string())
        .collect()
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
            keychain_delete,
            open_social_window,
            focus_social_window,
            close_social_window,
            list_social_windows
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
