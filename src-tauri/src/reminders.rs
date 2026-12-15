use crate::db::database;
use serde::Deserialize;
use sqlx::{SqlitePool, Transaction};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, State};
use tauri_plugin_notification::NotificationExt;
use uuid::Uuid;

#[derive(Default)]
pub struct ReminderSchedulerState(AtomicBool);

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReminderInput {
    id: String,
    title: String,
    body: String,
    kind: String,
    due_at: String,
    account_id: Option<String>,
    project_id: Option<String>,
    task_id: Option<String>,
    /// For kind 'recurring': daily, weekdays, weekly or monthly.
    #[serde(default)]
    recurrence_rule: Option<String>,
}

const RECURRENCE_RULES: [&str; 4] = ["daily", "weekdays", "weekly", "monthly"];

/// One step forward for a repeating reminder. Weekdays are judged in local time,
/// so a Friday-evening reminder moves to Monday rather than Saturday.
const NEXT_OCCURRENCE: &str = "SELECT CASE ?2 \
    WHEN 'daily' THEN datetime(?1,'+1 day') \
    WHEN 'weekly' THEN datetime(?1,'+7 days') \
    WHEN 'monthly' THEN datetime(?1,'+1 month') \
    WHEN 'weekdays' THEN datetime(?1, CASE strftime('%w',?1,'localtime') WHEN '5' THEN '+3 days' WHEN '6' THEN '+2 days' ELSE '+1 day' END) \
    END";

/// Moves a repeating reminder to its next time after now (skipping any missed ones)
/// and clears its delivery state, so it is delivered again then. Returns the new time.
async fn advance_recurring(
    conn: &mut sqlx::SqliteConnection,
    id: &str,
) -> Result<Option<String>, String> {
    let row: Option<(String, Option<String>)> = sqlx::query_as(
        "SELECT due_at,recurrence_rule FROM reminders WHERE id=? AND kind='recurring'",
    )
    .bind(id)
    .fetch_optional(&mut *conn)
    .await
    .map_err(db_error)?;
    let Some((mut due, Some(rule))) = row else {
        return Ok(None);
    };
    if rule != "monthly" {
        // Jump over whole missed weeks at once; this keeps the weekday and clock time.
        due = sqlx::query_scalar(
            "SELECT datetime(?1, '+' || (7 * max(0, CAST((julianday('now') - julianday(?1)) / 7 AS INTEGER))) || ' days')",
        )
        .bind(&due)
        .fetch_one(&mut *conn)
        .await
        .map_err(db_error)?;
    }
    for _ in 0..2000 {
        let next: Option<String> = sqlx::query_scalar(NEXT_OCCURRENCE)
            .bind(&due)
            .bind(&rule)
            .fetch_one(&mut *conn)
            .await
            .map_err(db_error)?;
        let Some(next) = next else {
            return Err("This reminder has an unknown repeat rule.".into());
        };
        due = next;
        let future: i64 = sqlx::query_scalar("SELECT julianday(?) > julianday('now')")
            .bind(&due)
            .fetch_one(&mut *conn)
            .await
            .map_err(db_error)?;
        if future == 1 {
            break;
        }
    }
    sqlx::query("UPDATE reminders SET due_at=?,status='pending',snoozed_until=NULL,delivered_at=NULL,delivery_claimed_at=NULL,delivery_retry_at=NULL,last_delivery_error=NULL WHERE id=?")
        .bind(&due).bind(id).execute(&mut *conn).await.map_err(db_error)?;
    Ok(Some(due))
}

#[derive(Debug, sqlx::FromRow)]
struct DueReminder {
    id: String,
    title: String,
    body: String,
}

#[tauri::command]
pub async fn save_reminder(app: AppHandle, reminder: ReminderInput) -> Result<(), String> {
    let pool = database(&app).await?;
    save_reminder_transaction(&pool, &reminder).await
}

