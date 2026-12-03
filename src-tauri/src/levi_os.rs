//! LEVI Leveling "today", read-only, and the Browser's usage-limit signals.
//!
//! The player creates a connect code in LEVI Leveling Settings. It holds the project's public
//! address, its publishable key and one secret token, and is kept in Windows Credential
//! Manager. The token opens a single read-only function (`today_snapshot`) and can be
//! revoked in LEVI Leveling. Command Center never sees a LEVI Leveling sign-in.

use crate::ecosystem;
use keyring::Entry;
use serde::{Deserialize, Serialize};
use std::{
    path::Path,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager};

const SERVICE: &str = "com.local.levi-command-center.levi-os";
const ACCOUNT: &str = "today";
const PREFIX: &str = "levi1.";
/// A signal older than this is not shown: the Browser repeats it while the notice is up.
const SIGNAL_MAX_AGE: u64 = 10 * 60;

#[derive(Debug, Deserialize, PartialEq)]
struct Connection {
    u: String,
    k: String,
    t: String,
}

/// Decodes and checks a connect code. Only an https `*.supabase.co` origin is accepted, so a
/// doctored code cannot send the token elsewhere (plain http is allowed for localhost only).
fn parse_code(code: &str) -> Result<Connection, String> {
    let invalid = || {
        "That is not a LEVI Leveling connect code. Create one in LEVI Leveling, Settings, Connected apps."
            .to_owned()
    };
    let body = code.trim().strip_prefix(PREFIX).ok_or_else(invalid)?;
    if body.len() > 1500 {
        return Err(invalid());
    }
    let bytes = decode_base64url(body).ok_or_else(invalid)?;
    let connection: Connection = serde_json::from_slice(&bytes).map_err(|_| invalid())?;
    let url = url::Url::parse(&connection.u).map_err(|_| invalid())?;
    let host = url.host_str().unwrap_or_default();
    let hosted = url.scheme() == "https" && host.ends_with(".supabase.co");
    let local = url.scheme() == "http" && matches!(host, "localhost" | "127.0.0.1");
    let token_ok = connection.t.len() == 64 && connection.t.chars().all(|c| c.is_ascii_hexdigit());
    let plain = |s: &str| !s.is_empty() && s.chars().all(|c| c.is_ascii_graphic());
    if !(hosted || local) || !url.username().is_empty() || !token_ok || !plain(&connection.k) {
        return Err(invalid());
    }
    Ok(connection)
}

fn decode_base64url(text: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(text.len() * 3 / 4);
    let (mut buffer, mut bits) = (0u32, 0u32);
    for byte in text.bytes() {
        let value = match byte {
            b'A'..=b'Z' => byte - b'A',
            b'a'..=b'z' => byte - b'a' + 26,
            b'0'..=b'9' => byte - b'0' + 52,
            b'-' => 62,
            b'_' => 63,
            _ => return None,
        };
        buffer = (buffer << 6) | u32::from(value);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buffer >> bits) as u8);
            buffer &= (1 << bits) - 1;
        }
    }
    Some(out)
}

fn entry() -> Result<Entry, String> {
    Entry::new(SERVICE, ACCOUNT)
        .map_err(|_| "Windows Credential Manager is unavailable.".to_owned())
}

async fn fetch(connection: &Connection) -> Result<serde_json::Value, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "Could not start a secure connection.".to_owned())?;
    let url = format!(
        "{}/rest/v1/rpc/today_snapshot",
        connection.u.trim_end_matches('/')
    );
    let response = client
        .post(url)
        .header("apikey", &connection.k)
        .json(&serde_json::json!({ "p_token": connection.t }))
        .send()
        .await
        .map_err(|_| {
            "LEVI Leveling could not be reached. Check your internet connection.".to_owned()
        })?;
    let status = response.status();
    let body: serde_json::Value = response.json().await.unwrap_or_default();
    if status.is_success() && body.is_object() {
        return Ok(body);
    }
    Err(if body["code"] == "28000" {
        "LEVI Leveling no longer accepts this connection. Create a new connect code in its Settings."
            .into()
    } else {
        format!(
            "LEVI Leveling answered with an error ({}).",
            status.as_u16()
        )
    })
}

/// Checks the code against LEVI Leveling first, then stores it.
#[tauri::command]
pub async fn connect_levi_os(code: String) -> Result<serde_json::Value, String> {
    let today = fetch(&parse_code(&code)?).await?;
    entry()?
        .set_password(code.trim())
        .map_err(|_| "Windows Credential Manager could not save the connection.".to_owned())?;
    Ok(today)
}

