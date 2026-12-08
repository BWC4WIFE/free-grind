use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use serde::Serialize;
use tauri::Url;

#[cfg(not(mobile))]
use crate::error::AppError;

pub const HELPER_URL: &str = "https://web.grindr.com/";
pub const HELPER_HOST: &str = "web.grindr.com";
pub const RESULT_PATH: &str = "/__free_grind_oauth__";

/// Grindr Web's Google Identity Services OAuth Client ID (only client IDs owned
/// by Grindr are accepted by `POST /v8/sessions/thirdparty` with vendor=2).
pub const GRINDR_GOOGLE_WEB_CLIENT_ID: &str =
    "1036042917246-htcnf9mm3qnis86l47ngp0a9ncqsll7j.apps.googleusercontent.com";

pub const MAC_SAFARI_USER_AGENT: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) \
    AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15";
pub const IPHONE_SAFARI_USER_AGENT: &str = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) \
    AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.7 Mobile/15E148 Safari/604.1";

const GOOGLE_OAUTH_INIT_SCRIPT: &str = include_str!("google_oauth_init.js");

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreparedWebGoogleOAuth {
    pub url: String,
    pub nonce: String,
    pub result_path: String,
    pub init_script: String,
    pub user_agent: String,
}

pub fn new_nonce() -> String {
    let mut bytes = [0u8; 32];
    for chunk in bytes.chunks_exact_mut(8) {
        chunk.copy_from_slice(&rand::random::<u64>().to_le_bytes());
    }
    URL_SAFE_NO_PAD.encode(bytes)
}

pub fn build_init_script(nonce: &str) -> String {
    let config = serde_json::json!({
        "clientId": GRINDR_GOOGLE_WEB_CLIENT_ID,
        "nonce": nonce,
        "resultPath": RESULT_PATH,
    });
    format!("({GOOGLE_OAUTH_INIT_SCRIPT})({config});")
}

pub fn prepare_web_oauth_config() -> PreparedWebGoogleOAuth {
    let nonce = new_nonce();
    let init_script = build_init_script(&nonce);
    PreparedWebGoogleOAuth {
        url: HELPER_URL.to_owned(),
        nonce,
        result_path: RESULT_PATH.to_owned(),
        init_script,
        user_agent: if cfg!(target_os = "ios") {
            IPHONE_SAFARI_USER_AGENT.to_owned()
        } else {
            MAC_SAFARI_USER_AGENT.to_owned()
        },
    }
}

pub fn is_allowed_google_oauth_target(url: &Url) -> bool {
    match url.scheme() {
        "about" => true,
        "https" => !url.host_str().is_some_and(is_local_host),
        _ => false,
    }
}

fn is_local_host(host: &str) -> bool {
    let clean = host.trim().trim_matches(|c| c == '[' || c == ']').to_ascii_lowercase();
    clean == "localhost"
        || clean == "tauri.localhost"
        || clean.ends_with(".localhost")
        || clean == "127.0.0.1"
        || clean == "::1"
        || clean == "0.0.0.0"
}

pub fn is_result_url(url: &Url) -> bool {
    url.host_str() == Some(HELPER_HOST) && url.path() == RESULT_PATH
}

pub fn result_from_query(url: &Url, expected_nonce: &str) -> Option<Result<String, String>> {
    let mut nonce_matched = false;
    let mut result = None;
    for (key, value) in url.query_pairs() {
        match key.as_ref() {
            "nonce" => nonce_matched = !expected_nonce.is_empty() && value == expected_nonce,
            "token" => {
                let token = value.into_owned();
                if !token.trim().is_empty() {
                    result = Some(Ok(token));
                }
            }
            "error" => {
                let message = value.into_owned();
                result = Some(Err(if message.trim().is_empty() {
                    "Google login failed".to_owned()
                } else {
                    message
                }));
            }
            _ => {}
        }
    }
    nonce_matched.then_some(result).flatten()
}

#[cfg_attr(not(debug_assertions), allow(dead_code))]
pub fn without_secrets(url: &Url) -> String {
    let mut redacted = url.clone();
    redacted.set_query(None);
    redacted.set_fragment(None);
    redacted.into()
}

#[cfg(target_os = "windows")]
const OAUTH_DATA_SUBDIR: &str = "oauth-webview";

#[cfg(target_os = "windows")]
fn oauth_data_dir(app: &tauri::AppHandle, nonce: &str) -> Result<std::path::PathBuf, AppError> {
    use tauri::Manager;

    let root = app
        .path()
        .app_local_data_dir()
        .map_err(|e| AppError::Http(format!("Failed to resolve local data dir: {e}")))?;
    let suffix: String = nonce
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .take(16)
        .collect();
    Ok(root.join(OAUTH_DATA_SUBDIR).join(suffix))
}

