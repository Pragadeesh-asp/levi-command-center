//! Export and restore of the Command Center database, plus "launch at sign-in".
//!
//! Export: `VACUUM INTO` a file the user chose, then the same integrity check the
//! daily backups use.
//! Restore: the chosen file is copied next to the database as a *pending restore*
//! after it passes the integrity check, has the core tables, and is not from a newer
//! version of the app. It is swapped in by the startup guard at the next launch,
//! before anything opens the database; the current database is first kept as
//! `backups/command-center-pre-restore-<time>.db`. Nothing is overwritten in place
//! while the app is running.

use crate::db::{self, connect_options, db_error, verify_backup, DATABASE_FILE};
use serde::Serialize;
use sqlx::{sqlite::SqliteConnectOptions, ConnectOptions, Connection};
use std::{
    fs,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::AppHandle;

pub const PENDING_RESTORE_FILE: &str = "command-center.db.restore-pending";
const REQUIRED_TABLES: [&str; 3] = ["projects", "tasks", "accounts"];

#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BackupSummary {
    pub path: String,
    pub bytes: u64,
    pub schema_version: Option<i64>,
    pub projects: i64,
    pub tasks: i64,
    pub accounts: i64,
}

async fn summarize(path: &Path) -> Result<BackupSummary, String> {
    let mut connection = SqliteConnectOptions::new()
        .filename(path)
        .read_only(true)
        .create_if_missing(false)
        .connect()
        .await
        .map_err(|error| format!("That file is not a LEVI database: {error}"))?;
    let integrity: String = sqlx::query_scalar("PRAGMA integrity_check")
        .fetch_one(&mut connection)
        .await
        .map_err(|error| format!("That file is not a readable SQLite database: {error}"))?;
    if integrity != "ok" {
        return Err(format!("The backup is damaged: {integrity}"));
    }
    for table in REQUIRED_TABLES {
        let found: Option<String> =
            sqlx::query_scalar("SELECT name FROM sqlite_master WHERE type='table' AND name=?")
                .bind(table)
                .fetch_optional(&mut connection)
                .await
                .map_err(db_error)?;
        if found.is_none() {
            return Err(format!(
                "That file is not a Command Center backup (it has no `{table}` table)."
            ));
        }
    }
    let schema_version = db::applied_migration_version(&mut connection).await?;
    let count = |sql: &'static str| sqlx::query_scalar::<_, i64>(sql);
    let projects = count("SELECT COUNT(*) FROM projects")
        .fetch_one(&mut connection)
        .await
        .map_err(db_error)?;
    let tasks = count("SELECT COUNT(*) FROM tasks")
        .fetch_one(&mut connection)
        .await
        .map_err(db_error)?;
    let accounts = count("SELECT COUNT(*) FROM accounts")
        .fetch_one(&mut connection)
        .await
        .map_err(db_error)?;
    let _ = connection.close().await;
    let bytes = fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    Ok(BackupSummary {
        path: path.display().to_string(),
        bytes,
        schema_version,
        projects,
        tasks,
        accounts,
    })
}

/// Writes a consistent, self-contained copy of the live database to `path`.
pub async fn export_to(live: &Path, path: &Path) -> Result<BackupSummary, String> {
    if path == live {
        return Err("Choose a different file than the live database.".into());
    }
    if path.exists() {
        // The save dialog already asked before overwriting.
        fs::remove_file(path)
            .map_err(|error| format!("Could not replace {}: {error}", path.display()))?;
    }
    let mut connection = connect_options(live).connect().await.map_err(db_error)?;
    let target = path
        .to_str()
        .ok_or("The export path is not valid Unicode.")?;
    sqlx::query("VACUUM INTO ?")
        .bind(target)
        .execute(&mut connection)
        .await
        .map_err(db_error)?;
    let _ = connection.close().await;
    if let Err(error) = verify_backup(path).await {
        let _ = fs::remove_file(path);
        return Err(error);
    }
    summarize(path).await
}

/// Validates `source` and stages it for the next launch.
pub async fn stage_restore(
    live: &Path,
    dir: &Path,
    source: &Path,
) -> Result<BackupSummary, String> {
    let summary = summarize(source).await?;
    let mut current = connect_options(live).connect().await.map_err(db_error)?;
    let current_version = db::applied_migration_version(&mut current)
        .await?
        .unwrap_or(0);
    let _ = current.close().await;
    if summary.schema_version.unwrap_or(0) > current_version {
        return Err(
            "That backup comes from a newer version of Command Center. Update this app first."
                .into(),
        );
    }
    let pending = dir.join(PENDING_RESTORE_FILE);
    fs::copy(source, &pending).map_err(|error| format!("Could not stage the restore: {error}"))?;
    if let Err(error) = verify_backup(&pending).await {
        let _ = fs::remove_file(&pending);
        return Err(error);
    }
    Ok(summary)
}