#[cfg(test)]
pub async fn create_ai_reminder_in_pool(
    pool: &SqlitePool,
    id: String,
    title: String,
    body: String,
    due_at: String,
    project_id: Option<String>,
    task_id: Option<String>,
) -> Result<String, String> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(db_error)?;
    let id =
        create_ai_reminder_in_transaction(&mut tx, id, title, body, due_at, project_id, task_id)
            .await?;
    tx.commit().await.map_err(db_error)?;
    Ok(id)
}

pub async fn create_ai_reminder_in_transaction(
    tx: &mut Transaction<'_, sqlx::Sqlite>,
    id: String,
    title: String,
    body: String,
    due_at: String,
    project_id: Option<String>,
    task_id: Option<String>,
) -> Result<String, String> {
    let existing: Option<(String, String, String, Option<String>, Option<String>)> =
        sqlx::query_as("SELECT title,body,due_at,project_id,task_id FROM reminders WHERE id=?")
            .bind(&id)
            .fetch_optional(&mut **tx)
            .await
            .map_err(db_error)?;
    if let Some((old_title, old_body, old_due, old_project, old_task)) = existing {
        let normalized_due: Option<String> = sqlx::query_scalar("SELECT datetime(?)")
            .bind(due_at.trim())
            .fetch_one(&mut **tx)
            .await
            .map_err(db_error)?;
        if old_title == title.trim()
            && old_body == body.trim()
            && Some(old_due) == normalized_due
            && old_project == project_id
            && old_task == task_id
        {
            return Ok(id);
        }
        return Err(
            "The approved reminder action ID already belongs to a different reminder.".into(),
        );
    }
    let reminder = ReminderInput {
        id: id.clone(),
        title: title.clone(),
        body: body.clone(),
        kind: "one_time".into(),
        due_at: due_at.clone(),
        account_id: None,
        project_id: project_id.clone(),
        task_id: task_id.clone(),
        recurrence_rule: None,
    };
    save_reminder_in_transaction(tx, &reminder).await?;
    Ok(id)
}

#[tauri::command]
pub async fn update_reminder_state(
    app: AppHandle,
    reminder_id: String,
    action: String,
    snooze_until: Option<String>,
) -> Result<(), String> {
    let pool = database(&app).await?;
    update_reminder_state_transaction(&pool, &reminder_id, &action, snooze_until.as_deref()).await
}

#[tauri::command]
pub async fn set_reminder_notifications_enabled(
    app: AppHandle,
    enabled: bool,
) -> Result<(), String> {
    let pool = database(&app).await?;
    sqlx::query("INSERT INTO settings(key,value) VALUES('reminder_notifications_enabled',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=datetime('now')")
        .bind(if enabled { "true" } else { "false" })
        .execute(&pool).await.map_err(db_error)?;
    Ok(())
}

#[tauri::command]
pub async fn get_reminder_notifications_enabled(app: AppHandle) -> Result<bool, String> {
    let pool = database(&app).await?;
    let enabled: Option<String> =
        sqlx::query_scalar("SELECT value FROM settings WHERE key='reminder_notifications_enabled'")
            .fetch_optional(&pool)
            .await
            .map_err(db_error)?;
    Ok(enabled.as_deref() == Some("true"))
}

#[tauri::command]
pub async fn start_reminder_scheduler(
    app: AppHandle,
    state: State<'_, ReminderSchedulerState>,
) -> Result<(), String> {
    spawn_scheduler(app, &state);
    Ok(())
}

/// Starts the 30-second reminder loop once per process. Called at startup from Rust,
/// so reminders keep firing while the window is hidden in the tray.
pub fn spawn_scheduler(app: AppHandle, state: &ReminderSchedulerState) {
    if state
        .0
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return;
    }
    tauri::async_runtime::spawn(async move {
        // Give the SQL plugin time to open and migrate the database first.
        tokio::time::sleep(std::time::Duration::from_secs(5)).await;
        loop {
            if let Err(error) = deliver_due_reminders(&app).await {
                log::error!("Reminder scheduler check failed: {error}");
            }
            tokio::time::sleep(std::time::Duration::from_secs(30)).await;
        }
    });
}