#[cfg(target_os = "windows")]
pub fn sweep_oauth_data_dirs_async(app: tauri::AppHandle) {
    use tauri::Manager;

    tauri::async_runtime::spawn_blocking(move || {
        let Ok(root) = app.path().app_local_data_dir() else {
            return;
        };
        let Ok(entries) = std::fs::read_dir(root.join(OAUTH_DATA_SUBDIR)) else {
            return;
        };
        for entry in entries.flatten() {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    });
}

#[cfg(not(mobile))]
pub async fn fetch_google_access_token_desktop(app: &tauri::AppHandle) -> Result<String, AppError> {
    use std::sync::{Arc, Mutex};
    use std::time::Duration;
    use tauri::{Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};
    use tokio::sync::oneshot;

    const WINDOW_LABEL: &str = "google_oauth";
    const FLOW_TIMEOUT: Duration = Duration::from_secs(10 * 60);

    if let Some(existing) = app.get_webview_window(WINDOW_LABEL) {
        let _ = existing.close();
    }

    let url = Url::parse(HELPER_URL)
        .map_err(|e| AppError::Auth(format!("Invalid Google OAuth helper URL: {e}")))?;
    let nonce = new_nonce();
    let init_script = build_init_script(&nonce);

    let (tx, rx) = oneshot::channel::<Result<String, String>>();
    let tx = Arc::new(Mutex::new(Some(tx)));

    let tx_nav = Arc::clone(&tx);
    let nonce_nav = nonce.clone();
    let mut builder = WebviewWindowBuilder::new(app, WINDOW_LABEL, WebviewUrl::External(url))
        .title("Continue with Google")
        .inner_size(520.0, 680.0)
        .resizable(true)
        .user_agent(MAC_SAFARI_USER_AGENT)
        .initialization_script(&init_script)
        .incognito(true)
        .on_navigation(move |nav_url| {
            if !is_allowed_google_oauth_target(nav_url) {
                #[cfg(debug_assertions)]
                eprintln!(
                    "[HTTP-AUTH] Refused Google OAuth navigation to {}",
                    without_secrets(nav_url)
                );
                return false;
            }
            if !is_result_url(nav_url) {
                return true;
            }
            if let Some(result) = result_from_query(nav_url, &nonce_nav) {
                if let Ok(mut guard) = tx_nav.lock() {
                    if let Some(sender) = guard.take() {
                        let _ = sender.send(result);
                    }
                }
            }
            false
        });

    #[cfg(target_os = "windows")]
    {
        builder = builder.data_directory(oauth_data_dir(app, &nonce)?);
    }

    let window = builder
        .build()
        .map_err(|e| AppError::Auth(format!("Failed to open Google sign-in window: {e}")))?;

    let tx_close = Arc::clone(&tx);
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed) {
            if let Ok(mut guard) = tx_close.lock() {
                if let Some(sender) = guard.take() {
                    let _ = sender.send(Err("Google login cancelled".to_owned()));
                }
            }
        }
    });

    let outcome = match tokio::time::timeout(FLOW_TIMEOUT, rx).await {
        Ok(Ok(res)) => res,
        Ok(Err(_)) => Err("Google login cancelled".to_owned()),
        Err(_) => Err("Google login timed out".to_owned()),
    };

    if let Some(win) = app.get_webview_window(WINDOW_LABEL) {
        let _ = win.clear_all_browsing_data();
        let _ = win.close();
    }

    outcome.map_err(AppError::Auth)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_google_and_grindr_web_hosts_only() {
        for url in [
            "https://web.grindr.com/",
            "https://accounts.google.com/o/oauth2/v2/auth",
            "https://accounts.youtube.com/accounts/SetSID",
            "https://ssl.gstatic.com/accounts/static/lso.js",
            "about:blank",
            "about:srcdoc",
        ] {
            let parsed = Url::parse(url).unwrap();
            assert!(is_allowed_google_oauth_target(&parsed), "{url} should be allowed");
        }

        for blocked in [
            "http://localhost:1420/",
            "https://localhost/",
            "https://tauri.localhost/",
            "tauri://localhost/index.html",
            "file:///etc/passwd",
        ] {
            let parsed = Url::parse(blocked).unwrap();
            assert!(
                !is_allowed_google_oauth_target(&parsed),
                "{blocked} should be blocked"
            );
        }
    }

    #[test]
    fn validates_nonce_on_result_callback_url() {
        let valid = Url::parse("https://web.grindr.com/__free_grind_oauth__?nonce=abc123&token=ya29.test").unwrap();
        assert_eq!(result_from_query(&valid, "abc123"), Some(Ok("ya29.test".to_owned())));
        assert_eq!(result_from_query(&valid, "wrong"), None);
        assert_eq!(result_from_query(&valid, ""), None);

        let missing_nonce = Url::parse("https://web.grindr.com/__free_grind_oauth__?token=ya29.test").unwrap();
        assert_eq!(result_from_query(&missing_nonce, "abc123"), None);

        let err = Url::parse("https://web.grindr.com/__free_grind_oauth__?nonce=abc123&error=access_denied").unwrap();
        assert_eq!(result_from_query(&err, "abc123"), Some(Err("access_denied".to_owned())));
    }

    #[test]
    fn builds_init_script_with_grindr_client_id_and_nonce() {
        let cfg = prepare_web_oauth_config();
        assert_eq!(cfg.url, HELPER_URL);
        assert_eq!(cfg.result_path, RESULT_PATH);
        assert!(cfg.nonce.len() >= 32);
        assert!(cfg.init_script.contains(GRINDR_GOOGLE_WEB_CLIENT_ID));
        assert!(cfg.init_script.contains(&cfg.nonce));
    }
}
