//! cs-sim on Tauri: the native side of src/tauri/studio.mjs.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod files;
mod settings;

use serde::Serialize;
use std::collections::HashMap;
use std::io::Write;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::Mutex;
use tauri::{Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

const DETACHED_PROCESS: u32 = 0x0000_0008;
const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

pub struct Studio {
    documents: PathBuf,
    app_data: PathBuf,
    local_app_data: PathBuf,
    pub user_data: PathBuf,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Info {
    documents: String,
    app_data: String,
    local_app_data: String,
    user_data: String,
    version: String,
    pid: u32,
    env: HashMap<String, String>,
}

#[tauri::command]
fn studio_info(studio: State<Studio>, app: tauri::AppHandle) -> Info {
    let env = ["SOURCE_DIRECTOR_EXE", "MVM_DATA_ROOTS", "SystemRoot"]
        .iter()
        .filter_map(|name| std::env::var(name).ok().map(|value| (name.to_string(), value)))
        .collect();
    let text = |path: &Path| path.to_string_lossy().into_owned();
    Info {
        documents: text(&studio.documents),
        app_data: text(&studio.app_data),
        local_app_data: text(&studio.local_app_data),
        user_data: text(&studio.user_data),
        version: app.package_info().version.to_string(),
        pid: std::process::id(),
        env,
    }
}

#[tauri::command]
async fn save_dialog(
    window: WebviewWindow,
    files: State<'_, files::Files>,
    title: String,
    default_path: String,
    filter_name: String,
    extension: String,
) -> Result<Option<String>, String> {
    let mut dialog = rfd::FileDialog::new().set_title(&title).add_filter(&filter_name, &[extension.as_str()]).set_parent(&window);
    let default = PathBuf::from(&default_path);
    if default.is_absolute() {
        if let Some(folder) = default.parent() {
            dialog = dialog.set_directory(folder);
        }
    }
    if let Some(name) = default.file_name() {
        dialog = dialog.set_file_name(name.to_string_lossy());
    }
    let chosen = tauri::async_runtime::spawn_blocking(move || dialog.save_file()).await.map_err(|error| error.to_string())?;
    Ok(chosen.map(|path| {
        if let Some(folder) = path.parent() {
            files.grant_write_folder(folder);
        }
        path.to_string_lossy().into_owned()
    }))
}

#[tauri::command]
async fn open_dialog(window: WebviewWindow, files: State<'_, files::Files>, filter_name: String, extension: String) -> Result<Option<String>, String> {
    let dialog = rfd::FileDialog::new().add_filter(&filter_name, &[extension.as_str()]).set_parent(&window);
    let chosen = tauri::async_runtime::spawn_blocking(move || dialog.pick_file()).await.map_err(|error| error.to_string())?;
    Ok(chosen.map(|path| {
        files.grant_read_file(&path);
        path.to_string_lossy().into_owned()
    }))
}

fn same_path(a: &Path, b: &Path) -> bool {
    match (dunce::canonicalize(a), dunce::canonicalize(b)) {
        (Ok(a), Ok(b)) => a.to_string_lossy().eq_ignore_ascii_case(&b.to_string_lossy()),
        _ => false,
    }
}

/// Only the two Director executables cs-sim hands takes to may be launched:
/// Director.exe under Documents, and the Director that registered itself.
#[tauri::command]
fn spawn_director(studio: State<Studio>, executable: String, file: String, data_roots: Option<String>) -> Result<(), String> {
    let exe = dunce::canonicalize(&executable).map_err(|error| files::code(&error))?;
    let name = exe.file_name().map(|name| name.to_string_lossy().to_lowercase()).unwrap_or_default();
    let documents = dunce::canonicalize(&studio.documents).unwrap_or_else(|_| studio.documents.clone());
    let valorant = name == "director.exe"
        && exe.to_string_lossy().to_lowercase().starts_with(&documents.to_string_lossy().to_lowercase());
    let registered = std::fs::read_to_string(studio.local_app_data.join("Director").join("install.json"))
        .ok()
        .and_then(|text| serde_json::from_str::<serde_json::Value>(text.trim_start_matches('\u{feff}')).ok())
        .and_then(|value| value.get("executable").and_then(|value| value.as_str()).map(PathBuf::from));
    let source = registered.as_deref().is_some_and(|path| same_path(path, &exe))
        || std::env::var("SOURCE_DIRECTOR_EXE").ok().is_some_and(|path| same_path(Path::new(&path), &exe));
    if !(valorant || source) || !name.ends_with(".exe") {
        return Err("EACCES: only the Director applications can be launched".into());
    }
    let project = PathBuf::from(&file);
    if !project.is_file() || project.extension().map(|ext| ext.to_string_lossy().to_lowercase()) != Some("mvmcine".into()) {
        return Err("EINVAL: the Director project is missing".into());
    }
    let mut command = Command::new(&exe);
    command
        .arg(&project)
        .current_dir(exe.parent().unwrap_or(Path::new(".")))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .creation_flags(DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP);
    if let Some(roots) = data_roots {
        command.env("MVM_DATA_ROOTS", roots);
    }
    command.spawn().map(|_| ()).map_err(|error| files::code(&error))
}

/// Keeps the cursor inside the window while the game has it captured, using the same
/// StrafeCursorGuard.exe helper as the Electron build.
struct CursorGuard {
    helper: Option<(Child, ChildStdin)>,
    enabled: bool,
    executable: Option<PathBuf>,
}

impl CursorGuard {
    fn set_active(&mut self, window: &WebviewWindow, active: bool) {
        if let Some((child, _)) = &mut self.helper {
            if !matches!(child.try_wait(), Ok(None)) {
                self.helper = None;
                self.enabled = false;
            }
        }
        if !active && self.helper.is_none() {
            return;
        }
        if active && self.helper.is_none() {
            let (Some(executable), Ok(hwnd)) = (&self.executable, window.hwnd()) else { return };
            let spawned = Command::new(executable)
                .args([format!("{:x}", hwnd.0 as usize), std::process::id().to_string()])
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .creation_flags(CREATE_NO_WINDOW)
                .spawn();
            let Ok(mut child) = spawned else { return };
            let Some(stdin) = child.stdin.take() else { return };
            self.helper = Some((child, stdin));
        }
        if self.enabled == active {
            return;
        }
        if let Some((_, stdin)) = &mut self.helper {
            if stdin.write_all(if active { b"lock\n" } else { b"unlock\n" }).and_then(|_| stdin.flush()).is_ok() {
                self.enabled = active;
            } else {
                self.helper = None;
                self.enabled = false;
            }
        }
    }

    fn close(&mut self) {
        if let Some((mut child, stdin)) = self.helper.take() {
            drop(stdin);
            let _ = child.wait();
        }
        self.enabled = false;
    }
}

/// Whether the studio window is the foreground window. Tauri's own focus flag goes false
/// while the WebView2 child holds keyboard focus, so ask Windows directly.
fn in_foreground(window: &WebviewWindow) -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetAncestor, GetForegroundWindow, IsIconic, GA_ROOT};
    let Ok(hwnd) = window.hwnd() else { return false };
    let hwnd = hwnd.0 as windows_sys::Win32::Foundation::HWND;
    // SAFETY: plain Win32 queries on a window handle owned by this process.
    unsafe {
        let foreground = GetForegroundWindow();
        !foreground.is_null() && GetAncestor(foreground, GA_ROOT) == hwnd && IsIconic(hwnd) == 0
    }
}