pub fn pending_restore(dir: &Path) -> Option<PathBuf> {
    let pending = dir.join(PENDING_RESTORE_FILE);
    pending.exists().then_some(pending)
}

/// Called by the startup guard before the database is opened. Keeps the current
/// database (and its WAL files) as a pre-restore backup, then moves the staged file
/// into place. On any failure the staged file is left alone and the current database
/// is untouched.
pub fn apply_pending_restore(dir: &Path, now: SystemTime) -> Result<Option<PathBuf>, String> {
    let Some(pending) = pending_restore(dir) else {
        return Ok(None);
    };
    let live = dir.join(DATABASE_FILE);
    let backups = dir.join("backups");
    fs::create_dir_all(&backups)
        .map_err(|error| format!("Could not create {}: {error}", backups.display()))?;
    let stamp = now
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let kept = backups.join(format!("command-center-pre-restore-{stamp}.db"));
    if live.exists() {
        fs::copy(&live, &kept).map_err(|error| {
            format!("Could not keep the current database before restoring: {error}")
        })?;
        for suffix in ["-wal", "-shm"] {
            let side = dir.join(format!("{DATABASE_FILE}{suffix}"));
            if side.exists() {
                let _ = fs::copy(
                    &side,
                    backups.join(format!("command-center-pre-restore-{stamp}.db{suffix}")),
                );
                fs::remove_file(&side)
                    .map_err(|error| format!("Could not clear {}: {error}", side.display()))?;
            }
        }
    }
    fs::rename(&pending, &live)
        .map_err(|error| format!("Could not move the restored database into place: {error}"))?;
    Ok(Some(kept))
}

// ---------------------------------------------------------------- commands

#[tauri::command]
pub async fn export_database(app: AppHandle, path: String) -> Result<BackupSummary, String> {
    let dir = db::database_dir(&app)?;
    export_to(&dir.join(DATABASE_FILE), Path::new(&path)).await
}

#[tauri::command]
pub async fn inspect_backup(path: String) -> Result<BackupSummary, String> {
    summarize(Path::new(&path)).await
}

#[tauri::command]
pub async fn stage_database_restore(app: AppHandle, path: String) -> Result<BackupSummary, String> {
    let dir = db::database_dir(&app)?;
    stage_restore(&dir.join(DATABASE_FILE), &dir, Path::new(&path)).await
}

#[tauri::command]
pub fn cancel_database_restore(app: AppHandle) -> Result<(), String> {
    let dir = db::database_dir(&app)?;
    if let Some(pending) = pending_restore(&dir) {
        fs::remove_file(pending)
            .map_err(|error| format!("Could not cancel the restore: {error}"))?;
    }
    Ok(())
}

#[tauri::command]
pub fn database_restore_pending(app: AppHandle) -> Result<bool, String> {
    Ok(pending_restore(&db::database_dir(&app)?).is_some())
}

#[tauri::command]
pub fn backups_folder(app: AppHandle) -> Result<String, String> {
    Ok(db::database_dir(&app)?
        .join("backups")
        .display()
        .to_string())
}

#[tauri::command]
pub fn restart_app(app: AppHandle) {
    app.restart();
}

// ---------------------------------------------------------------- launch at sign-in

const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
const RUN_VALUE: &str = "LEVI Command Center";

#[tauri::command]
pub fn get_launch_at_login() -> Result<bool, String> {
    #[cfg(windows)]
    {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        let key = RegKey::predef(HKEY_CURRENT_USER).open_subkey(RUN_KEY);
        Ok(key
            .map(|k| k.get_value::<String, _>(RUN_VALUE).is_ok())
            .unwrap_or(false))
    }
    #[cfg(not(windows))]
    Ok(false)
}

