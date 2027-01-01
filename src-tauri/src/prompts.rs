//! Prompts that wait for their turn, in the same small file LEVI Browser uses
//! (`%LOCALAPPDATA%\LEVI\ecosystem\prompts.json`). Command Center works with it alone; with
//! LEVI Browser on this PC both apps show and change one list.
//!
//! Opening a prompt asks LEVI Browser to put it into Claude's box in the chosen Space
//! (`--space <id> --prompt <id>`; the text itself is never passed on the command line).
//! Without LEVI Browser the page copies the prompt and Claude opens in the default browser.
//! Nothing here ever sends a prompt: that stays the person's own click.

use crate::{ecosystem, levi_os};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
    process::Command,
    sync::Mutex,
    thread,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::AppHandle;
use tauri_plugin_notification::NotificationExt;
use uuid::Uuid;

const FILE: &str = "prompts.json";
const LOCK: &str = "prompts.lock";
const STALE_LOCK: Duration = Duration::from_secs(8);
const MAX_PROMPTS: usize = 200;
const MAX_TEXT: usize = 20_000;
const KEPT_SENT: usize = 20;
const NEW_CHAT: &str = "https://claude.ai/new";
/// LEVI Browser clears a limit within half a minute of its end. One that is still there
/// after this long means the Browser is closed, so Command Center says it instead.
const BROWSER_CLOSED_AFTER: u64 = 90;

/// One change at a time inside this app; the lock file covers the other app.
static CHANGES: Mutex<()> = Mutex::new(());

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Prompt {
    pub id: String,
    pub text: String,
    #[serde(default)]
    pub space_id: Option<String>,
    #[serde(default)]
    pub state: String,
    #[serde(default)]
    pub created_at_unix: u64,
    #[serde(default)]
    pub changed_at_unix: u64,
}

#[derive(Serialize, Deserialize)]
struct PromptFile {
    schema: u32,
    prompts: Vec<Prompt>,
}

enum ReadError {
    Damaged,
    Other(String),
}

impl From<ReadError> for String {
    fn from(error: ReadError) -> Self {
        match error {
            ReadError::Damaged => "The list of prompts is damaged.".into(),
            ReadError::Other(message) => message,
        }
    }
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .unwrap_or_default()
}

fn valid_id(id: &str) -> bool {
    (8..=64).contains(&id.len())
        && id
            .chars()
            .all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '-')
}

fn read(dir: &Path) -> Result<Vec<Prompt>, ReadError> {
    let text = match fs::read_to_string(dir.join(FILE)) {
        Ok(text) => text,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        Err(_) => {
            return Err(ReadError::Other(
                "The list of prompts could not be read. Try again.".into(),
            ))
        }
    };
    let value: serde_json::Value = serde_json::from_str(&text).map_err(|_| ReadError::Damaged)?;
    let rows = value.get("prompts").and_then(|rows| rows.as_array());
    let (Some(1), Some(rows)) = (value.get("schema").and_then(|schema| schema.as_u64()), rows)
    else {
        return Err(ReadError::Other(
            "The list of prompts was made by a newer LEVI app. Update LEVI Command Center.".into(),
        ));
    };
    Ok(rows
        .iter()
        .filter_map(|row| serde_json::from_value::<Prompt>(row.clone()).ok())
        .filter(|row| valid_id(&row.id) && !row.text.trim().is_empty())
        .map(|mut row| {
            row.space_id = row.space_id.filter(|id| ecosystem::valid_space_id(id));
            if !["waiting", "opened", "sent"].contains(&row.state.as_str()) {
                row.state = "waiting".into();
            }
            row
        })
        .collect())
}

/// Holds `prompts.lock` while a change is made. A lock left by a crash is ignored.
struct FileLock(PathBuf);

impl FileLock {
    fn take(dir: &Path) -> Result<Self, String> {
        fs::create_dir_all(dir).map_err(|error| error.to_string())?;
        let file = dir.join(LOCK);
        for _ in 0..60 {
            if fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&file)
                .is_ok()
            {
                return Ok(Self(file));
            }
            let age = fs::metadata(&file)
                .and_then(|info| info.modified())
                .ok()
                .and_then(|at| at.elapsed().ok())
                .unwrap_or_default();
            if age > STALE_LOCK {
                let _ = fs::remove_file(&file);
            } else {
                thread::sleep(Duration::from_millis(40));
            }
        }
        Err("The list of prompts is in use. Try again.".into())
    }
}

impl Drop for FileLock {
    fn drop(&mut self) {
        for _ in 0..5 {
            match fs::remove_file(&self.0) {
                Err(error) if error.kind() != ErrorKind::NotFound => {
                    thread::sleep(Duration::from_millis(40))
                }
                _ => return,
            }
        }
    }
}