/// Escape reaches the page, but Chromium does not count it as a user activation, so the page
/// cannot take pointer lock back on its own. Like Electron's executeJavaScript(code, true),
/// re-dispatch the resume event with a user gesture, and only while Escape is really held.
#[tauri::command]
fn resume_from_escape(window: WebviewWindow, guard: State<Mutex<CursorGuard>>) -> bool {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_ESCAPE};
    guard.lock().unwrap().set_active(&window, false);
    // SAFETY: reads the global key state; no pointers involved.
    let escape_down = unsafe { GetAsyncKeyState(VK_ESCAPE as i32) } as u16 & 0x8000 != 0;
    if !escape_down || !in_foreground(&window) {
        return false;
    }
    window
        .with_webview(|webview| {
            use webview2_com::{CallDevToolsProtocolMethodCompletedHandler, Microsoft::Web::WebView2::Win32::ICoreWebView2Controller};
            let params = r#"{"expression":"window.dispatchEvent(new Event('studio-resume-from-escape'))","userGesture":true}"#;
            let controller: ICoreWebView2Controller = webview.controller();
            let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(())));
            // SAFETY: COM calls on the live controller, made on the webview's own thread by with_webview.
            unsafe {
                if let Ok(core) = controller.CoreWebView2() {
                    let _ = core.CallDevToolsProtocolMethod(
                        &windows_core::HSTRING::from("Runtime.evaluate"),
                        &windows_core::HSTRING::from(params),
                        &handler,
                    );
                }
            }
        })
        .is_ok()
}

