mod cardanvil_print;
mod http;
mod io_error;
mod mpcfill;
mod pdf_job;
mod save_file;
mod scryfall;

use tauri::Manager;

/// Which window chrome the page should draw. macOS keeps its native traffic
/// lights over the page's header; everywhere else the page draws the whole bar.
const WINDOW_FRAME: &str = if cfg!(target_os = "macos") {
    "mac"
} else {
    "custom"
};

/// Builds the main window from tauri.conf.json (which sets `create: false`) so
/// decorations can differ per platform and the page can learn which it got.
fn open_main_window(app: &tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == "main")
        .ok_or("tauri.conf.json has no main window")?;

    tauri::WebviewWindowBuilder::from_config(app.handle(), config)?
        .decorations(cfg!(target_os = "macos"))
        .initialization_script(format!(
            "Object.defineProperty(window, \"__PMP_WINDOW_FRAME__\", {{ value: \"{WINDOW_FRAME}\" }});"
        ))
        .build()?;

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[allow(unused_mut)]
    let mut builder = tauri::Builder::default();

    // Before every other plugin, as the plugin requires: a second launch has
    // to be stopped before it opens a window of its own. Its arguments come
    // here instead, which is how Card Anvil hands over a print job while this
    // app is already running.
    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            cardanvil_print::receive(
                app,
                cardanvil_print::manifests_from_args(
                    argv.into_iter().skip(1).map(std::ffi::OsString::from),
                ),
            );
        }));
    }

    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .register_asynchronous_uri_scheme_protocol(
            scryfall::IMAGE_SCHEME,
            scryfall::handle_image_request,
        )
        .setup(|app| {
            #[cfg(desktop)]
            {
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
                app.handle().plugin(tauri_plugin_process::init())?;
            }

            let version = app.package_info().version.to_string();
            app.manage(mpcfill::MpcFillClient::new(&version)?);
            app.manage(scryfall::ScryfallClient::new(&version)?);

            pdf_job::clear_stale(app.handle());
            open_main_window(app)?;

            // Jobs an earlier run left unanswered come before a new one.
            cardanvil_print::load_saved(app.handle());
            cardanvil_print::receive(
                app.handle(),
                cardanvil_print::manifests_from_args(std::env::args_os().skip(1)),
            );
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            mpcfill::mpcfill_request,
            scryfall::scryfall_request,
            cardanvil_print::cardanvil_print_pending,
            cardanvil_print::cardanvil_print_read_image,
            cardanvil_print::cardanvil_print_resolve,
            pdf_job::pdf_job_start,
            pdf_job::pdf_job_add_part,
            pdf_job::pdf_job_finish,
            pdf_job::pdf_job_cancel,
            save_file::save_file_open,
            save_file::save_file_write,
            save_file::save_file_close,
            save_file::save_file_abort,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Print My Proxy");
}
