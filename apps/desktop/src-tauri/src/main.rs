#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod about;
mod assistant;
mod backups;
mod recently_deleted;
mod bluray;
mod bundled_runtime;
mod cd_metadata;
mod archives;
mod accessory_mask;
mod character_drop;
mod commands;
mod concert;
mod cover_export;
mod shelf_cover;
mod credentials;
mod data_location;
#[cfg(any(not(feature = "isolated-preview"), test))]
mod installed_data;
mod desktop_shell;
mod catalog_lookup;
mod catalog_import;
mod discogs;
mod edition_music_links;
#[cfg(feature = "video-enhancement")]
mod enhancement;
mod equalizer;
mod equalizer_window;
mod exchange;
mod integration_settings;
mod local_files;
mod local_lyrics;
mod portable_media;
mod logging;
mod library_startup;
mod menu_surface;
mod mobile_bridge;
mod model_picker;
mod model_stream;
mod models;
mod musicbrainz;
mod single_instance;
mod netease;
mod netease_albums;
mod netease_artwork;
mod netease_auth;
mod game_catalog;
mod game_offline;
mod igdb;
mod game_launcher;
mod netease_create;
mod netease_links;
mod netease_lyrics;
mod netease_playback;
mod netease_queue;
mod netease_startup;
mod optical;
mod disc_playback;
mod optical_match;
mod optical_cd_match;
mod optical_title_match;
mod optical_menu;
mod optical_menu_match;
mod playback;
mod playback_backend;
mod music_handoff;
mod music_output;
mod music_sleep;
mod playback_exit;
#[cfg(feature = "performance-harness")]
mod playback_fixture;
mod playback_memory;
mod playback_settings;
mod spectrum;
mod subtitles;
#[cfg(feature = "isolated-preview")]
mod preview_config;
mod purchase_recognition;
mod system_media;
mod taskbar;
mod taskbar_icons;
mod tray_window;
mod updates;
mod video_input;
mod video_metadata;
mod video_surface;
mod video_transition;
mod fullscreen_frame;
mod window_layout;

use std::sync::{Arc, Mutex};
use tauri::Manager;