#[tauri::command]
fn cursor_capture(window: WebviewWindow, guard: State<Mutex<CursorGuard>>, active: bool) {
    let focused = in_foreground(&window);
    guard.lock().unwrap().set_active(&window, active && focused);
}

fn cursor_guard_executable(app: &tauri::App) -> Option<PathBuf> {
    let name = "StrafeCursorGuard.exe";
    let mut candidates = Vec::new();
    if let Ok(resources) = app.path().resource_dir() {
        candidates.push(resources.join(name));
    }
    if let Some(folder) = std::env::current_exe().ok().and_then(|exe| exe.parent().map(Path::to_path_buf)) {
        candidates.push(folder.join(name));
    }
    candidates.push(Path::new(env!("CARGO_MANIFEST_DIR")).join("..").join("build").join("cursor-guard").join(name));
    candidates.into_iter().find(|path| path.is_file())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .setup(|app| {
            let paths = app.path();
            let documents = paths.document_dir()?;
            let app_data = paths.data_dir()?;
            let local_app_data = paths.local_data_dir()?;
            // Electron stored the profile under %APPDATA%\valorant-source; keep using it.
            // STRAFE_USER_DATA points automated runs at a scratch profile instead.
            let user_data = std::env::var_os("STRAFE_USER_DATA").map(PathBuf::from).unwrap_or_else(|| app_data.join("valorant-source"));
            std::fs::create_dir_all(&user_data)?;
            app.manage(files::Files::new(&[&documents, &app_data, &local_app_data], &[&documents, &user_data]));
            app.manage(settings::Settings::new());
            app.manage(Mutex::new(CursorGuard { helper: None, enabled: false, executable: cursor_guard_executable(app) }));
            app.manage(Studio { documents, app_data, local_app_data, user_data });

            let version = app.package_info().version.to_string();
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title(format!("cs-sim {version}"))
                .inner_size(1440.0, 960.0)
                .min_inner_size(840.0, 690.0)
                .background_color(tauri::window::Color(0x17, 0x1b, 0x22, 0xff))
                .disable_drag_drop_handler()
                // The studio only ever shows its own bundled page.
                .on_navigation(|url| url.scheme() == "tauri" || url.host_str() == Some("tauri.localhost"))
                .build()?;
            let events = window.clone();
            window.on_window_event(move |event| match event {
                WindowEvent::Focused(true) => {
                    let _ = events.eval("window.dispatchEvent(new Event('studio-window-focused'))");
                }
                WindowEvent::Focused(false) if !in_foreground(&events) => {
                    events.state::<Mutex<CursorGuard>>().lock().unwrap().set_active(&events, false);
                }
                WindowEvent::Destroyed | WindowEvent::CloseRequested { .. } => {
                    events.state::<Mutex<CursorGuard>>().lock().unwrap().close();
                }
                _ => {}
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            studio_info,
            save_dialog,
            open_dialog,
            spawn_director,
            cursor_capture,
            resume_from_escape,
            settings::settings_load,
            settings::settings_write,
            files::fs_stat,
            files::fs_realpath,
            files::fs_readdir,
            files::fs_open,
            files::fs_read,
            files::fs_write,
            files::fs_fstat,
            files::fs_sync,
            files::fs_close,
            files::fs_read_file,
            files::fs_rename,
            files::fs_link,
            files::fs_unlink,
            files::fs_rmdir,
            files::fs_mkdir,
            files::fs_mkdtemp,
        ])
        .run(tauri::generate_context!())
        .expect("cs-sim failed to start");
}
