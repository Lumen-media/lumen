//! Lumen desktop application.
//!
//! Lumen is a Tauri 2 app for live events: lyrics, media, slides and remote
//! control from a single interface. This binary wires up the plugin stack,
//! the shared application state and the IPC command surface consumed by the
//! webview frontend; each feature lives in its own module declared below.

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod background_presets;
mod chat;
mod devices;
mod download;
mod filescan;
mod locales;
mod lyrics;
mod media;
mod media_list;
mod metadata;
mod module_runtime;
mod paths;
mod presentation;
mod profiles;
mod queue;
mod history;
mod remote;
mod streaming;
mod thumbnail;
mod updates;
mod url_media;
mod websocket;

use module_runtime::{ModuleRuntime, dev_server::start_dev_server, protocol::handle_module_request};

use std::collections::HashMap;
use std::sync::Mutex;
use tauri::{Emitter, Manager, State, async_runtime};
use tauri::menu::{MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};
use tauri_plugin_window_state::{AppHandleExt, StateFlags};
use tokio::net::TcpListener;

/// Last known position of each window, keyed by window label.
///
/// Managed as Tauri state so secondary windows reopen where the user left
/// them instead of at a default coordinate.
struct WindowState {
    /// Window label to `(x, y)` physical position on screen.
    positions: Mutex<HashMap<String, (i32, i32)>>,
}

/// Label of the dedicated lyrics and media output window.
const MEDIA_WINDOW_LABEL: &str = "media-window";
/// Minimum inner width of the media window, in logical pixels.
const MEDIA_WINDOW_MIN_WIDTH: f64 = 1050.0;
/// Minimum inner height of the media window, in logical pixels.
const MEDIA_WINDOW_MIN_HEIGHT: f64 = 650.0;
/// Width the media window opens with when no saved state exists.
const MEDIA_WINDOW_INITIAL_WIDTH: f64 = 1280.0;
/// Height the media window opens with when no saved state exists.
const MEDIA_WINDOW_INITIAL_HEIGHT: f64 = 720.0;

#[tauri::command]
fn get_exe_dir() -> Result<String, String> {
    std::env::current_exe()
        .map_err(|e| e.to_string())
        .and_then(|path| {
            path.parent()
                .map(|p| p.to_string_lossy().to_string())
                .ok_or_else(|| "Could not get executable parent directory".to_string())
        })
}

/// Centers `window` on the monitor it currently sits on, in physical pixels.
///
/// The `center: true` config flag is resolved while the window is being
/// created, which can miss on high-DPI or multi-monitor setups and leave the
/// window at `(0, 0)` - the splash then shows up in the top-left corner.
/// Centering once the window exists uses the real monitor bounds and the real
/// outer size, so the result is DPI-correct on any resolution.
fn center_window_on_monitor(window: &tauri::WebviewWindow) {
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten());

    let Some(monitor) = monitor else {
        return;
    };
    let Ok(size) = window.outer_size() else {
        return;
    };

    let monitor_position = monitor.position();
    let monitor_size = monitor.size();
    let x = monitor_position.x + (monitor_size.width as i32 - size.width as i32) / 2;
    let y = monitor_position.y + (monitor_size.height as i32 - size.height as i32) / 2;

    if let Err(e) = window.set_position(tauri::PhysicalPosition::new(x, y)) {
        eprintln!("[splash] failed to center the splash window: {e}");
    }
}

#[tauri::command]
fn close_splashscreen(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(splash) = app.get_webview_window("splashscreen") {
        // A failure to close the splash must never keep the app hidden.
        if let Err(e) = splash.close() {
            eprintln!("[splash] failed to close the splash window: {e}");
        }
    }
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.maximize();
        let _ = main.show();
        let _ = main.set_focus();
    }
    Ok(())
}

