// The desktop shell for The Side A: it starts the bundled Node server, then shows the app in a webview.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{
    fs::{self, File},
    net::{SocketAddr, TcpStream},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::Mutex,
    thread,
    time::{Duration, Instant},
};

use tauri::{AppHandle, Manager, RunEvent, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const APP_NAME: &str = "The Side A";
const HOST: &str = "127.0.0.1";
const PORT: u16 = 4321;
const START_TIMEOUT: Duration = Duration::from_secs(60);

/// The Node server process, kept so it can be stopped when the app quits.
struct Server(Mutex<Option<Child>>);

fn executable(name: &str) -> String {
    if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_string()
    }
}

/// `config.json` in the user's data folder, the same file the Electron shell read. Anything unreadable means defaults.
fn read_config(path: &Path) -> serde_json::Value {
    let empty = || serde_json::json!({});
    match fs::read_to_string(path) {
        Ok(text) => match serde_json::from_str::<serde_json::Value>(&text) {
            Ok(value) if value.is_object() => value,
            Ok(_) => {
                eprintln!("{} must contain a JSON object", path.display());
                empty()
            }
            Err(error) => {
                eprintln!("Could not read {}: {error}", path.display());
                empty()
            }
        },
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => empty(),
        Err(error) => {
            eprintln!("Could not read {}: {error}", path.display());
            empty()
        }
    }
}

/// Starts the server from the app's resources. An installed app has no node_modules and an arbitrary working
/// directory, so everything the server would look up by itself is passed in.
fn start_server(resources: &Path, user_data: &Path, config: &serde_json::Value) -> std::io::Result<Child> {
    let server = resources.join("server");
    let bundled_node = resources.join("node").join(executable("node"));
    let node = if bundled_node.exists() { bundled_node } else { PathBuf::from("node") };
    let songs_directory = config
        .get("songsDirectory")
        .and_then(|value| value.as_str())
        .map(str::trim)
        .unwrap_or("");

    fs::create_dir_all(user_data)?;
    // Without a console there is nowhere for the server's output to go, and a missing stdout can crash Node.
    let log = File::create(user_data.join("server.log"))?;

    // --import takes a URL, not a path, or Windows drive letters read as URL schemes.
    let preload = Url::from_file_path(server.join("side-a-preload.mjs"))
        .map_err(|_| std::io::Error::other("the server path is not absolute"))?;

    let mut command = Command::new(node);
    command
        .arg("--import")
        .arg(preload.as_str())
        .arg(server.join("entry.mjs"))
        .current_dir(user_data)
        .env("HOST", HOST)
        .env("PORT", PORT.to_string())
        .env("YT_DLP_PATH", resources.join("yt-dlp").join(executable("yt-dlp")))
        .env(
            "SIDE_A_SQLITE_WASM",
            server.join("node_modules").join("sql.js").join("dist").join("sql-wasm.wasm"),
        )
        .env("SIDE_A_CATALOG_DB", user_data.join("catalog.sqlite3"))
        .env("SIDE_A_AUDIO_CACHE", user_data.join("audio-cache"))
        .env("SIDE_A_KARAOKE_CHOICES", user_data.join("karaoke-choices.json"))
        .env("SIDE_A_SONGS_DIRECTORY", songs_directory)
        // Held open for the life of the app; the preload shuts the server down when it closes.
        .stdin(Stdio::piped())
        .stdout(log.try_clone()?)
        .stderr(log);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no console window for the server
    }
    leave_appimage_environment(&mut command);
    command.spawn()
}

/// Inside an AppImage the launcher points the library search path (and GTK's and GStreamer's folders) at the
/// libraries bundled for the webview. The server and the tools it runs (Node, yt-dlp, ffmpeg, Demucs) are not
/// part of that and would load those libraries instead of their own, so they do not get these variables.
fn leave_appimage_environment(command: &mut Command) {
    if std::env::var_os("APPDIR").is_none() {
        return;
    }
    for (name, _) in std::env::vars_os() {
        let name = name.to_string_lossy().into_owned();
        let bundled = ["GST_", "GTK_", "GDK_", "GIO_", "GSETTINGS_", "GI_TYPELIB_"];
        if name == "LD_LIBRARY_PATH" || bundled.iter().any(|prefix| name.starts_with(prefix)) {
            command.env_remove(name);
        }
    }
}