/// Replaces a shared file in one step. The other app or antivirus may hold it for a moment.
fn replace(target: &Path, body: &[u8]) -> Result<(), String> {
    let temporary = target.with_extension(format!("json.{}.tmp", std::process::id()));
    fs::write(&temporary, body).map_err(|error| error.to_string())?;
    let mut last = String::new();
    for attempt in 0..7 {
        match fs::rename(&temporary, target) {
            Ok(()) => return Ok(()),
            Err(error) => last = error.to_string(),
        }
        thread::sleep(Duration::from_millis(25 << attempt));
    }
    let _ = fs::remove_file(&temporary);
    Err(format!("The list of prompts could not be saved: {last}"))
}

fn change(
    dir: &Path,
    edit: impl FnOnce(&mut Vec<Prompt>) -> Result<(), String>,
) -> Result<Vec<Prompt>, String> {
    let _one = CHANGES.lock().unwrap_or_else(|held| held.into_inner());
    let _lock = FileLock::take(dir)?;
    let mut rows = match read(dir) {
        Ok(rows) => rows,
        Err(ReadError::Damaged) => {
            // Nothing is thrown away: the damaged file stays beside the new one.
            fs::rename(
                dir.join(FILE),
                dir.join(format!("prompts.damaged-{}.json", now())),
            )
            .map_err(|error| error.to_string())?;
            Vec::new()
        }
        Err(other) => return Err(other.into()),
    };
    edit(&mut rows)?;
    let mut sent: Vec<(u64, String)> = rows
        .iter()
        .filter(|row| row.state == "sent")
        .map(|row| (row.changed_at_unix, row.id.clone()))
        .collect();
    sent.sort_by(|a, b| b.0.cmp(&a.0));
    let dropped: Vec<String> = sent.into_iter().skip(KEPT_SENT).map(|(_, id)| id).collect();
    rows.retain(|row| !dropped.contains(&row.id));
    let file = PromptFile {
        schema: 1,
        prompts: rows,
    };
    let body = serde_json::to_vec_pretty(&file).map_err(|error| error.to_string())?;
    replace(&dir.join(FILE), &body)?;
    Ok(file.prompts)
}

fn clean_text(raw: &str) -> Result<String, String> {
    let text: String = raw
        .replace("\r\n", "\n")
        .replace('\r', "\n")
        .chars()
        .filter(|ch| !ch.is_control() || matches!(ch, '\n' | '\t'))
        .collect();
    let text = text.trim().to_owned();
    if text.is_empty() {
        return Err("Write the prompt first.".into());
    }
    if text.encode_utf16().count() > MAX_TEXT {
        return Err("A prompt can have 20,000 characters at most.".into());
    }
    Ok(text)
}

#[derive(Debug, Deserialize)]
#[serde(
    tag = "action",
    rename_all = "kebab-case",
    rename_all_fields = "camelCase"
)]
pub enum Change {
    Add {
        text: String,
        space_id: Option<String>,
    },
    Edit {
        id: String,
        text: String,
        space_id: Option<String>,
    },
    Remove {
        id: String,
    },
    Move {
        id: String,
        up: bool,
    },
    /// Marks a prompt as waiting, opened or sent.
    State {
        id: String,
        state: String,
    },
    ClearSent,
}