/// Windows creation flag that keeps a spawned process off the taskbar and
/// away from a flashing console window.
#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Applies [`CREATE_NO_WINDOW`] to a command so helper processes never flash
/// a console window on Windows.
#[cfg(target_os = "windows")]
fn hidden_std(mut cmd: std::process::Command) -> std::process::Command {
    use std::os::windows::process::CommandExt;
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

#[tauri::command]
fn open_folder(path: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        hidden_std(std::process::Command::new("explorer"))
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&path)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
async fn create_window(
    app_handle: tauri::AppHandle,
    label: String,
    title: String,
    route: Option<String>,
    window_state: State<'_, WindowState>,
) -> Result<(), String> {
    let main_window = app_handle
        .get_webview_window("main")
        .ok_or_else(|| "Main window not found".to_string())?;

    let saved_position = {
        let positions = window_state.positions.lock().unwrap();
        positions.get(&label).cloned()
    };

    let target_position = if let Some((saved_x, saved_y)) = saved_position {
        tauri::PhysicalPosition {
            x: saved_x,
            y: saved_y,
        }
    } else {
        let current_monitor = main_window
            .current_monitor()
            .map_err(|e| format!("Failed to get current monitor: {}", e))?
            .ok_or_else(|| "Current monitor not found".to_string())?;

        let monitors = main_window
            .available_monitors()
            .map_err(|e| format!("Failed to get monitors: {}", e))?;

        let target_monitor = if monitors.len() > 1 {
            monitors
                .into_iter()
                .find(|m| {
                    let pos1 = m.position();
                    let pos2 = current_monitor.position();
                    pos1.x != pos2.x || pos1.y != pos2.y
                })
                .unwrap_or(current_monitor)
        } else {
            current_monitor
        };

        let monitor_position = target_monitor.position();

        tauri::PhysicalPosition {
            x: monitor_position.x,
            y: monitor_position.y,
        }
    };

    let mut builder = tauri::WebviewWindowBuilder::new(
        &app_handle,
        &label,
        tauri::WebviewUrl::App(route.unwrap_or_else(|| "/media-window".to_string()).into()),
    )
    .title(&title)
    .decorations(false)
    .visible(false);

    if label == MEDIA_WINDOW_LABEL {
        builder = builder
            .skip_taskbar(true)
            .inner_size(MEDIA_WINDOW_INITIAL_WIDTH, MEDIA_WINDOW_INITIAL_HEIGHT)
            .min_inner_size(MEDIA_WINDOW_MIN_WIDTH, MEDIA_WINDOW_MIN_HEIGHT);
    }

    let window = builder
        .build()
        .map_err(|e| format!("Failed to create window: {}", e))?;

    window
        .set_position(tauri::Position::Physical(target_position))
        .map_err(|e| format!("Failed to set window position: {}", e))?;

    {
        let mut positions = window_state.positions.lock().unwrap();
        positions.insert(label.clone(), (target_position.x, target_position.y));
    }

    Ok(())
}

#[tauri::command]
async fn create_overlay_window(
    app_handle: tauri::AppHandle,
    label: String,
    title: String,
    route: Option<String>,
) -> Result<(), String> {
    let main_window = app_handle
        .get_webview_window("main")
        .ok_or_else(|| "Main window not found".to_string())?;

    let main_position = main_window
        .outer_position()
        .map_err(|e| format!("Failed to get main window position: {}", e))?;

    let window = tauri::WebviewWindowBuilder::new(
        &app_handle,
        &label,
        tauri::WebviewUrl::App(route.unwrap_or_else(|| "/module-overlay-window".to_string()).into()),
    )
    .title(&title)
    .decorations(true)
    .fullscreen(false)
    .inner_size(960.0, 540.0)
    .min_inner_size(720.0, 405.0)
    .visible(false)
    .always_on_top(true)
    .build()
    .map_err(|e| format!("Failed to create overlay window: {}", e))?;

    window
        .set_position(tauri::Position::Physical(tauri::PhysicalPosition {
            x: main_position.x + 80,
            y: main_position.y + 80,
        }))
        .map_err(|e| format!("Failed to set overlay window position: {}", e))?;

    Ok(())
}

/// Inner width a surface window opens with before being maximized, in logical
/// pixels. Used when the module does not provide both `width` and `height`.
const SURFACE_WINDOW_DEFAULT_WIDTH: f64 = 960.0;
/// Inner height a surface window opens with before being maximized, in logical
/// pixels. Used when the module does not provide both `width` and `height`.
const SURFACE_WINDOW_DEFAULT_HEIGHT: f64 = 640.0;

/// Optional sizing and chrome overrides accepted by the surface window
/// command; omitted fields fall back to sensible defaults.
#[derive(serde::Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct SurfaceWindowOptions {
    /// Whether the window opens maximized.
    maximized: Option<bool>,
    /// Whether the window can be resized by the user.
    resizable: Option<bool>,
    /// Whether the native title bar is drawn.
    decorations: Option<bool>,
    /// Whether the window opens in fullscreen.
    fullscreen: Option<bool>,
    /// Initial inner width in logical pixels.
    width: Option<f64>,
    /// Initial inner height in logical pixels.
    height: Option<f64>,
    /// Smallest inner width the window manager allows.
    min_width: Option<f64>,
    /// Smallest inner height the window manager allows.
    min_height: Option<f64>,
}