/// Waits for the server to accept connections, then replaces the splash page with the app.
fn open_app_when_ready(app: AppHandle, window: WebviewWindow) {
    thread::spawn(move || {
        let address: SocketAddr = format!("{HOST}:{PORT}").parse().expect("valid server address");
        let started = Instant::now();
        loop {
            if TcpStream::connect_timeout(&address, Duration::from_millis(250)).is_ok() {
                break;
            }
            let exited = app
                .state::<Server>()
                .0
                .lock()
                .ok()
                .and_then(|mut server| server.as_mut().and_then(|child| child.try_wait().ok().flatten()));
            if let Some(status) = exited {
                eprintln!("The server stopped before it was ready ({status}); see server.log in the app's data folder");
                app.exit(1);
                return;
            }
            if started.elapsed() > START_TIMEOUT {
                eprintln!("The server did not start within {} seconds", START_TIMEOUT.as_secs());
                app.exit(1);
                return;
            }
            thread::sleep(Duration::from_millis(100));
        }
        // Navigating natively rather than running a script: the splash page may not have loaded yet, and a script
        // sent to a webview with no page is silently dropped, which left the window blank.
        match Url::parse(&format!("http://{HOST}:{PORT}/")) {
            Ok(url) => {
                if let Err(error) = window.navigate(url) {
                    eprintln!("Could not open the app in the window: {error}");
                }
            }
            Err(error) => eprintln!("Invalid server address: {error}"),
        }
    });
}

/// The window may show the splash page and the local server, nothing else.
fn allowed_navigation(url: &Url) -> bool {
    match url.scheme() {
        "tauri" | "about" | "data" | "blob" => true,
        "http" | "https" => {
            url.host_str() == Some("tauri.localhost")
                || (url.scheme() == "http" && url.host_str() == Some(HOST) && url.port() == Some(PORT))
        }
        _ => false,
    }
}

/// WebKitGTK denies getUserMedia unless the app enables media streams and answers the permission request.
/// Karaoke grading needs the microphone, and this is the app's own local page, so allow it.
#[cfg(target_os = "linux")]
fn allow_microphone(window: &WebviewWindow) {
    use webkit2gtk::{PermissionRequestExt, SettingsExt, WebViewExt};
    let result = window.with_webview(|webview| {
        let webview = webview.inner();
        if let Some(settings) = WebViewExt::settings(&webview) {
            settings.set_enable_media_stream(true);
        }
        webview.connect_permission_request(|_, request| {
            request.allow();
            true
        });
    });
    if let Err(error) = result {
        eprintln!("Could not enable microphone access: {error}");
    }
}

fn main() {
    tauri::Builder::default()
        // Two copies would fight over the server port, so a second launch just focuses the first window.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .setup(|app| {
            let resources = app.path().resource_dir().map_err(|error| format!("resource folder: {error}"))?;
            // Same folder the Electron shell used, so existing settings and catalogs carry over.
            let user_data = app.path().config_dir().map_err(|error| format!("config folder: {error}"))?.join(APP_NAME);
            let config = read_config(&user_data.join("config.json"));

            let child = start_server(&resources, &user_data, &config)?;
            app.manage(Server(Mutex::new(Some(child))));

            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title(APP_NAME)
                .inner_size(1000.0, 800.0)
                // The page reads its settings from window.__SIDE_A_CONFIG__ (src/jukebox/config.ts).
                .initialization_script(format!("window.__SIDE_A_CONFIG__ = {config};"))
                .on_navigation(allowed_navigation)
                .build()?;
            #[cfg(target_os = "linux")]
            allow_microphone(&window);

            open_app_when_ready(app.handle().clone(), window);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building The Side A")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                if let Some(server) = app.try_state::<Server>() {
                    if let Some(mut child) = server.0.lock().ok().and_then(|mut guard| guard.take()) {
                        let _ = child.kill();
                        let _ = child.wait();
                    }
                }
            }
        });
}