async fn save_reminder_transaction(
    pool: &SqlitePool,
    reminder: &ReminderInput,
) -> Result<(), String> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(db_error)?;
    save_reminder_in_transaction(&mut tx, reminder).await?;
    tx.commit().await.map_err(db_error)
}

async fn save_reminder_in_transaction(
    tx: &mut Transaction<'_, sqlx::Sqlite>,
    reminder: &ReminderInput,
) -> Result<(), String> {
    let title = reminder.title.trim();
    if title.is_empty() || title.chars().count() > 120 {
        return Err("Reminder title must contain 1–120 characters.".into());
    }
    if reminder.body.chars().count() > 4000 {
        return Err("Reminder details must be 4,000 characters or fewer.".into());
    }
    if !matches!(
        reminder.kind.as_str(),
        "one_time" | "deadline" | "check_in" | "recurring"
    ) {
        return Err("Choose a supported reminder type.".into());
    }
    let rule = nonempty(reminder.recurrence_rule.as_deref());
    match (reminder.kind.as_str(), rule) {
        ("recurring", Some(rule)) if RECURRENCE_RULES.contains(&rule) => {}
        ("recurring", _) => {
            return Err(
                "Choose how often this reminder repeats: daily, weekdays, weekly or monthly."
                    .into(),
            )
        }
        (_, Some(_)) => return Err("Only repeating reminders take a repeat rule.".into()),
        _ => {}
    }
    let valid_due: Option<String> = sqlx::query_scalar("SELECT datetime(?)")
        .bind(reminder.due_at.trim())
        .fetch_one(&mut **tx)
        .await
        .map_err(db_error)?;
    if valid_due.is_none() {
        return Err("Enter a valid reminder date and time.".into());
    }
    validate_link(tx, "accounts", reminder.account_id.as_deref()).await?;
    validate_link(tx, "projects", reminder.project_id.as_deref()).await?;
    validate_link(tx, "tasks", reminder.task_id.as_deref()).await?;
    if reminder.id.trim().is_empty() {
        return Err("Reminder identifier is required.".into());
    }
    sqlx::query("INSERT INTO reminders(id,title,body,kind,due_at,recurrence_rule,account_id,project_id,task_id) VALUES(?,?,?,?,?,?,?,?,?)")
        .bind(reminder.id.trim()).bind(title).bind(reminder.body.trim()).bind(&reminder.kind)
        .bind(valid_due).bind(rule).bind(nonempty(reminder.account_id.as_deref()))
        .bind(nonempty(reminder.project_id.as_deref())).bind(nonempty(reminder.task_id.as_deref()))
        .execute(&mut **tx).await.map_err(db_error)?;
    insert_activity(
        tx,
        "reminder_created",
        &format!("Created reminder: {title}"),
        nonempty(reminder.account_id.as_deref()),
        nonempty(reminder.project_id.as_deref()),
        nonempty(reminder.task_id.as_deref()),
    )
    .await?;
    Ok(())
}

async fn validate_link(
    tx: &mut Transaction<'_, sqlx::Sqlite>,
    table: &str,
    id: Option<&str>,
) -> Result<(), String> {
    let Some(id) = nonempty(id) else {
        return Ok(());
    };
    let (table, filter) = match table {
        "accounts" => ("accounts", "archived_at IS NULL"),
        "projects" => ("projects", "archived_at IS NULL"),
        "tasks" => ("tasks", "archived_at IS NULL"),
        _ => return Err("Invalid reminder link type.".into()),
    };
    let query = format!("SELECT 1 FROM {table} WHERE id=? AND {filter}");
    let exists: Option<i64> = sqlx::query_scalar(&query)
        .bind(id)
        .fetch_optional(&mut **tx)
        .await
        .map_err(db_error)?;
    if exists.is_none() {
        return Err(format!(
            "The linked {table} record is missing or archived. Refresh the form and try again."
        ));
    }
    Ok(())
}