#[tauri::command]
async fn create_surface_window(
    app_handle: tauri::AppHandle,
    label: String,
    title: String,
    route: Option<String>,
    options: Option<SurfaceWindowOptions>,
) -> Result<(), String> {
    let options = options.unwrap_or_default();
    let min_width = options.min_width.unwrap_or(720.0);
    let min_height = options.min_height.unwrap_or(480.0);

    // A module only picks the window size when it provides both dimensions.
    // Otherwise the window opens maximized, which keeps it inside the work
    // area (taskbar and dock stay reachable) instead of covering the monitor.
    let explicit_size = match (options.width, options.height) {
        (Some(width), Some(height)) => Some((width, height)),
        _ => None,
    };
    let (width, height) = explicit_size.unwrap_or((
        SURFACE_WINDOW_DEFAULT_WIDTH,
        SURFACE_WINDOW_DEFAULT_HEIGHT,
    ));

    let maximized = options.maximized.unwrap_or(true) || options.fullscreen.unwrap_or(false);

    let win = tauri::WebviewWindowBuilder::new(
        &app_handle,
        &label,
        tauri::WebviewUrl::App(route.unwrap_or_else(|| "/module-surface-window".to_string()).into()),
    )
    .title(&title)
    .decorations(options.decorations.unwrap_or(true))
    .resizable(options.resizable.unwrap_or(true))
    .inner_size(width, height)
    .min_inner_size(min_width, min_height)
    .maximized(options.fullscreen.unwrap_or(false))
    .visible(false)
    .build()
    .map_err(|e| format!("Failed to create surface window: {}", e))?;
    win.show().unwrap();
    if maximized {
        let _ = win.maximize();
    }

    Ok(())
}

/// Last serialized UI state of each surface window, keyed by window label.
///
/// Lets a recreated window resume with the state it had before it was closed.
struct SurfaceStore {
    /// Window label to the JSON blob last saved by the frontend.
    states: Mutex<HashMap<String, String>>,
}

#[tauri::command]
fn set_surface_state(label: String, state_json: String, store: State<'_, SurfaceStore>) {
    if let Ok(mut states) = store.states.lock() {
        states.insert(label, state_json);
    }
}

#[tauri::command]
fn get_surface_state(label: String, store: State<'_, SurfaceStore>) -> Option<String> {
    store.states.lock().ok()?.get(&label).cloned()
}

#[tauri::command]
async fn save_window_position(
    label: String,
    x: i32,
    y: i32,
    window_state: State<'_, WindowState>,
) -> Result<(), String> {
    let mut positions = window_state.positions.lock().unwrap();
    positions.insert(label, (x, y));
    Ok(())
}

#[tauri::command]
fn get_system_fonts() -> Vec<String> {
    let mut families: Vec<String> = font_loader::system_fonts::query_all();
    families.sort_unstable();
    families.dedup();
    families
}

/// Hardware summary reported to the settings UI.
#[derive(serde::Serialize)]
struct SystemHardwareInfo {
    /// Total physical memory in gigabytes, rounded to one decimal.
    total_memory_gb: f64,
    /// Model name of the primary GPU, or `"Unknown"` when it cannot be read.
    gpu_name: String,
}

#[tauri::command]
fn get_system_info() -> SystemHardwareInfo {
    let mut sys = sysinfo::System::new().expect("Failed to initialize system info");
    sys.refresh_memory();

    let total_memory_gb = sys.total_memory() as f64 / 1024.0 / 1024.0 / 1024.0;

    SystemHardwareInfo {
        total_memory_gb: (total_memory_gb * 10.0).round() / 10.0,
        gpu_name: get_gpu_name(),
    }
}

