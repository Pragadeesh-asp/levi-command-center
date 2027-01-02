#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager, WindowEvent,
};
use tauri_plugin_sql::{Migration, MigrationKind};
mod backup;
mod browser;
mod db;
mod ecosystem;
mod handoffs;
mod integrations;
mod intelligence;
mod levi_os;
mod prompts;
mod reminders;
mod workforce;

/// Writes to the console and to rotating files in the app log folder
/// (%LOCALAPPDATA%\com.local.claude-command-center\logs on Windows).
fn log_plugin() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    use tauri_plugin_log::{RotationStrategy, Target, TargetKind, TimezoneStrategy};
    tauri_plugin_log::Builder::new()
        .targets([
            Target::new(TargetKind::Stdout),
            Target::new(TargetKind::LogDir { file_name: None }),
        ])
        .level(log::LevelFilter::Info)
        .max_file_size(5 * 1024 * 1024)
        .rotation_strategy(RotationStrategy::KeepSome(5))
        .timezone_strategy(TimezoneStrategy::UseLocal)
        .build()
}

/// Passed by the Windows sign-in entry: start hidden in the tray.
pub const MINIMIZED_ARG: &str = "--minimized";

/// Set by "Quit" in the tray; until then closing the window only hides it.
static QUITTING: AtomicBool = AtomicBool::new(false);

fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Command Center", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quit])?;
    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("LEVI Command Center")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show_main_window(app),
            "quit" => {
                QUITTING.store(true, Ordering::SeqCst);
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

fn main() {
    let migrations = vec![
        Migration {
            version: 1,
            description: "initial_relational_schema",
            sql: include_str!("../migrations/001_initial.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 2,
            description: "browser_registry_metadata",
            sql: include_str!("../migrations/002_browser_registry.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 3,
            description: "workforce_checkpoints_and_usage_limits",
            sql: include_str!("../migrations/003_workforce_checkpoints.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 4,
            description: "task_queue_dependencies_and_file_claims",
            sql: include_str!("../migrations/004_task_queue_dependencies_and_claims.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 5,
            description: "task_file_release_history",
            sql: include_str!("../migrations/005_task_file_releases.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 6,
            description: "persistent_reminder_delivery_state",
            sql: include_str!("../migrations/006_reminder_delivery.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 7,
            description: "checkpoint_snapshots_and_task_handoffs",
            sql: include_str!("../migrations/007_checkpoints_and_handoffs.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 8,
            description: "ai_conversations",
            sql: include_str!("../migrations/008_ai_conversations.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 9,
            description: "ai_requests_and_approved_actions",
            sql: include_str!("../migrations/009_ai_actions.sql"),
            kind: MigrationKind::Up,
        },
        Migration {
            version: 10,
            description: "ai_request_usage_and_tool_mode",
            sql: include_str!("../migrations/010_ai_usage.sql"),
            kind: MigrationKind::Up,
        },
    ];
    let latest_migration = migrations.iter().map(|m| m.version).max().unwrap_or(0);
    let database_url = format!("sqlite:{}", db::DATABASE_FILE);
    tauri::Builder::default()
        // A second launch (Start menu, launcher, sign-in) brings the running window back
        // instead of opening another copy on the same database.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if !args.iter().any(|arg| arg == MINIMIZED_ARG) {
                show_main_window(app);
            }
        }))
        // Plugins initialize in registration order: logging starts first, then
        // the guard backs up the database before the SQL plugin migrates it.
        .plugin(log_plugin())
        .plugin(db::guard_plugin(latest_migration))
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations(&database_url, migrations)
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .manage(db::DbState::default())
        .manage(reminders::ReminderSchedulerState::default())
        .setup(|app| {
            // Lets LEVI Browser and the other LEVI apps find this executable.
            ecosystem::publish_manifest(app.handle());
            build_tray(app.handle())?;
            // Reminders and automatic assignment run in Rust, so they keep going while
            // the window is hidden in the tray.
            reminders::spawn_scheduler(
                app.handle().clone(),
                &app.state::<reminders::ReminderSchedulerState>(),
            );
            workforce::spawn_auto_assignment(app.handle().clone());
            prompts::spawn_limit_watch(app.handle().clone());
            if !std::env::args().any(|arg| arg == MINIMIZED_ARG) {
                show_main_window(app.handle());
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing the window keeps LEVI running in the tray; "Quit" in the tray exits.
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" && !QUITTING.load(Ordering::SeqCst) {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            levi_os::connect_levi_os,
            levi_os::disconnect_levi_os,
            levi_os::levi_os_today,
            levi_os::usage_limit_signals,
            prompts::get_prompts,
            prompts::change_prompts,
            prompts::open_prompt,
            prompts::open_provider,
            backup::export_database,
            backup::inspect_backup,
            backup::stage_database_restore,
            backup::cancel_database_restore,
            backup::database_restore_pending,
            backup::backups_folder,
            backup::restart_app,
            backup::get_launch_at_login,
            backup::set_launch_at_login,
            browser::detect_browsers,
            browser::validate_browser_path,
            browser::discover_profiles,
            browser::register_browser_profile,
            browser::refresh_profile_availability,
            browser::register_browser,
            browser::recheck_browser,
            browser::archive_browser_profile,
            browser::launch_account,
            browser::test_profile_launch,
            browser::save_account,
            browser::archive_account,
            workforce::save_project,
            workforce::archive_project,
            workforce::save_task,
            workforce::archive_task,
            workforce::assign_task,
            workforce::assign_next_eligible,
            workforce::release_task_assignment,
            workforce::set_auto_assignment,
            workforce::get_auto_assignment,
            workforce::mark_usage_limited,
            workforce::resume_usage_limited,
            handoffs::save_task_checkpoint,
            handoffs::report_task_completion,
            handoffs::record_review_feedback,
            handoffs::record_implementation_report,
            handoffs::record_task_verification,
            handoffs::mark_handoff_started,
            handoffs::resume_from_checkpoint,
            intelligence::get_ai_config,
            intelligence::get_ai_secondary_config,
            intelligence::save_ai_config,
            intelligence::set_ai_fallback_enabled,
            intelligence::remove_ai_api_key,
            intelligence::test_ai_connection,
            intelligence::list_ai_models,
            intelligence::cancel_ai_request,
            intelligence::create_ai_conversation,
            intelligence::list_ai_conversations,
            intelligence::get_ai_messages,
            intelligence::send_ai_message,
            intelligence::get_ai_action_proposals,
            intelligence::recover_interrupted_ai_requests,
            intelligence::resolve_ai_action_proposal,
            intelligence::add_local_workforce_summary,
            intelligence::add_handoff_prompt,
            reminders::save_reminder,
            reminders::update_reminder_state,
            reminders::set_reminder_notifications_enabled,
            reminders::get_reminder_notifications_enabled,
            reminders::start_reminder_scheduler,
            integrations::sync_levi_spaces,
            integrations::open_levi_vault,
            integrations::send_to_vault,
            integrations::ai_website_counts,
            integrations::ai_website_credits,
            ecosystem::get_ecosystem,
            ecosystem::import_browser_tasks,
            ecosystem::save_levi_os,
            ecosystem::open_in_levi_browser,
            ecosystem::open_levi_browser,
        ])
        .run(tauri::generate_context!())
        .expect("error while running LEVI Command Center");
}
