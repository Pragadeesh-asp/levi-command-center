//! Local app discovery, stable Space references and aggregate usage. No profile folders are read.
use crate::{
    db::database,
    ecosystem::{self, ecosystem_dir, valid_space_id, validate_page_url, Space},
};
use serde::{Deserialize, Serialize};
use sqlx::SqlitePool;
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
};
use tauri::AppHandle;

pub fn installed_browser() -> Option<PathBuf> {
    let mut candidates = vec![];
    for key in ["ProgramFiles", "ProgramW6432", "LOCALAPPDATA"] {
        if let Some(root) = std::env::var_os(key) {
            let root = PathBuf::from(root);
            if key == "LOCALAPPDATA" {
                candidates.push(root.join("Programs/LEVI Browser/LEVI Browser.exe"));
            }
            candidates.push(root.join("LEVI Browser/LEVI Browser.exe"));
        }
    }
    candidates
        .into_iter()
        .find(|p| p.is_absolute() && p.is_file())
}

pub fn vault_path() -> Option<PathBuf> {
    let path = PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join("LEVI Vault/levi-vault.exe");
    (path.is_absolute() && path.is_file()).then_some(path)
}

#[tauri::command]
pub fn open_levi_vault() -> Result<u32, String> {
    let exe = vault_path().ok_or("Install LEVI Vault for this Windows account first.")?;
    Command::new(exe)
        .spawn()
        .map(|c| c.id())
        .map_err(|e| e.to_string())
}

fn enqueue_vault(dir: &Path, raw: &str) -> Result<(), String> {
    let url = validate_page_url(raw)?;
    let inbox = dir.join("vault-inbox");
    fs::create_dir_all(&inbox).map_err(|e| e.to_string())?;
    let stamp = std::time::UNIX_EPOCH
        .elapsed()
        .map_err(|e| e.to_string())?
        .as_millis();
    let file = inbox.join(format!("{}-{}.urltxt", stamp, uuid::Uuid::new_v4()));
    let tmp = file.with_extension("partial");
    fs::write(&tmp, url.as_str())
        .and_then(|_| fs::rename(tmp, file))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn send_to_vault(app: AppHandle, url: String) -> Result<(), String> {
    enqueue_vault(&ecosystem_dir(&app)?, &url)
}

// 'other' is the database's existing non-Chromium/non-Firefox family. A synthetic
// profile URI is never passed to a filesystem function. The live manifest is
// required again at launch, including after a Space has been renamed or removed.
async fn sync(
    pool: &SqlitePool,
    exe: Option<&Path>,
    version: Option<&str>,
    spaces: &[Space],
) -> Result<(), sqlx::Error> {
    let mut tx = pool.begin().await?;
    sqlx::query("UPDATE browser_profiles SET availability_status='unavailable' WHERE browser_id='levi-browser' AND archived_at IS NULL").execute(&mut *tx).await?;
    if let Some(path) = exe {
        sqlx::query("INSERT INTO browsers(id,name,executable_path,family,browser_version,detection_method,availability_status)
        VALUES('levi-browser','LEVI Browser',?,'other',?,'ecosystem','available')
        ON CONFLICT(id) DO UPDATE SET executable_path=excluded.executable_path,browser_version=excluded.browser_version,availability_status='available'")
        .bind(path.to_string_lossy().as_ref()).bind(version).execute(&mut *tx).await?;
        for space in spaces.iter().filter(|s| valid_space_id(&s.id)) {
            sqlx::query("INSERT INTO browser_profiles(id,browser_id,profile_name,profile_path,detection_method,availability_status)
            VALUES(?,'levi-browser',?,?,'ecosystem','available')
            ON CONFLICT(id) DO UPDATE SET profile_name=excluded.profile_name,availability_status='available'")
            .bind(format!("levi-space:{}",space.id)).bind(&space.name).bind(format!("levi://space/{}",space.id)).execute(&mut *tx).await?;
        }
    } else {
        sqlx::query(
            "UPDATE browsers SET availability_status='unavailable' WHERE id='levi-browser'",
        )
        .execute(&mut *tx)
        .await?;
    }
    tx.commit().await
}

#[tauri::command]
pub async fn sync_levi_spaces(app: AppHandle) -> Result<(), String> {
    let dir = ecosystem_dir(&app)?;
    let status = ecosystem::browser_status(&dir);
    let exe = ecosystem::browser_program(&dir).ok();
    let pool = database(&app).await?;
    sync(
        &pool,
        exe.as_deref(),
        status.version.as_deref(),
        &status.spaces,
    )
    .await
    .map_err(|e| e.to_string())
}

#[derive(Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Count {
    provider: String,
    space_id: String,
    day: String,
    input: u64,
    output: u64,
    turns: u64,
}
fn load_counts(dir: &Path) -> Result<Vec<Count>, String> {
    let file = dir.join("ai-counts.json");
    let meta = match fs::symlink_metadata(&file) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
        Err(e) => return Err(e.to_string()),
        Ok(m) => m,
    };
    if !meta.is_file() || meta.len() > 4_000_000 {
        return Err("Invalid usage report.".into());
    }
    let mut rows: Vec<Count> = serde_json::from_slice(&fs::read(file).map_err(|e| e.to_string())?)
        .map_err(|_| "Unreadable AI usage report.")?;
    rows.retain(|r| {
        valid_space_id(&r.space_id)
            && known_provider(&r.provider)
            && r.day.len() == 10
            && r.day.bytes().all(|c| c.is_ascii_digit() || c == b'-')
            && r.input < 1_000_000_000
            && r.output < 1_000_000_000
            && r.turns < 1_000_000
    });
    Ok(rows)
}

#[tauri::command]
pub fn ai_website_counts(app: AppHandle) -> Result<Vec<Count>, String> {
    load_counts(&ecosystem_dir(&app)?)
}

fn known_provider(provider: &str) -> bool {
    matches!(
        provider,
        "Claude"
            | "ChatGPT"
            | "Gemini"
            | "Copilot"
            | "Perplexity"
            | "Grok"
            | "DeepSeek"
            | "Mistral"
    )
}
#[derive(Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Credit {
    provider: String,
    space_id: String,
    kind: String,
    value: f64,
    total: Option<f64>,
    seen_at: u64,
}