#[tauri::command]
pub fn disconnect_levi_os() -> Result<(), String> {
    match entry()?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err("Windows Credential Manager could not remove the connection.".into()),
    }
}

/// `null` when no connection was made.
#[tauri::command]
pub async fn levi_os_today() -> Result<Option<serde_json::Value>, String> {
    let code = match entry()?.get_password() {
        Ok(code) => code,
        Err(keyring::Error::NoEntry) => return Ok(None),
        Err(_) => return Err("Windows Credential Manager could not read the connection.".into()),
    };
    fetch(&parse_code(&code)?).await.map(Some)
}

// ---------------------------------------------------------------- usage-limit signals

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct UsageSignal {
    space_id: String,
    space_name: String,
    message: String,
    seen_at_unix: u64,
}

#[derive(Deserialize)]
struct SignalFile {
    schema: u32,
    signals: Vec<UsageSignal>,
}

fn read_signals(path: &Path, now: u64) -> Vec<UsageSignal> {
    let Ok(text) = std::fs::read_to_string(path) else {
        return Vec::new();
    };
    match serde_json::from_str::<SignalFile>(&text) {
        Ok(file) if file.schema == 1 => file
            .signals
            .into_iter()
            .filter(|s| {
                now.saturating_sub(s.seen_at_unix) <= SIGNAL_MAX_AGE
                    && s.message.chars().count() <= 200
            })
            .take(20)
            .collect(),
        _ => Vec::new(),
    }
}

#[tauri::command]
pub fn usage_limit_signals(app: AppHandle) -> Result<Vec<UsageSignal>, String> {
    let local = app
        .path()
        .local_data_dir()
        .map_err(|error| error.to_string())?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    Ok(read_signals(
        &ecosystem::manifest_dir(&local).join("usage-limits.json"),
        now,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    const HEX: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

    fn encode(text: &str) -> String {
        const ALPHABET: &[u8; 64] =
            b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
        let mut out = String::from(PREFIX);
        for chunk in text.as_bytes().chunks(3) {
            let n =
                chunk.iter().fold(0u32, |a, b| (a << 8) | u32::from(*b)) << (8 * (3 - chunk.len()));
            for i in 0..=chunk.len() {
                out.push(ALPHABET[(n >> (18 - 6 * i) & 63) as usize] as char);
            }
        }
        out
    }
    fn code(url: &str, token: &str) -> String {
        encode(&format!(
            r#"{{"u":"{url}","k":"sb_publishable_x","t":"{token}"}}"#
        ))
    }

    #[test]
    fn reads_a_code_from_levi_os() {
        // Made with LEVI Leveling's connectCode("https://x.supabase.co", "k", "0123456789abcdef" x 4).
        let made = "levi1.eyJ1IjoiaHR0cHM6Ly94LnN1cGFiYXNlLmNvIiwiayI6ImsiLCJ0IjoiMDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWYwMTIzNDU2Nzg5YWJjZGVmMDEyMzQ1Njc4OWFiY2RlZiJ9";
        let parsed = parse_code(&format!("  {made}\n")).unwrap();
        assert_eq!(
            (parsed.u.as_str(), parsed.k.as_str(), parsed.t.as_str()),
            ("https://x.supabase.co", "k", HEX)
        );
    }

    #[test]
    fn refuses_codes_that_would_send_the_token_elsewhere() {
        assert!(parse_code(&code("https://x.supabase.co", HEX)).is_ok());
        assert!(parse_code(&code("http://127.0.0.1:54321", HEX)).is_ok());
        for bad in [
            code("https://evil.test", HEX),
            code("http://x.supabase.co", HEX),
            code("https://x.supabase.co.evil.test", HEX),
            code("https://x.supabase.co", "short"),
            "levi1.%%%".into(),
            "hello".into(),
        ] {
            assert!(parse_code(&bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn keeps_only_fresh_well_formed_signals() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("usage-limits.json");
        assert!(read_signals(&path, 1000).is_empty());
        std::fs::write(&path, r#"{"schema":1,"signals":[{"spaceId":"a","spaceName":"A","message":"Limit reached","seenAtUnix":10000},{"spaceId":"b","spaceName":"B","message":"old","seenAtUnix":1}]}"#).unwrap();
        let fresh = read_signals(&path, 10_060);
        assert_eq!((fresh.len(), fresh[0].space_name.as_str()), (1, "A"));
        std::fs::write(&path, "broken").unwrap();
        assert!(read_signals(&path, 10_060).is_empty());
    }
}