/// Best-effort GPU model lookup through the native system tools of each
/// platform, returning `"Unknown"` when none of them yields a name.
fn get_gpu_name() -> String {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;

        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        if let Ok(out) = std::process::Command::new("powershell")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-Command",
                "(Get-CimInstance Win32_VideoController | Select-Object -First 1).Name",
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
        {
            let name = String::from_utf8_lossy(&out.stdout).trim().to_string();
            if !name.is_empty() {
                return name;
            }
        }
    }
    #[cfg(target_os = "macos")]
    {
        if let Ok(out) = std::process::Command::new("system_profiler")
            .args(["SPDisplaysDataType"])
            .output()
        {
            let text = String::from_utf8_lossy(&out.stdout);
            for line in text.lines() {
                let trimmed = line.trim();
                if trimmed.starts_with("Chipset Model:") {
                    if let Some(name) = trimmed.strip_prefix("Chipset Model:") {
                        return name.trim().to_string();
                    }
                }
            }
        }
    }
    #[cfg(target_os = "linux")]
    {
        if let Ok(out) = std::process::Command::new("lspci").output() {
            let text = String::from_utf8_lossy(&out.stdout);
            for line in text.lines() {
                let lower = line.to_lowercase();
                if lower.contains("vga")
                    || lower.contains("3d controller")
                    || lower.contains("display")
                {
                    if let Some(pos) = line.find(": ") {
                        return line[pos + 2..].trim().to_string();
                    }
                }
            }
        }
    }
    "Unknown".to_string()
}

/// Payload of the `stream-overlay-toggle` event broadcast to the windows.
#[derive(serde::Serialize, Clone)]
struct StreamOverlayPayload {
    /// Whether the streaming overlay should be shown.
    active: bool,
}

#[tauri::command]
async fn set_stream_overlay(app: tauri::AppHandle, active: bool) -> Result<(), String> {
    app.emit("stream-overlay-toggle", StreamOverlayPayload { active })
        .map_err(|e| e.to_string())
}