async fn update_reminder_state_transaction(
    pool: &SqlitePool,
    reminder_id: &str,
    action: &str,
    snooze_until: Option<&str>,
) -> Result<(), String> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(db_error)?;
    let row: Option<(String, Option<String>, Option<String>, Option<String>)> = sqlx::query_as(
        "SELECT title,account_id,project_id,task_id FROM reminders WHERE id=? AND status IN ('pending','snoozed')",
    )
    .bind(reminder_id).fetch_optional(&mut *tx).await.map_err(db_error)?;
    let Some((title, account_id, project_id, task_id)) = row else {
        return Err("This reminder is no longer pending.".into());
    };
    if action == "complete" {
        if let Some(next) = advance_recurring(&mut tx, reminder_id).await? {
            insert_activity(
                &mut tx,
                "reminder_completed",
                &format!("Done for now: {title}. Next reminder at {next} UTC"),
                account_id.as_deref(),
                project_id.as_deref(),
                task_id.as_deref(),
            )
            .await?;
            return tx.commit().await.map_err(db_error);
        }
    }
    let (sql, detail) = match action {
        "complete" => ("UPDATE reminders SET status='completed',completed_at=datetime('now'),delivery_claimed_at=NULL WHERE id=? AND status IN ('pending','snoozed')", "Completed"),
        "cancel" => ("UPDATE reminders SET status='cancelled',delivery_claimed_at=NULL WHERE id=? AND status IN ('pending','snoozed')", "Cancelled"),
        "snooze" => {
            let Some(until) = nonempty(snooze_until) else { return Err("Choose when to show this reminder again.".into()); };
            let valid: Option<i64> = sqlx::query_scalar("SELECT CASE WHEN datetime(?) IS NOT NULL AND julianday(?) > julianday('now') AND julianday(?) <= julianday('now','+30 days') THEN 1 ELSE NULL END")
                .bind(until).bind(until).bind(until).fetch_one(&mut *tx).await.map_err(db_error)?;
            if valid.is_none() { return Err("Snooze time must be in the future and within 30 days.".into()); }
            sqlx::query("UPDATE reminders SET status='snoozed',snoozed_until=datetime(?),delivered_at=NULL,delivery_claimed_at=NULL,delivery_retry_at=NULL,last_delivery_error=NULL WHERE id=? AND status IN ('pending','snoozed')")
                .bind(until).bind(reminder_id).execute(&mut *tx).await.map_err(db_error)?;
            insert_activity(&mut tx,"reminder_snoozed",&format!("Snoozed reminder: {title}"),account_id.as_deref(),project_id.as_deref(),task_id.as_deref()).await?;
            tx.commit().await.map_err(db_error)?;
            return Ok(());
        }
        _ => return Err("Choose complete, cancel or snooze.".into()),
    };
    sqlx::query(sql)
        .bind(reminder_id)
        .execute(&mut *tx)
        .await
        .map_err(db_error)?;
    insert_activity(
        &mut tx,
        if action == "complete" {
            "reminder_completed"
        } else {
            "reminder_cancelled"
        },
        &format!("{detail} reminder: {title}"),
        account_id.as_deref(),
        project_id.as_deref(),
        task_id.as_deref(),
    )
    .await?;
    tx.commit().await.map_err(db_error)
}

async fn deliver_due_reminders(app: &AppHandle) -> Result<(), String> {
    if !get_reminder_notifications_enabled(app.clone()).await? {
        return Ok(());
    }
    let pool = database(app).await?;
    let reminders = claim_due_reminders(&pool).await?;
    for reminder in reminders {
        let notification_id = stable_notification_id(&reminder.id);
        match app
            .notification()
            .builder()
            .id(notification_id)
            .title(&reminder.title)
            .body(&reminder.body)
            .show()
        {
            Ok(_) => mark_delivered(&pool, &reminder.id).await?,
            Err(error) => mark_delivery_failed(&pool, &reminder.id, &error.to_string()).await?,
        }
    }
    Ok(())
}