fn load_credits(dir: &Path, now: u64) -> Result<Vec<Credit>, String> {
    let file = dir.join("ai-credits.json");
    let meta = match fs::symlink_metadata(&file) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
        Err(e) => return Err(e.to_string()),
        Ok(m) => m,
    };
    if !meta.is_file() || meta.len() > 512_000 {
        return Err("Invalid credit report.".into());
    }
    let mut rows: Vec<Credit> = serde_json::from_slice(&fs::read(file).map_err(|e| e.to_string())?)
        .map_err(|_| "Unreadable AI credit report.")?;
    rows.retain(|r| {
        valid_space_id(&r.space_id)
            && known_provider(&r.provider)
            && matches!(r.kind.as_str(), "used" | "remaining")
            && (0.0..=1e9).contains(&r.value)
            && r.total.is_none_or(|n| n > 0.0 && n <= 1e9 && n >= r.value)
            && r.seen_at <= now
            && now - r.seen_at < 86_400_000
    });
    rows.sort_by_key(|r| std::cmp::Reverse(r.seen_at));
    Ok(rows)
}

#[tauri::command]
pub fn ai_website_credits(app: AppHandle) -> Result<Vec<Credit>, String> {
    let now = std::time::UNIX_EPOCH
        .elapsed()
        .map_err(|e| e.to_string())?
        .as_millis() as u64;
    load_credits(&ecosystem_dir(&app)?, now)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn credit_readings_must_be_recent_valid_and_from_known_sites() {
        let dir = tempfile::tempdir().unwrap();
        let now = 100_000_000_u64;
        let file = dir.path().join("ai-credits.json");
        assert!(load_credits(dir.path(), now).unwrap().is_empty());
        let valid = serde_json::json!({"provider":"Grok","spaceId":"alpha","kind":"remaining","value":1.5,"total":20,"seenAt":now});
        let mut rows = vec![valid.clone()];
        for (field, bad) in [
            ("seenAt", "0"),
            ("seenAt", "100000001"),
            ("value", "-1"),
            ("total", "1"),
            ("provider", "\"Fake\""),
            ("kind", "\"tokens\""),
        ] {
            let mut row = valid.clone();
            row[field] = serde_json::from_str(bad).unwrap();
            rows.push(row);
        }
        fs::write(&file, serde_json::to_vec(&rows).unwrap()).unwrap();
        assert_eq!(load_credits(dir.path(), now).unwrap().len(), 1);
        let mut extra = valid;
        extra["text"] = "chat".into();
        fs::write(&file, serde_json::to_vec(&vec![extra]).unwrap()).unwrap();
        assert!(load_credits(dir.path(), now).is_err());
    }
    #[tokio::test]
    async fn sync_preserves_ids_and_marks_missing_spaces_unavailable() {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .unwrap();
        for sql in [
            include_str!("../migrations/001_initial.sql"),
            include_str!("../migrations/002_browser_registry.sql"),
        ] {
            sqlx::raw_sql(sql).execute(&pool).await.unwrap();
        }
        let mut s = Space {
            id: "a".into(),
            name: "First".into(),
            avatar: "A".into(),
            accent: "#abcdef".into(),
        };
        let exe = Some(Path::new("LEVI Browser.exe"));
        sync(&pool, exe, None, &[s.clone()]).await.unwrap();
        s.name = "Renamed".into();
        sync(&pool, exe, None, &[s]).await.unwrap();
        sync(&pool, exe, None, &[]).await.unwrap();
        let rows: Vec<(String, String, String)> =
            sqlx::query_as("SELECT id,profile_name,availability_status FROM browser_profiles")
                .fetch_all(&pool)
                .await
                .unwrap();
        assert_eq!(
            rows,
            vec![(
                "levi-space:a".into(),
                "Renamed".into(),
                "unavailable".into()
            )]
        );
    }
    #[test]
    fn vault_queue_and_usage_validation() {
        let dir = tempfile::tempdir().unwrap();
        assert!(enqueue_vault(dir.path(), "file:///C:/data").is_err());
        assert!(enqueue_vault(dir.path(), "https://secret@example.org").is_err());
        enqueue_vault(dir.path(), "https://example.org/").unwrap();
        let item = fs::read_dir(dir.path().join("vault-inbox"))
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        assert_eq!(fs::read_to_string(item).unwrap(), "https://example.org/");
        let file = dir.path().join("ai-counts.json");
        assert!(load_counts(dir.path()).unwrap().is_empty());
        fs::write(&file,r#"[{"provider":"ChatGPT","spaceId":"a","day":"2026-12-31","turns":1,"input":8,"output":12}]"#).unwrap();
        assert_eq!(load_counts(dir.path()).unwrap()[0].output, 12);
        fs::write(&file, r#"[{"text":"private"}]"#).unwrap();
        assert!(load_counts(dir.path()).is_err());
    }
}