/// Entry point: configures the global thread pool, registers plugins,
/// protocols and managed state, builds the tray icon and the
/// close-confirmation flow, then hands the IPC command table to Tauri and
/// runs the event loop.
fn main() -> Result<(), Box<dyn std::error::Error>> {
    rayon::ThreadPoolBuilder::new()
        .num_threads(2)
        .build_global()
        .ok();

    tauri::Builder::default()
        .register_uri_scheme_protocol("lumen-module", handle_module_request)
        .register_asynchronous_uri_scheme_protocol("lumen", thumbnail::protocol::handle_lumen_request)
        .register_asynchronous_uri_scheme_protocol(
            "lumen-thumb",
            thumbnail::protocol::handle_lumen_request,
        )
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_sql::Builder::new().build())
        .manage(WindowState {
            positions: Mutex::new(HashMap::new()),
        })
        .manage(SurfaceStore {
            states: Mutex::new(HashMap::new()),
        })
        .manage(devices::default_device_state())
        .manage(module_runtime::SqliteConnectionCache::new())
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            println!("Single instance callback:");
            println!("  args: {:?}", args);
            println!("  cwd: {:?}", cwd);

            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_focus();
                let _ = window.unminimize();
                let _ = window.show();
            }

            let _ = app.emit("single-instance", args);
        }))
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(
            tauri_plugin_window_state::Builder::new()
                // The splash is a fixed-size, always-centered transient window;
                // restoring a previous position/size for it leaves it stranded
                // in a corner on monitors with a different size or DPI scale.
                .with_denylist(&["splashscreen"])
                .with_state_flags(
                    StateFlags::all()
                        & !StateFlags::DECORATIONS
                        & !StateFlags::VISIBLE
                        & !StateFlags::MAXIMIZED,
                )
                .build(),
        )
        .plugin(tauri_plugin_log::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_websocket::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(updates::UpdateState::default())
        .setup(|app| {
            paths::init(app.handle()).expect("failed to resolve app paths");

            if let Some(splash) = app.get_webview_window("splashscreen") {
                center_window_on_monitor(&splash);
            }

            let runtime = ModuleRuntime::init(app.handle())
                .expect("failed to initialize module runtime");
            app.manage(runtime);

            let app_handle = app.handle().clone();
            async_runtime::spawn(async move {
                start_dev_server(app_handle).await;
            });

            devices::ensure_remote_access_ready(&app.handle()).map_err(|e| e.to_string())?;
            let streaming_state = streaming::initialize_streaming_state(&app.handle())?;
            app.manage(streaming_state);
            let chat_state = chat::initialize_chat_state()?;
            app.manage(chat_state.clone());
            let queue_store = queue::initialize_queue_store()?;
            app.manage(queue_store);
            let media_store = media::initialize_media_store()?;
            app.manage(media_store);
            let history_store = history::initialize_history_store()?;
            app.manage(history_store);

            let resync_handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                for media_type in crate::paths::MEDIA_TYPES {
                    let store = resync_handle.state::<media::MediaStore>();
                    if let Err(e) = media::resync_media_type(&store, media_type).await {
                        eprintln!("startup media resync failed for {media_type}: {e}");
                    }
                }
            });
            let download_state = download::initialize_download_state(&app.handle())?;
            app.manage(download_state);
            let app_handle_for_deps = app.handle().clone();
            async_runtime::spawn(async move {
                if let Err(e) = download::download_dependencies(app_handle_for_deps).await {
                    eprintln!("[startup] Failed to download dependencies: {}", e);
                }
            });

            let app_handle_clone = app.handle().clone();
            async_runtime::spawn(async move {
                let listener = match TcpListener::bind("0.0.0.0:8080").await {
                    Ok(l) => l,
                    Err(e) => {
                        eprintln!("[websocket] Failed to bind to port 8080: {e}");
                        return;
                    }
                };
                while let Ok((stream, _)) = listener.accept().await {
                    let peer = stream
                        .peer_addr()
                        .expect("connected streams should have a peer address");

                    async_runtime::spawn(websocket::accept_connection(
                        peer,
                        stream,
                        app_handle_clone.clone(),
                    ));
                }
            });

            let show = MenuItemBuilder::with_id("show", "Show Lumen").build(app)?;
            let quit = MenuItemBuilder::with_id("quit", "Quit").build(app)?;
            let menu = MenuBuilder::new(app)
                .item(&show)
                .separator()
                .item(&quit)
                .build()?;

            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .menu(&menu)
                .tooltip("Lumen")
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                    "quit" => {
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
                        let app = tray.app_handle();
                        if let Some(window) = app.get_webview_window("main") {
                            let _ = window.show();
                            let _ = window.set_focus();
                        }
                    }
                })
                .build(app)?;

            if let Some(window) = app.get_webview_window("main") {
                let app_handle = app.handle().clone();
                let window_clone = window.clone();

                let locale = tauri_plugin_os::locale().unwrap_or_default();
                let is_portuguese = locale.starts_with("pt");

                window.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();

                        let (message, keep_btn, close_btn, cancel_btn) = if is_portuguese {
                            (
                                "Deseja manter o Lumen em segundo plano?",
                                "Manter em segundo plano",
                                "Fechar",
                                "Cancelar",
                            )
                        } else {
                            (
                                "Keep Lumen running in the background?",
                                "Keep in background",
                                "Close",
                                "Cancel",
                            )
                        };

                        let keep_label = keep_btn.to_string();
                        let close_label = close_btn.to_string();

                        let app = app_handle.clone();
                        let win = window_clone.clone();

                        app_handle
                            .dialog()
                            .message(message)
                            .buttons(MessageDialogButtons::YesNoCancelCustom(
                                keep_btn.into(),
                                close_btn.into(),
                                cancel_btn.into(),
                            ))
                            .title("Lumen")
                            .show_with_result(move |result| {
                                use tauri_plugin_dialog::MessageDialogResult as DialogResult;

                                match result {
                                    DialogResult::Custom(clicked) if clicked == keep_label => {
                                        let _ = app.save_window_state(
                                            StateFlags::all()
                                                & !StateFlags::DECORATIONS
                                                & !StateFlags::VISIBLE,
                                        );
                                        let _ = win.hide();
                                    }
                                    DialogResult::Custom(clicked) if clicked == close_label => {
                                        app.exit(0);
                                    }
                                    _ => {}
                                }
                            });
                    }
                });
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            close_splashscreen,
            get_exe_dir,
            paths::get_app_paths,
            paths::set_media_folder,
            paths::restart_app,
            open_folder,
            create_window,
            create_overlay_window,
            create_surface_window,
            set_surface_state,
            get_surface_state,
            save_window_position,
            get_system_fonts,
            get_system_info,
            filescan::scan_media_files,
            devices::get_local_ip,
            devices::gen_reg_token,
            devices::get_devices,
            devices::get_remote_access_settings,
            devices::update_remote_access_settings,
            devices::toggle_device,
            devices::update_device_permissions,
            devices::remove_device,
            devices::broadcast_remote_event,
            streaming::manager::get_streaming_config,
            streaming::manager::update_streaming_config,
            streaming::manager::get_streaming_status,
            streaming::manager::set_stream_content_protected,
            streaming::manager::set_stream_master_volume,
            streaming::manager::set_stream_device_volume,
            streaming::manager::set_mobile_preview_device,
            streaming::manager::push_stream_slide,
            streaming::manager::push_stream_blank,
            chat::send_chat_message,
            chat::send_chat_file,
            chat::get_chat_messages,
            chat::get_chat_config,
            chat::set_chat_config,
            chat::clear_chat_history,
            chat::send_chat_reaction,
            chat::send_chat_typing,
            chat::delete_chat_message,
            set_stream_overlay,
            thumbnail::get_thumbnail,
            thumbnail::get_remote_thumbnail,
            url_media::resolve_youtube,
            module_runtime::module_list_installed,
            module_runtime::module_install,
            module_runtime::module_get,
            module_runtime::module_enable,
            module_runtime::module_disable,
            module_runtime::module_uninstall,
            module_runtime::module_data_json_load,
            module_runtime::module_data_json_save,
            module_runtime::module_data_json_set,
            module_runtime::module_data_json_delete,
            module_runtime::module_fs_read,
            module_runtime::module_fs_write,
            module_runtime::module_fs_exists,
            module_runtime::module_fs_list,
            module_runtime::module_fs_remove,
            module_runtime::module_data_sqlite_open,
            module_runtime::module_data_sqlite_exec,
            module_runtime::module_data_sqlite_query,
            module_runtime::module_data_sqlite_migrate,
            module_runtime::module_data_sqlite_close,
            module_runtime::net::module_net_request,
            module_runtime::store::store_fetch_catalog,
            module_runtime::store::store_get_release,
            module_runtime::store::store_get_readme,
            module_runtime::store::store_get_manifest,
            module_runtime::store::store_download_module,
            module_runtime::store::store_install,
            module_runtime::store::store_update_installed,
            module_runtime::themes::module_theme_add,
            presentation::extract_presentation_metadata,
            queue::queue_load,
            queue::queue_load_rows,
            queue::queue_load_trigger_entries,
            queue::queue_add_trigger_entry,
            queue::queue_remove_trigger_entry,
            queue::queue_toggle_trigger_played,
            queue::queue_exists,
            queue::queue_add_to_queue,
            queue::queue_play_next,
            queue::queue_add_url_to_queue,
            queue::queue_add_playlist_url_to_queue,
            queue::queue_remove,
            queue::queue_mark_played,
            queue::queue_toggle_played,
            queue::queue_shift,
            queue::queue_clear,
            queue::queue_reorder,
            queue::queue_update_all_positions,
            queue::queue_shuffle,
            queue::queue_update_metadata,
            media::media_initialize,
            media::media_sync_type,
            media::media_list,
            media::media_list_folder,
            media::media_search_files,
            media::media_insert,
            media::media_insert_url,
            media::media_insert_playlist,
            media::media_search,
            media::media_search_multi,
            media::media_upload_files,
            media::media_list_by_type,
            media::media_get_by_id,
            media::media_get_by_path,
            media::media_get_file_info_by_path,
            media::media_get_file_info_by_id,
            media::media_get_file_info_by_original_url,
            media::media_delete,
            media::media_delete_folder,
            media::media_create_folder,
            media::media_rename_folder,
            media::media_move_file,
            media::media_update_file_folder,
            media::media_update_download_status,
            media::media_sync_themes,
            media::media_list_themes,
            media::media_insert_theme,
            media::media_delete_theme,
            metadata::extract_metadata,
            lyrics::lyric_parse,
            lyrics::lyric_serialize,
            lyrics::lyric_build_search_content,
            background_presets::bg_preset_list,
            background_presets::bg_preset_save,
            background_presets::bg_preset_delete,
            profiles::profile_list,
            profiles::profile_save,
            profiles::profile_delete,
            history::history_record,
            history::history_search,
            history::history_update,
            history::history_delete,
            history::history_clear,
            history::history_purge,
            history::history_stats,
            history::history_bounds,
            download::check_dependencies,
            download::download_dependencies,
            download::list_dependencies,
            download::download_video,
            download::cancel_download,
            download::get_download_status,
            download::install_cookies_file,
            download::validate_cookies,
            locales::check_locales,
            locales::sync_locales,
            locales::apply_locale,
            locales::list_locales,
            updates::app_update_boot,
            updates::app_update_progress_state,
            updates::check_app_update,
            updates::install_app_update,
            updates::defer_app_update,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");

    Ok(())
}