fn apply(rows: &mut Vec<Prompt>, change: Change) -> Result<(), String> {
    const GONE: &str = "That prompt is no longer in the list.";
    let space = |id: Option<String>| id.filter(|id| ecosystem::valid_space_id(id));
    match change {
        Change::Add { text, space_id } => {
            if rows.iter().filter(|row| row.state != "sent").count() >= MAX_PROMPTS {
                return Err(format!(
                    "The list holds {MAX_PROMPTS} prompts. Delete some first."
                ));
            }
            rows.push(Prompt {
                id: Uuid::new_v4().to_string(),
                text: clean_text(&text)?,
                space_id: space(space_id),
                state: "waiting".into(),
                created_at_unix: now(),
                changed_at_unix: now(),
            });
        }
        Change::Edit { id, text, space_id } => {
            let row = rows.iter_mut().find(|row| row.id == id).ok_or(GONE)?;
            row.text = clean_text(&text)?;
            row.space_id = space(space_id);
            row.changed_at_unix = now();
        }
        Change::Remove { id } => rows.retain(|row| row.id != id),
        Change::Move { id, up } => {
            let open: Vec<usize> = (0..rows.len())
                .filter(|at| rows[*at].state != "sent")
                .collect();
            let at = open.iter().position(|at| rows[*at].id == id).ok_or(GONE)?;
            let to = if up { at.checked_sub(1) } else { Some(at + 1) };
            if let Some(to) = to.and_then(|to| open.get(to)) {
                rows.swap(open[at], *to);
            }
        }
        Change::State { id, state } => {
            if !["waiting", "opened", "sent"].contains(&state.as_str()) {
                return Err("Unknown state.".into());
            }
            let row = rows.iter_mut().find(|row| row.id == id).ok_or(GONE)?;
            row.state = state;
            row.changed_at_unix = now();
        }
        Change::ClearSent => rows.retain(|row| row.state != "sent"),
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PromptBoard {
    prompts: Vec<Prompt>,
    problem: Option<String>,
    browser: ecosystem::BrowserStatus,
    limits: Vec<levi_os::UsageSignal>,
    usage: Vec<levi_os::SpaceUsage>,
}

fn board(dir: &Path) -> PromptBoard {
    let (prompts, problem) = match read(dir) {
        Ok(rows) => (rows, None),
        Err(error) => (Vec::new(), Some(error.into())),
    };
    let (limits, usage) = levi_os::read_limits(dir, now());
    PromptBoard {
        prompts,
        problem,
        browser: ecosystem::browser_status(dir),
        limits,
        usage,
    }
}

#[tauri::command]
pub async fn get_prompts(app: AppHandle) -> Result<PromptBoard, String> {
    Ok(board(&ecosystem::ecosystem_dir(&app)?))
}

#[tauri::command]
pub async fn change_prompts(app: AppHandle, input: Change) -> Result<PromptBoard, String> {
    let dir = ecosystem::ecosystem_dir(&app)?;
    change(&dir, |rows| apply(rows, input))?;
    Ok(board(&dir))
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "kebab-case")]
pub enum OpenedWith {
    LeviBrowser,
    DefaultBrowser,
}

/// Opens Claude for a prompt: in LEVI Browser when a Space is given, otherwise in the
/// default browser. In the second case the page has already copied the prompt.
#[tauri::command]
pub async fn open_prompt(
    app: AppHandle,
    id: String,
    space_id: Option<String>,
) -> Result<OpenedWith, String> {
    let dir = ecosystem::ecosystem_dir(&app)?;
    let rows = read(&dir).map_err(String::from)?;
    if !rows.iter().any(|row| row.id == id) {
        return Err("That prompt is no longer in the list.".into());
    }
    if let Some(space_id) = space_id {
        let (executable, space) = ecosystem::browser_for_space(&dir, &space_id)?;
        Command::new(executable)
            .args(["--space", space.id.as_str(), "--prompt", id.as_str()])
            .spawn()
            .map_err(|error| format!("Could not start LEVI Browser: {error}"))?;
        return Ok(OpenedWith::LeviBrowser);
    }
    open_new_chat()?;
    change(&dir, |rows| {
        apply(
            rows,
            Change::State {
                id,
                state: "opened".into(),
            },
        )
    })?;
    Ok(OpenedWith::DefaultBrowser)
}

/// Only ever this one address.
fn open_new_chat() -> Result<(), String> {
    open_chat(NEW_CHAT)
}

#[tauri::command]
pub fn open_provider(provider: String) -> Result<(), String> {
    let url = match provider.as_str() {
        "ChatGPT" => "https://chatgpt.com/",
        "Gemini" => "https://gemini.google.com/app",
        "Copilot" => "https://copilot.microsoft.com/",
        "Perplexity" => "https://www.perplexity.ai/",
        "Grok" => "https://grok.com/",
        "DeepSeek" => "https://chat.deepseek.com/",
        "Mistral" => "https://chat.mistral.ai/",
        _ => return Err("Unsupported provider".into()),
    };
    open_chat(url)
}

fn open_chat(url: &'static str) -> Result<(), String> {
    #[cfg(windows)]
    let mut command = {
        let mut command = Command::new("rundll32.exe");
        command.args(["url.dll,FileProtocolHandler", url]);
        command
    };
    #[cfg(target_os = "macos")]
    let mut command = {
        let mut command = Command::new("open");
        command.arg(url);
        command
    };
    #[cfg(not(any(windows, target_os = "macos")))]
    let mut command = {
        let mut command = Command::new("xdg-open");
        command.arg(url);
        command
    };
    command
        .spawn()
        .map(|_| ())
        .map_err(|error| format!("Could not open the default browser: {error}"))
}

/// Says when a Claude limit is over while LEVI Browser is closed. While it is open, the
/// Browser says it and clears the limit itself.
pub fn spawn_limit_watch(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(30)).await;
            let Ok(dir) = ecosystem::ecosystem_dir(&app) else {
                continue;
            };
            let over = match levi_os::take_finished_limits(&dir, now(), BROWSER_CLOSED_AFTER) {
                Ok(over) => over,
                Err(error) => {
                    log::warn!("Could not update the usage limits: {error}");
                    continue;
                }
            };
            if over.is_empty() {
                continue;
            }
            let rows = read(&dir).unwrap_or_default();
            for signal in over {
                let waiting = rows
                    .iter()
                    .filter(|row| {
                        row.state == "waiting"
                            && row
                                .space_id
                                .as_deref()
                                .is_none_or(|id| id == signal.space_id)
                    })
                    .count();
                let body = match waiting {
                    0 => "The limit is over.".to_owned(),
                    1 => "1 prompt waits. Open Prompts to continue.".to_owned(),
                    many => format!("{many} prompts wait. Open Prompts to continue."),
                };
                if let Err(error) = app
                    .notification()
                    .builder()
                    .title(format!("Claude is ready again in {}", signal.space_name))
                    .body(body)
                    .show()
                {
                    log::warn!("Could not show that a limit is over: {error}");
                }
            }
        }
    });
}