fn main() {
    #[cfg(target_os = "windows")]
    if !single_instance::claim() {
        return;
    }
    let mut context = tauri::generate_context!();
    #[cfg(feature = "isolated-preview")]
    preview_config::isolate_webviews(context.config_mut());
    #[cfg(not(feature = "isolated-preview"))]
    if let Err(error) = installed_data::configure(context.config_mut()) {
        installed_data::report_error(&error);
        return;
    }
    tauri::Builder::default()
        .manage(catalog_lookup::Lookups::default())
        .manage(catalog_import::Imports::default())
        .manage(musicbrainz::catalog::Catalog::default())
        .manage(character_drop::DroppedImage::default())
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::DragDrop(drop) = event {
                window.state::<character_drop::DroppedImage>().remember(window.label(), drop);
            }
        })
        .on_webview_event(|view, event| {
            if let tauri::WebviewEvent::DragDrop(drop) = event {
                view.state::<character_drop::DroppedImage>().remember(view.label(), drop);
            }
        })
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .register_uri_scheme_protocol("prepared-model", models::protocol)
        .register_asynchronous_uri_scheme_protocol("collection-model", model_stream::protocol)
        .setup(|app| {
            bundled_runtime::configure(app.handle());
            let main = app.get_webview_window("main").ok_or("主窗口不可用")?;
            window_layout::fit(&main)?;
            app.manage(
                video_surface::VideoSurface::create(main.hwnd()?.0 as usize)
                    .map_err(|error| error.message)?,
            );
            let directory = app.path().app_local_data_dir()?;
            // Ordinary Release never redirects the user's collection via test env.
            #[cfg(any(debug_assertions, feature = "performance-harness"))]
            let directory = std::env::var_os("DISCATELIER_TEST_DATA_DIR")
                .map(std::path::PathBuf::from)
                .unwrap_or(directory);
            logging::init(&directory).map_err(|error| error.message)?;
            logging::install_panic_hook();
            discatelier_contracts::AppError::observe_errors(logging::native_error);
            let service = library_startup::open(&directory);
            let service_ready = service.is_ok();
            let state: commands::LibraryState = Arc::new(Mutex::new(service));
            if service_ready {
                recently_deleted::start_cleanup(state.clone());
            }
            app.manage(state);
            let metadata: discogs::DiscogsState =
                Arc::new(Mutex::new(discogs::DiscogsService::new()));
            app.manage(metadata);
            app.manage(data_location::DataLocation(directory.clone()));
            app.manage(mobile_bridge::Bridge::default());
            app.manage(updates::UpdateState::default());
            app.manage(Arc::new(exchange::ExchangeState::default()));
            app.manage(Arc::new(assistant::AgentState::default()));
            app.manage(Arc::new(netease::NeteaseState::default()));
            app.manage(Arc::new(netease_queue::QueueState::default()));
            app.manage(Arc::new(netease_links::SongState::default()));
            app.manage(Arc::new(netease_auth::Auth::default()));
            let runtime_root = app.path().resource_dir()?.join("netease-runtime");
            #[cfg(debug_assertions)]
            let runtime_root = if runtime_root.is_dir() {
                runtime_root
            } else {
                std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                    .join("../../../artifacts/netease-runtime")
            };
            let netease_runtime = Arc::new(discatelier_netease_runtime::Runtime::new(
                runtime_root,
                directory.join("netease-cache"),
            ));
            app.manage(netease_runtime.clone());
            netease_startup::schedule(netease_runtime, directory.clone());
            app.manage(Arc::new(optical::OpticalService::new(directory)));
            app.manage(Arc::new(Mutex::new(None)) as playback::PlaybackState);
            app.manage(video_input::VideoInput::default());
            app.manage(menu_surface::MenuSurface::create().map_err(|error| error.message)?);
            app.manage(playback_exit::PlaybackExit::default());
            app.manage(system_media::State::default());
            app.manage(spectrum::State::default());
            app.manage(subtitles::Jobs::default());
            app.manage(concert::Speech::default());
            app.manage(concert::analysis::Analysis::default());
            #[cfg(feature = "video-enhancement")]
            app.manage(enhancement::models::Transfer::default());
            app.manage(subtitles::download::Download::default());
            if let Err(error) = taskbar::setup(app.handle()) {
                let _ = crate::logging::write("warn", "taskbar", "任务栏控制初始化失败", Some(&error));
            }
            desktop_shell::setup(app.handle())?;
            equalizer_window::setup(app.handle())?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            desktop_shell::window_close_preference,
            desktop_shell::window_save_close_preference,
            desktop_shell::window_finish_close,
            desktop_shell::window_editor_open,
            desktop_shell::tray_sync,
            desktop_shell::tray_snapshot,
            tray_window::tray_resize,
            desktop_shell::tray_action,
            netease_lyrics::netease_lyrics,
            system_media::system_media_sync,
            system_media::system_media_refresh,
            about::about_open_project,
            local_files::local_files_scan,
            local_files::local_files_get,
            local_lyrics::local_lyrics,
            local_lyrics::local_lyrics_info,
            local_lyrics::local_lyrics_reveal,
            portable_media::library_export_portable,
            portable_media::library_attach_legacy_media,
            portable_media::media_relocate,
            portable_media::media_relocate_one,
            local_files::local_file_reveal,
            local_files::local_files_save,
            mobile_bridge::mobile_addresses,
            mobile_bridge::mobile_start,
            mobile_bridge::mobile_poll,
            mobile_bridge::mobile_stop,
            purchase_recognition::purchase_recognize,
            video_metadata::video_open_source,
            video_metadata::video_open_bangumi_token,
            video_metadata::links::video_open_reference,
            video_metadata::artwork::video_cover,
            video_metadata::video_search,
            video_metadata::video_work,
            video_metadata::video_chapters,
            video_metadata::video_images,
            video_metadata::video_metadata,
            video_metadata::video_create,
            video_metadata::video_update,
            video_metadata::recognition::video_recognize,
            video_metadata::settings::video_settings_get,
            video_metadata::settings::video_settings_save,
            exchange::purchase::exchange_purchase_rate,
            exchange::exchange_status,
            exchange::exchange_open_docs,
            exchange::exchange_save,
            exchange::exchange_refresh,
            integration_settings::integration_settings_get,
            integration_settings::integration_settings_save,
            netease::netease_search,
            concert::concert_chapters,
            concert::concert_match,
            concert::analysis::concert_begin,
            concert::analysis::concert_scan,
            concert::analysis::concert_cancel,
            concert::analysis::concert_identify,
            concert::concert_playlist,
            netease_auth::netease_account_status,
            netease_auth::netease_login_begin,
            netease_auth::netease_login_poll,
            netease_auth::netease_login_cancel,
            netease_auth::netease_account_logout,
            netease::netease_album,
            netease_artwork::netease_album_cover,
            netease::netease_song_album,
            netease::netease_saved,
            netease_albums::netease_albums,
            netease_queue::netease_queue_context,
            netease_queue::netease_queue_remember,
            netease_albums::netease_disc_albums,
            netease_albums::netease_bind_disc,
            netease_albums::netease_reorder_albums,
            netease_albums::netease_remove_album,
            netease::netease_apply,
            netease_create::netease_create_copy,
            netease_playback::netease_play,
            netease_links::netease_link_track,
            netease_links::netease_track_links,
            netease_links::netease_song_detail,
            assistant::assistant_snapshot,
            assistant::history::assistant_history,
            assistant::history::assistant_resume,
            assistant::assistant_send,
            assistant::assistant_retry,
            assistant::assistant_cancel,
            assistant::assistant_new,
            assistant::assistant_decide,
            assistant::assistant_preview_images,
            data_location::data_location,
            backups::backup_inventory,
            backups::backup_delete_one,
            data_location::data_open_directory,
            logging::log_write,
            logging::logs_info,
            logging::logs_open,
            logging::logs_export,
            updates::update_status,
            updates::update_set_channel,
            updates::update_save_token,
            updates::update_forget_token,
            updates::update_check,
            updates::update_download,
            updates::update_install,
            video_surface::playback_viewport,
            video_transition::playback_transition,
            video_surface::playback_focus_video,
            video_surface::playback_fullscreen,
            video_surface::playback_pointer,
            video_input::playback_native_keys,
            playback::playback_start,
            playback::playback_start_local,
            #[cfg(feature = "video-enhancement")]
            enhancement::enhancement_settings,
            #[cfg(feature = "video-enhancement")]
            enhancement::engine::enhancement_switch_vlc,
            #[cfg(feature = "video-enhancement")]
            enhancement::enhancement_metrics,
            #[cfg(feature = "video-enhancement")]
            enhancement::benchmark::enhancement_benchmark,
            #[cfg(feature = "video-enhancement")]
            enhancement::benchmark::enhancement_stop_benchmark,
            #[cfg(feature = "video-enhancement")]
            enhancement::enhancement_save,
            #[cfg(feature = "video-enhancement")]
            enhancement::models::enhancement_download,
            #[cfg(feature = "video-enhancement")]
            enhancement::models::enhancement_cancel,
            #[cfg(feature = "video-enhancement")]
            enhancement::models::enhancement_import,
            #[cfg(feature = "video-enhancement")]
            enhancement::models::enhancement_uninstall,
            playback::playback_snapshot,
            subtitles::overlay::subtitle_overlay,
            subtitles::disc::subtitle_capture_mode,
            subtitles::disc::subtitle_ocr_languages,
            subtitles::disc::subtitle_disc_frame,
            subtitles::disc::subtitle_live_dialogue,
            subtitles::disc::subtitle_text_translation,
            subtitles::models::subtitle_settings,
            subtitles::models::subtitle_settings_save,
            subtitles::download::subtitle_download,
            subtitles::models::subtitle_uninstall,
            subtitles::models::subtitle_import,
            subtitles::download::subtitle_download_cancel,
            subtitles::benchmark::subtitle_benchmark,
            subtitles::benchmark::subtitle_benchmark_cancel,
            subtitles::subtitle_clock,
            subtitles::subtitle_start,
            subtitles::subtitle_stop,
            subtitles::subtitle_recognize,
            subtitles::subtitle_translate,
            playback::playback_control,
            playback::playback_history,
            disc_playback::disc_playback_bookmarks,
            disc_playback::disc_playback_drives,
            disc_playback::disc_playback_assign,
            optical::optical_list,
            optical::optical_eject,
            musicbrainz::musicbrainz_disc,
            musicbrainz::catalog::musicbrainz_search,
            musicbrainz::catalog::musicbrainz_release,
            musicbrainz::catalog::musicbrainz_prepare_import,
            musicbrainz::catalog::musicbrainz_cover,
            musicbrainz::catalog::musicbrainz_open_release,
            cd_metadata::optical_cd_metadata,
            optical_cd_match::optical_cd_catalog,
            optical::optical_probe,
            optical_menu::optical_menu_recognize,
            optical::optical_candidates,
            optical::optical_associate,
            optical::optical_discs,
            optical::optical_unbind,
            optical::optical_bluray_playlists,
            optical::optical_dvd_title_count,
            optical::optical_bluray_title_playlist,
            optical::optical_dvd_chapters,
            optical::optical_presence,
            optical::playback_settings_get,
            optical::playback_settings_save,
            equalizer::equalizer_get,
            equalizer::equalizer_save,
            equalizer_window::equalizer_window_open,
            music_output::music_output_get,
            music_output::music_output_save,
            music_output::music_devices,
            music_output::music_prepare_next,
            music_sleep::music_sleep,
            playback_memory::playback_volume_get,
            playback_memory::playback_volume_save,
            spectrum::spectrum_start,
            spectrum::spectrum_stop,
            bluray::bluray_key_status,
            bluray::bluray_key_import,
            bluray::bluray_key_download,
            models::model_choose,
            models::model_drop,
            models::model_release,
            models::model_source_preview,
            commands::library_list,
            commands::library_manage_tag,
            commands::library_available_tags,
            library_startup::library_retry_open,
            commands::library_move,
            commands::library_content,
            discogs::imports::discogs_complete_content,
            game_launcher::game_launcher,
            igdb::igdb_configured,
            igdb::igdb_configure,
            igdb::igdb_search,
            igdb::igdb_instructions,
            game_offline::game_physical_search,
            game_catalog::game_search,
            game_catalog::game_work,
            game_catalog::game_resources,
            game_catalog::game_releases,
            commands::library_create,
            commands::library_update,
            commands::library_update_purchases,
            commands::library_delete,
            recently_deleted::library_recently_deleted,
            recently_deleted::library_restore_deleted,
            recently_deleted::library_purge_deleted,
            commands::library_backup,
            commands::library_update_edition,
            commands::library_content_save,
            accessory_mask::accessory_model_ready,
            accessory_mask::accessory_model_download,
            accessory_mask::accessory_mask,
            character_drop::character_drop_image,
            archives::library_archive,
            archives::library_archive_names,
            archives::library_archive_save,
            commands::library_cover,
            shelf_cover::library_shelf_cover,
            cover_export::library_export_cover,
            cover_export::library_export_image,
            commands::library_model,
            commands::library_backups,
            commands::library_prepare_restore,
            commands::library_restore,
            discogs::discogs_configured,
            discogs::discogs_save_token,
            discogs::discogs_forget_token,
            catalog_lookup::catalog_lookup_begin,
            catalog_lookup::catalog_lookup_end,
            discogs::discogs_search,
            discogs::discogs_release,
            discogs::discogs_open_release,
            discogs::discogs_open_token_page,
            discogs::imports::discogs_prepare_import,
            discogs::imports::discogs_retry_cover,
            discogs::imports::discogs_import,
            discogs::imports::discogs_update_edition
        ])
        .build(context)
        .expect("DiscAtelier 无法启动")
        .run(|app, event| playback_exit::event(app, &event));
}