async fn claim_due_reminders(pool: &SqlitePool) -> Result<Vec<DueReminder>, String> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(db_error)?;
    let due: Vec<DueReminder> = sqlx::query_as("SELECT id,title,body FROM reminders WHERE status IN ('pending','snoozed') AND delivered_at IS NULL AND (delivery_retry_at IS NULL OR delivery_retry_at<=datetime('now')) AND (delivery_claimed_at IS NULL OR delivery_claimed_at<=datetime('now','-10 minutes')) AND ((status='pending' AND due_at<=datetime('now')) OR (status='snoozed' AND snoozed_until<=datetime('now'))) ORDER BY CASE kind WHEN 'deadline' THEN 0 WHEN 'check_in' THEN 1 ELSE 2 END,due_at,created_at LIMIT 20")
        .fetch_all(&mut *tx).await.map_err(db_error)?;
    for reminder in &due {
        sqlx::query("UPDATE reminders SET delivery_claimed_at=datetime('now'),delivery_attempts=delivery_attempts+1 WHERE id=? AND delivered_at IS NULL")
            .bind(&reminder.id).execute(&mut *tx).await.map_err(db_error)?;
    }
    tx.commit().await.map_err(db_error)?;
    Ok(due)
}

async fn mark_delivered(pool: &SqlitePool, id: &str) -> Result<(), String> {
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(db_error)?;
    let claimed: Option<i64> = sqlx::query_scalar("SELECT 1 FROM reminders WHERE id=? AND delivery_claimed_at IS NOT NULL AND status IN ('pending','snoozed')")
        .bind(id).fetch_optional(&mut *tx).await.map_err(db_error)?;
    if claimed.is_some() && advance_recurring(&mut tx, id).await?.is_some() {
        return tx.commit().await.map_err(db_error);
    }
    tx.commit().await.map_err(db_error)?;
    sqlx::query("UPDATE reminders SET status='pending',snoozed_until=NULL,delivered_at=datetime('now'),delivery_claimed_at=NULL,delivery_retry_at=NULL,last_delivery_error=NULL WHERE id=? AND delivery_claimed_at IS NOT NULL AND status IN ('pending','snoozed')")
        .bind(id).execute(pool).await.map_err(db_error)?;
    Ok(())
}

async fn mark_delivery_failed(pool: &SqlitePool, id: &str, error: &str) -> Result<(), String> {
    let detail = error.chars().take(1000).collect::<String>();
    sqlx::query("UPDATE reminders SET delivery_claimed_at=NULL,delivery_retry_at=datetime('now','+5 minutes'),last_delivery_error=? WHERE id=? AND delivery_claimed_at IS NOT NULL AND status IN ('pending','snoozed')")
        .bind(detail).bind(id).execute(pool).await.map_err(db_error)?;
    Ok(())
}

fn stable_notification_id(id: &str) -> i32 {
    use std::hash::{Hash, Hasher};
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    id.hash(&mut hasher);
    ((hasher.finish() & 0x7fff_ffff).max(1)) as i32
}

async fn insert_activity(
    tx: &mut Transaction<'_, sqlx::Sqlite>,
    kind: &str,
    description: &str,
    account_id: Option<&str>,
    project_id: Option<&str>,
    task_id: Option<&str>,
) -> Result<(), String> {
    sqlx::query("INSERT INTO activity_logs(id,activity_type,description,source,account_id,project_id,task_id) VALUES(?,?,?,'manual',?,?,?)")
        .bind(Uuid::new_v4().to_string()).bind(kind).bind(description).bind(account_id).bind(project_id).bind(task_id)
        .execute(&mut **tx).await.map_err(db_error)?;
    Ok(())
}

fn nonempty(value: Option<&str>) -> Option<&str> {
    value.map(str::trim).filter(|value| !value.is_empty())
}