/// Adds or removes this executable from the current user's Run key (no admin rights).
/// It starts hidden in the tray at sign-in, so reminders run without a window popping up.
#[tauri::command]
pub fn set_launch_at_login(enabled: bool) -> Result<bool, String> {
    #[cfg(windows)]
    {
        use winreg::{enums::HKEY_CURRENT_USER, RegKey};
        let (key, _) = RegKey::predef(HKEY_CURRENT_USER)
            .create_subkey(RUN_KEY)
            .map_err(|error| format!("Could not open the Windows startup list: {error}"))?;
        if enabled {
            let exe = std::env::current_exe()
                .map_err(|error| format!("Could not find this app's path: {error}"))?;
            key.set_value(
                RUN_VALUE,
                &format!("\"{}\" {}", exe.display(), crate::MINIMIZED_ARG),
            )
            .map_err(|error| format!("Could not add Command Center to startup: {error}"))?;
        } else {
            match key.delete_value(RUN_VALUE) {
                Ok(()) => {}
                Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                Err(error) => {
                    return Err(format!(
                        "Could not remove Command Center from startup: {error}"
                    ))
                }
            }
        }
        get_launch_at_login()
    }
    #[cfg(not(windows))]
    {
        let _ = enabled;
        Err("Launch at sign-in is only available on Windows.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn make_db(path: &Path, version: i64, with_tasks: bool) {
        let mut c = SqliteConnectOptions::new()
            .filename(path)
            .create_if_missing(true)
            .connect()
            .await
            .unwrap();
        sqlx::query("CREATE TABLE _sqlx_migrations (version BIGINT PRIMARY KEY, description TEXT NOT NULL, installed_on TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, success BOOLEAN NOT NULL, checksum BLOB NOT NULL, execution_time BIGINT NOT NULL)").execute(&mut c).await.unwrap();
        sqlx::query("INSERT INTO _sqlx_migrations (version, description, success, checksum, execution_time) VALUES (?, 'x', 1, x'00', 0)").bind(version).execute(&mut c).await.unwrap();
        sqlx::query("CREATE TABLE projects (id TEXT)")
            .execute(&mut c)
            .await
            .unwrap();
        sqlx::query("CREATE TABLE accounts (id TEXT)")
            .execute(&mut c)
            .await
            .unwrap();
        if with_tasks {
            sqlx::query("CREATE TABLE tasks (id TEXT)")
                .execute(&mut c)
                .await
                .unwrap();
            sqlx::query("INSERT INTO tasks VALUES ('t1'), ('t2')")
                .execute(&mut c)
                .await
                .unwrap();
        }
        c.close().await.unwrap();
    }

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "levi-cc-backup-{name}-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[tokio::test]
    async fn export_then_stage_then_apply_round_trips() {
        let dir = temp_dir("roundtrip");
        let live = dir.join(DATABASE_FILE);
        make_db(&live, 10, true).await;
        let exported = dir.join("export.db");
        let summary = export_to(&live, &exported).await.unwrap();
        assert_eq!((summary.tasks, summary.schema_version), (2, Some(10)));

        // Change the live database, then restore the export.
        let mut c = connect_options(&live).connect().await.unwrap();
        sqlx::query("DELETE FROM tasks")
            .execute(&mut c)
            .await
            .unwrap();
        c.close().await.unwrap();
        stage_restore(&live, &dir, &exported).await.unwrap();
        assert!(pending_restore(&dir).is_some());
        let kept = apply_pending_restore(&dir, SystemTime::now())
            .unwrap()
            .unwrap();
        assert!(kept.exists(), "the replaced database is kept");
        assert!(pending_restore(&dir).is_none());
        assert_eq!(
            summarize(&live).await.unwrap().tasks,
            2,
            "restored rows are back"
        );
        assert_eq!(
            summarize(&kept).await.unwrap().tasks,
            0,
            "the pre-restore copy is the replaced state"
        );
        let _ = fs::remove_dir_all(dir);
    }

    #[tokio::test]
    async fn refuses_foreign_files_and_newer_backups() {
        let dir = temp_dir("refuse");
        let live = dir.join(DATABASE_FILE);
        make_db(&live, 5, true).await;
        let foreign = dir.join("foreign.db");
        make_db(&foreign, 5, false).await;
        assert!(stage_restore(&live, &dir, &foreign)
            .await
            .unwrap_err()
            .contains("`tasks`"));
        let newer = dir.join("newer.db");
        make_db(&newer, 9, true).await;
        assert!(stage_restore(&live, &dir, &newer)
            .await
            .unwrap_err()
            .contains("newer version"));
        let text = dir.join("notes.txt");
        fs::write(&text, "hello").unwrap();
        assert!(stage_restore(&live, &dir, &text).await.is_err());
        assert!(
            pending_restore(&dir).is_none(),
            "nothing is staged after a refusal"
        );
        assert!(
            export_to(&live, &live).await.is_err(),
            "export never targets the live file"
        );
        let _ = fs::remove_dir_all(dir);
    }

    #[test]
    fn nothing_pending_means_nothing_happens() {
        let dir = temp_dir("none");
        assert_eq!(
            apply_pending_restore(&dir, SystemTime::now()).unwrap(),
            None
        );
        let _ = fs::remove_dir_all(dir);
    }
}