pub(crate) fn replace_shared(target: &Path, body: &[u8]) -> Result<(), String> {
    replace(target, body)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn add(text: &str, space: Option<&str>) -> Change {
        Change::Add {
            text: text.into(),
            space_id: space.map(Into::into),
        }
    }

    #[test]
    fn keeps_order_space_and_state() {
        let dir = tempfile::tempdir().unwrap();
        let dir = dir.path();
        change(dir, |rows| {
            apply(rows, add(" First \r\nline ", Some("alpha")))
        })
        .unwrap();
        change(dir, |rows| apply(rows, add("Second", Some("../bad")))).unwrap();
        let rows = change(dir, |rows| apply(rows, add("Third", None))).unwrap();
        assert_eq!(rows[0].text, "First \nline");
        assert_eq!(rows[0].space_id.as_deref(), Some("alpha"));
        assert_eq!(rows[1].space_id, None);
        let ids: Vec<String> = rows.iter().map(|row| row.id.clone()).collect();

        let moved = |id: &str, up| Change::Move { id: id.into(), up };
        let rows = change(dir, |rows| apply(rows, moved(&ids[2], true))).unwrap();
        assert_eq!(rows[1].id, ids[2]);
        // At the ends nothing moves.
        let rows = change(dir, |rows| apply(rows, moved(&ids[0], true))).unwrap();
        assert_eq!(rows[0].id, ids[0]);
        let sent = Change::State {
            id: ids[0].clone(),
            state: "sent".into(),
        };
        change(dir, |rows| apply(rows, sent)).unwrap();
        let rows = change(dir, |rows| apply(rows, Change::ClearSent)).unwrap();
        assert_eq!(rows.len(), 2);
        assert!(change(dir, |rows| apply(rows, add("  ", None))).is_err());
        assert!(change(dir, |rows| apply(rows, moved("gone-gone", true))).is_err());
        assert!(!dir.join(LOCK).exists());
    }

    #[test]
    fn reads_what_the_browser_writes() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(FILE), r#"{"schema":1,"prompts":[
            {"id":"6f1c9d1e-0000-4000-8000-000000000001","text":"Hi","spaceId":null,"state":"waiting","createdAtUnix":1,"changedAtUnix":1},
            {"id":"BAD","text":"x"},{"id":"6f1c9d1e-0000-4000-8000-000000000002","text":"Short"}]}"#).unwrap();
        let rows = read(dir.path()).ok().unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[1].state, "waiting");
    }

    #[test]
    fn many_writers_lose_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().to_path_buf();
        let all: Vec<_> = (0..12)
            .map(|n| {
                let path = path.clone();
                thread::spawn(move || {
                    change(&path, |rows| apply(rows, add(&format!("Prompt {n}"), None))).unwrap()
                })
            })
            .collect();
        for one in all {
            one.join().unwrap();
        }
        assert_eq!(read(&path).ok().unwrap().len(), 12);
    }

    #[test]
    fn a_damaged_list_is_kept_and_a_newer_one_is_left_alone() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join(FILE), "{\"schema\":1,\"prom").unwrap();
        assert_eq!(
            change(dir.path(), |rows| apply(rows, add("Fresh", None)))
                .unwrap()
                .len(),
            1
        );
        assert!(fs::read_dir(dir.path()).unwrap().any(|entry| entry
            .unwrap()
            .file_name()
            .to_string_lossy()
            .starts_with("prompts.damaged-")));
        let newer = r#"{"schema":2,"prompts":[]}"#;
        fs::write(dir.path().join(FILE), newer).unwrap();
        assert!(change(dir.path(), |rows| apply(rows, add("x", None))).is_err());
        assert_eq!(fs::read_to_string(dir.path().join(FILE)).unwrap(), newer);
    }
}