fn db_error(error: sqlx::Error) -> String {
    format!("Database operation failed: {error}")
}

#[cfg(test)]
mod tests {
    use super::*;
    use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};

    async fn pool(path: &std::path::Path) -> SqlitePool {
        let pool = SqlitePoolOptions::new()
            .max_connections(4)
            .connect_with(
                SqliteConnectOptions::new()
                    .filename(path)
                    .create_if_missing(true)
                    .foreign_keys(true),
            )
            .await
            .unwrap();
        sqlx::raw_sql(include_str!("../migrations/001_initial.sql"))
            .execute(&pool)
            .await
            .unwrap();
        sqlx::raw_sql(include_str!("../migrations/002_browser_registry.sql"))
            .execute(&pool)
            .await
            .unwrap();
        sqlx::raw_sql(include_str!("../migrations/003_workforce_checkpoints.sql"))
            .execute(&pool)
            .await
            .unwrap();
        sqlx::raw_sql(include_str!(
            "../migrations/004_task_queue_dependencies_and_claims.sql"
        ))
        .execute(&pool)
        .await
        .unwrap();
        sqlx::raw_sql(include_str!("../migrations/005_task_file_releases.sql"))
            .execute(&pool)
            .await
            .unwrap();
        sqlx::raw_sql(include_str!("../migrations/006_reminder_delivery.sql"))
            .execute(&pool)
            .await
            .unwrap();
        pool
    }

    fn reminder(id: &str) -> ReminderInput {
        ReminderInput {
            id: id.into(),
            title: "Review deliverable".into(),
            body: "Check the project output".into(),
            kind: "one_time".into(),
            due_at: "2020-01-01T10:00:00Z".into(),
            account_id: None,
            project_id: None,
            task_id: None,
            recurrence_rule: None,
        }
    }

    fn repeating(id: &str, rule: &str, due: &str) -> ReminderInput {
        ReminderInput {
            kind: "recurring".into(),
            recurrence_rule: Some(rule.into()),
            due_at: due.into(),
            ..reminder(id)
        }
    }

    #[tokio::test]
    async fn repeating_reminder_moves_to_its_next_time_after_delivery() {
        let dir = tempfile::tempdir().unwrap();
        let db = pool(&dir.path().join("repeat.db")).await;
        save_reminder_transaction(&db, &repeating("d1", "daily", "2020-01-01T10:00:00Z"))
            .await
            .unwrap();
        assert_eq!(claim_due_reminders(&db).await.unwrap().len(), 1);
        mark_delivered(&db, "d1").await.unwrap();
        let (due, delivered, status): (String, Option<String>, String) =
            sqlx::query_as("SELECT due_at,delivered_at,status FROM reminders WHERE id='d1'")
                .fetch_one(&db)
                .await
                .unwrap();
        // Missed days are skipped: the next time is in the future, at the same clock time.
        let future: i64 = sqlx::query_scalar("SELECT julianday(?) > julianday('now')")
            .bind(&due)
            .fetch_one(&db)
            .await
            .unwrap();
        assert_eq!(future, 1);
        assert!(due.ends_with("10:00:00"), "{due}");
        assert_eq!(delivered, None);
        assert_eq!(status, "pending");
        assert!(claim_due_reminders(&db).await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn completing_a_repeating_reminder_keeps_the_series_and_cancel_stops_it() {
        let dir = tempfile::tempdir().unwrap();
        let db = pool(&dir.path().join("repeat-done.db")).await;
        save_reminder_transaction(&db, &repeating("w1", "weekly", "2030-01-07T09:00:00Z"))
            .await
            .unwrap();
        update_reminder_state_transaction(&db, "w1", "complete", None)
            .await
            .unwrap();
        let (due, status): (String, String) =
            sqlx::query_as("SELECT due_at,status FROM reminders WHERE id='w1'")
                .fetch_one(&db)
                .await
                .unwrap();
        assert_eq!(due, "2030-01-14 09:00:00");
        assert_eq!(status, "pending");
        update_reminder_state_transaction(&db, "w1", "cancel", None)
            .await
            .unwrap();
        let status: String = sqlx::query_scalar("SELECT status FROM reminders WHERE id='w1'")
            .fetch_one(&db)
            .await
            .unwrap();
        assert_eq!(status, "cancelled");
    }

    #[tokio::test]
    async fn repeat_rules_are_validated() {
        let dir = tempfile::tempdir().unwrap();
        let db = pool(&dir.path().join("repeat-rules.db")).await;
        assert!(
            save_reminder_transaction(&db, &repeating("x1", "hourly", "2030-01-01T09:00:00Z"))
                .await
                .is_err()
        );
        let mut one = reminder("x2");
        one.recurrence_rule = Some("daily".into());
        assert!(save_reminder_transaction(&db, &one).await.is_err());
        let mut monthly = repeating("x3", "monthly", "2030-01-31T09:00:00Z");
        monthly.title = "Pay rent".into();
        save_reminder_transaction(&db, &monthly).await.unwrap();
        update_reminder_state_transaction(&db, "x3", "complete", None)
            .await
            .unwrap();
        let due: String = sqlx::query_scalar("SELECT due_at FROM reminders WHERE id='x3'")
            .fetch_one(&db)
            .await
            .unwrap();
        assert!(
            due.starts_with("2030-03-0") || due.starts_with("2030-02-28"),
            "{due}"
        );
    }

    #[tokio::test]
    async fn approved_ai_reminder_is_idempotent_and_audited_once() {
        let dir = tempfile::tempdir().unwrap();
        let db = pool(&dir.path().join("ai-reminder.db")).await;
        let first = create_ai_reminder_in_pool(
            &db,
            "ai-action-test".into(),
            "Review output".into(),
            "Inspect the saved deliverable".into(),
            "2030-01-02T12:00:00Z".into(),
            None,
            None,
        )
        .await
        .unwrap();
        let replay = create_ai_reminder_in_pool(
            &db,
            "ai-action-test".into(),
            "Review output".into(),
            "Inspect the saved deliverable".into(),
            "2030-01-02T12:00:00Z".into(),
            None,
            None,
        )
        .await
        .unwrap();
        assert_eq!(first, replay);
        assert!(create_ai_reminder_in_pool(
            &db,
            "ai-action-test".into(),
            "Different action".into(),
            "Inspect the saved deliverable".into(),
            "2030-01-02T12:00:00Z".into(),
            None,
            None,
        )
        .await
        .is_err());
        let count: i64 =
            sqlx::query_scalar("SELECT count(*) FROM reminders WHERE id='ai-action-test'")
                .fetch_one(&db)
                .await
                .unwrap();
        let activity: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM activity_logs WHERE activity_type='reminder_created'",
        )
        .fetch_one(&db)
        .await
        .unwrap();
        assert_eq!(count, 1);
        assert_eq!(activity, 1);
    }

    #[tokio::test]
    async fn due_reminder_is_claimed_once_and_marked_delivered() {
        let dir = tempfile::tempdir().unwrap();
        let db = pool(&dir.path().join("due.db")).await;
        save_reminder_transaction(&db, &reminder("r1"))
            .await
            .unwrap();
        let claimed = claim_due_reminders(&db).await.unwrap();
        assert_eq!(claimed.len(), 1);
        assert!(claim_due_reminders(&db).await.unwrap().is_empty());
        sqlx::query(
            "UPDATE reminders SET delivery_claimed_at=datetime('now','-11 minutes') WHERE id='r1'",
        )
        .execute(&db)
        .await
        .unwrap();
        assert_eq!(claim_due_reminders(&db).await.unwrap().len(), 1);
        mark_delivered(&db, "r1").await.unwrap();
        assert!(claim_due_reminders(&db).await.unwrap().is_empty());
        let attempts: i64 =
            sqlx::query_scalar("SELECT delivery_attempts FROM reminders WHERE id='r1'")
                .fetch_one(&db)
                .await
                .unwrap();
        assert_eq!(attempts, 2);
    }

    #[tokio::test]
    async fn delivery_failure_is_recorded_and_retried_after_backoff() {
        let dir = tempfile::tempdir().unwrap();
        let db = pool(&dir.path().join("retry.db")).await;
        save_reminder_transaction(&db, &reminder("r2"))
            .await
            .unwrap();
        claim_due_reminders(&db).await.unwrap();
        mark_delivery_failed(&db, "r2", "permission denied")
            .await
            .unwrap();
        assert!(claim_due_reminders(&db).await.unwrap().is_empty());
        let row: (String, String) = sqlx::query_as(
            "SELECT last_delivery_error,delivery_retry_at FROM reminders WHERE id='r2'",
        )
        .fetch_one(&db)
        .await
        .unwrap();
        assert_eq!(row.0, "permission denied");
        sqlx::query(
            "UPDATE reminders SET delivery_retry_at=datetime('now','-1 minute') WHERE id='r2'",
        )
        .execute(&db)
        .await
        .unwrap();
        assert_eq!(claim_due_reminders(&db).await.unwrap().len(), 1);
    }

    #[tokio::test]
    async fn reminder_state_updates_are_persistent_and_snooze_resets_delivery() {
        let dir = tempfile::tempdir().unwrap();
        let db = pool(&dir.path().join("state.db")).await;
        save_reminder_transaction(&db, &reminder("r3"))
            .await
            .unwrap();
        claim_due_reminders(&db).await.unwrap();
        mark_delivered(&db, "r3").await.unwrap();
        let snooze_until: String =
            sqlx::query_scalar("SELECT strftime('%Y-%m-%dT%H:%M:%SZ','now','+5 minutes')")
                .fetch_one(&db)
                .await
                .unwrap();
        update_reminder_state_transaction(&db, "r3", "snooze", Some(&snooze_until))
            .await
            .unwrap();
        let row: (String, Option<String>, Option<String>) =
            sqlx::query_as("SELECT status,delivered_at,snoozed_until FROM reminders WHERE id='r3'")
                .fetch_one(&db)
                .await
                .unwrap();
        assert_eq!(row.0, "snoozed");
        assert_eq!(row.1, None);
        assert!(row.2.is_some());
        update_reminder_state_transaction(&db, "r3", "complete", None)
            .await
            .unwrap();
        let status: String = sqlx::query_scalar("SELECT status FROM reminders WHERE id='r3'")
            .fetch_one(&db)
            .await
            .unwrap();
        assert_eq!(status, "completed");
        assert!(update_reminder_state_transaction(&db, "r3", "cancel", None)
            .await
            .is_err());
    }

    #[tokio::test]
    async fn invalid_links_and_activity_failure_do_not_leave_partial_reminders() {
        let dir = tempfile::tempdir().unwrap();
        let db = pool(&dir.path().join("rollback.db")).await;
        let mut invalid = reminder("r4");
        invalid.account_id = Some("missing-account".into());
        assert!(save_reminder_transaction(&db, &invalid)
            .await
            .unwrap_err()
            .contains("missing or archived"));
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM reminders")
                .fetch_one(&db)
                .await
                .unwrap(),
            0
        );

        sqlx::query("CREATE TRIGGER reject_reminder_activity BEFORE INSERT ON activity_logs WHEN NEW.activity_type='reminder_created' BEGIN SELECT RAISE(ABORT,'forced activity failure'); END")
            .execute(&db).await.unwrap();
        assert!(save_reminder_transaction(&db, &reminder("r5"))
            .await
            .is_err());
        assert_eq!(
            sqlx::query_scalar::<_, i64>("SELECT COUNT(*) FROM reminders")
                .fetch_one(&db)
                .await
                .unwrap(),
            0
        );
    }
}
