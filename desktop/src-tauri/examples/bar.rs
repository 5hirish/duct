//! The recorder's bar by itself, with nothing recording:
//!
//!     cargo run --example bar            # look at it, press things, drag it
//!     cargo run --example bar -- shots   # walk its shapes and photograph them into ./target/bar-shots
//!     cargo run --example bar -- take    # a real take of the main screen: start again, discard, then mark, pause and stop
//!     cargo run --example bar -- take voice   # the same, with the first microphone on the last take
//!     cargo run --example bar -- take voice camera   # and the first camera: it records whoever sits at the Mac,
//!                                                    # and is switched off across the first pause, its light with it
//!     cargo run --example bar -- take sound   # the last take records the computer's sound, switched off across a pause
//!
//! A test cannot open a window, so this is the bar's try-out, the way
//! `/preview` is a component's. It opens the bar exactly as a take does
//! (`open_bar`, the capture check included), over a plain backdrop, counts
//! down, then shows the clock with a made-up mic level. Stop, Start again and
//! Discard find no take and do nothing; the menu, the keys list, the confirm,
//! shrinking and dragging are all real.
//!
//! `take` records the main screen for a few seconds at a time into
//! ./target/bar-shots/takes, pressing the bar's own Start again, Discard,
//! Mark, Pause and Stop, and says what became of the files and what the take
//! file holds. It needs Screen Recording allowed
//! for whatever runs it, and three short recordings of the screen end up in
//! the Trash, which is what Start again and Discard are for.
//!
//! With `shots` the bar is let into captures for this run only, here in the
//! example, so it can be photographed: the recorder never does that. Where it
//! was dragged to is kept in a folder of its own, not with Duct's settings.

#[cfg(not(target_os = "macos"))]
fn main() {
    eprintln!("The recorder's bar is a Mac window.");
}

#[cfg(target_os = "macos")]
fn main() {
    use std::time::Duration;

    use desktop_lib::bar_tryout as bar;
    use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

    let shots = std::env::args().any(|arg| arg == "shots");
    let (take, voice, camera) = (std::env::args().any(|arg| arg == "take"), std::env::args().any(|arg| arg == "voice"), std::env::args().any(|arg| arg == "camera"));
    let sound = std::env::args().any(|arg| arg == "sound");
    let out = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("target/bar-shots");
    let _ = std::fs::create_dir_all(&out);
    // The bar remembers where it was left beside Duct's settings: not here.
    // In a folder of its own, beside the takes and not around them: a folder
    // inside the app's own is one no take may be written to (`folders::guard`).
    let settings = out.join("settings");
    let _ = std::fs::create_dir_all(&settings);
    std::env::set_var("DUCT_DATA_DIR", &settings);
    if shots {
        let _ = std::fs::remove_file(settings.join("recorder-bar.json"));
    }

    tauri::Builder::default()
        .register_uri_scheme_protocol(bar::BAR_SCHEME, |_context, request| bar::bar_response(request.uri().path()))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                        let (app, shortcut) = (app.clone(), *shortcut);
                        std::thread::spawn(move || bar::key_pressed(&app, &shortcut));
                    }
                })
                .build(),
        )
        .setup(move |app| {
            let handle = app.handle().clone();

            // A plain ground under the bar, so a photograph shows the bar and nothing of anyone's screen.
            let ground = WebviewWindowBuilder::new(app, "ground", WebviewUrl::App("index.html".into())).title("The bar's try-out").inner_size(760.0, 420.0).build()?;
            let _ = ground.eval("document.documentElement.innerHTML = '<body style=\"margin:0;height:100vh;background:#d9d1c4\"></body>'");
            if take {
                // The ground stays up: an app whose last window closes quits, and the bar closes between takes.
                let folder = out.join("takes");
                let _ = std::fs::remove_dir_all(&folder);
                std::fs::create_dir_all(&folder)?;
                std::thread::spawn(move || real_takes(&handle, &folder, voice, camera, sound));
                return Ok(());
            }
            std::thread::spawn(move || {
                let pause = |ms: u64| std::thread::sleep(Duration::from_millis(ms));
                pause(600);
                if !bar::try_bar(&handle) {
                    eprintln!("the bar did not open, or would be in the picture");
                    handle.exit(1);
                    return;
                }
                let window = handle.get_webview_window(bar::BAR_LABEL).expect("the bar");
                let say = |said: &str| drop(window.eval(said));
                // The bar opens bottom centre of the part of the screen windows may use; the ground goes under it.
                let under_bar = handle.primary_monitor().ok().flatten().map(|screen| {
                    let (area, scale) = (screen.work_area(), screen.scale_factor());
                    let middle = (f64::from(area.position.x) + f64::from(area.size.width) / 2.0) / scale;
                    let bottom = (f64::from(area.position.y) + f64::from(area.size.height)) / scale;
                    (middle, bottom)
                });
                if let (Some((middle, bottom)), true) = (under_bar, shots) {
                    let _ = ground.set_size(tauri::LogicalSize::new(760.0, 376.0));
                    let _ = ground.set_position(tauri::LogicalPosition::new(middle - 380.0, bottom - 404.0));
                    let _ = window.set_content_protected(false);
                }
                let shoot = |name: &str| {
                    let (Some((middle, bottom)), true) = (under_bar, shots) else { return };
                    let region = format!("{},{},{},{}", (middle - 360.0) as i64, (bottom - 360.0) as i64, 720, 336);
                    let _ = std::process::Command::new("/usr/sbin/screencapture").args(["-x", "-R", &region]).arg(out.join(format!("{name}.png"))).status();
                };
                pause(1200);
                shoot("1-counting");
                pause(2000);
                say(bar::BAR_RECORDING);
                // A take that records the computer's sound and a camera: the menu has their switches.
                say(&bar::bar_sound(true));
                say(&bar::bar_camera(true));
                // A voice, more or less: the meter moves.
                let (meter, levels) = (window.clone(), [0.2, 0.55, 0.8, 0.35, 0.6, 0.15, 0.7, 0.45]);
                std::thread::spawn(move || {
                    for level in levels.iter().cycle() {
                        if meter.eval(bar::bar_level(*level)).is_err() {
                            return;
                        }
                        std::thread::sleep(Duration::from_millis(125));
                    }
                });
                if !shots {
                    return; // left open to be pressed; quit with ⌘Q
                }
                pause(1300);
                shoot("2-recording");
                say(&bar::bar_marked(2));
                pause(700);
                shoot("2-marked");
                say(&bar::bar_muted(true));
                pause(700);
                shoot("2-muted");
                say(&bar::bar_talking(true));
                pause(700);
                shoot("2-talking");
                say(&bar::bar_muted(false));
                say(&bar::bar_paused(true, 4.0));
                pause(700);
                shoot("2-paused");
                say(&bar::bar_paused(false, 4.0));
                say("document.getElementById('more').click()");
                pause(160);
                shoot("3-menu-opening");
                pause(900);
                shoot("4-menu");
                say(&bar::bar_sound(false));
                pause(500);
                shoot("4-menu-sound-off");
                say(&bar::bar_sound(true));
                say(&bar::bar_camera(false));
                pause(500);
                shoot("4-menu-camera-off");
                say(&bar::bar_camera(true));
                say("document.querySelector('[data-do=\"show:keys\"]').click()");
                pause(1000);
                shoot("5-keys");
                say(bar::BAR_SHRINK);
                pause(140);
                shoot("6-shrinking");
                pause(900);
                shoot("7-dot");
                say(&bar::bar_marked(3));
                pause(700);
                shoot("7-dot-marked");
                pause(1600);
                say(&bar::bar_muted(true));
                pause(500);
                shoot("7-dot-muted");
                say(&bar::bar_talking(true));
                pause(700);
                shoot("7-dot-talking");
                say(&bar::bar_muted(false));
                say(&bar::bar_paused(true, 9.0));
                pause(500);
                shoot("7-dot-paused");
                say(&bar::bar_paused(false, 9.0));
                say(bar::BAR_ASK_AGAIN);
                pause(1000);
                shoot("8-ask");
                say(bar::BAR_SAVING);
                pause(1000);
                shoot("9-saving");
                handle.exit(0);
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("the try-out runs");
}

/// Takes of the main screen through the bar's own buttons: the first is
/// started again, the second discarded, the third started again and then
/// stopped while the new one counts down (so nothing follows), the last
/// marked three times (two of them one moment), paused twice (once by its
/// button, once by the question Start again asks, answered "keep recording"),
/// marked once more, then stopped and kept: one video out of three parts.
/// With a voice, the last is also muted for a second and a half before the
/// first pause; with a camera, it has the camera's picture beside it, and
/// the camera is switched off before the first pause and on again after it,
/// so its light is out for a few seconds and the take file says when; with
/// the computer's sound, the sound is switched off before the first pause
/// and on again after it, so one stretch without it runs across the pause.
#[cfg(target_os = "macos")]
fn real_takes(app: &tauri::AppHandle, folder: &std::path::Path, voice: bool, camera: bool, sound: bool) {
    use std::time::Duration;

    use desktop_lib::bar_tryout as bar;
    use tauri::Manager;

    let pause = |ms: u64| std::thread::sleep(Duration::from_millis(ms));
    let files = || {
        let mut names: Vec<String> = std::fs::read_dir(folder.join("recordings")).into_iter().flatten().flatten().map(|entry| entry.file_name().to_string_lossy().into_owned()).collect();
        names.sort();
        names
    };
    let phase = || bar::recorder_status()["phase"].as_str().unwrap_or("?").to_string();
    let press = |what: &str| match app.get_webview_window(bar::BAR_LABEL) {
        Some(window) => drop(window.eval(format!("go('{what}')"))),
        None => {
            println!("the bar is gone, so there is nothing to press {what} on: {}", bar::recorder_status());
            app.exit(1);
        }
    };
    let until = |wanted: &str| (0..80).any(|_| (phase() == wanted) || (pause(250), false).1);

    println!("take 1: starting (a countdown first)");
    if let Err(why) = bar::try_take(app, folder, false, false, false) {
        println!("did not start: {why}");
        return app.exit(1);
    }
    pause(2500);
    let first = files();
    println!("take 1 is recording into {first:?}; pressing Start again");
    press("restart");
    pause(1500);
    println!("during the new countdown the page is told: {}; the folder holds {:?}", phase(), files());
    pause(4500);
    let second = files();
    println!("take 2 is recording into {second:?} (take 1 still there: {}); pressing Discard", second.iter().any(|name| first.contains(name)));
    press("discard");
    println!("idle after the discard: {}; the folder holds {:?}; the bar is gone: {}", until("idle"), files(), app.get_webview_window(bar::BAR_LABEL).is_none());

    println!("a change of mind: starting, then Start again, then Stop while it counts down");
    if let Err(why) = bar::try_take(app, folder, false, false, false) {
        println!("did not start: {why}");
        return app.exit(1);
    }
    pause(2000);
    press("restart");
    pause(400);
    press("stop");
    println!("idle after the change of mind: {}; the folder holds {:?}; the bar is gone: {}", until("idle"), files(), app.get_webview_window(bar::BAR_LABEL).is_none());

    println!("take 3: starting{}{}", if voice { ", with the first microphone" } else { "" }, if camera { ", and the first camera" } else { "" });
    if let Err(why) = bar::try_take(app, folder, voice, camera, sound) {
        println!("did not start: {why}");
        return app.exit(1);
    }
    pause(1000);
    press("mark");
    pause(300);
    press("mark"); // inside a second of the last: the same moment
    if voice {
        press("mute");
    }
    pause(1200);
    press("mark");
    if voice {
        pause(300);
        press("mute"); // on again, a second and a half later
        pause(1500);
    }
    pause(500);
    let say = |said: &str| {
        if let Some(window) = app.get_webview_window(bar::BAR_LABEL) {
            let _ = window.eval(said);
        }
    };
    if camera {
        // Off while it records: its file ends and its light goes out.
        press("camera");
        pause(2000);
        println!("the camera is off; the folder holds {:?}", files());
    }
    if sound {
        // Off while it records: the screen goes on in a new file that takes no sound.
        press("sound");
        pause(1500);
        println!("the computer's sound is off; the folder holds {:?}", files());
    }
    press("pause");
    pause(1500);
    println!("paused: {}; the folder holds {:?}", bar::recorder_status(), files());
    press("mark"); // in a pause there is no moment to mark
    let asked = std::time::Instant::now();
    press("resume");
    let going = (0..200).any(|_| bar::recorder_status()["paused"] == false || (pause(25), false).1);
    println!("recording again: {going}, {} ms after Resume was pressed: {}", asked.elapsed().as_millis(), bar::recorder_status());
    pause(1500);
    press("mark");
    pause(500);
    if camera {
        // On again, in a part that began without it: it wakes, which takes a camera's time.
        let asked = std::time::Instant::now();
        press("camera");
        pause(4000);
        println!("the camera was asked back {} ms ago; the folder holds {:?}", asked.elapsed().as_millis(), files());
    }
    if sound {
        // On again, in the part that began without it.
        press("sound");
        pause(1500);
        println!("the computer's sound is on again; the folder holds {:?}", files());
    }
    // The question Start again asks holds the take still, and "keep recording" sets it going again.
    say(bar::BAR_ASK_AGAIN);
    pause(1500);
    println!("while it asks: {}", bar::recorder_status());
    say("ACTS.keep()");
    let going = (0..200).any(|_| bar::recorder_status()["paused"] == false || (pause(25), false).1);
    println!("kept, and recording again: {going}: {}", bar::recorder_status());
    pause(1500);
    press("stop");
    println!("saved after Stop: {}; the folder holds:", until("saved"));
    for name in files() {
        println!("  {name}  {} bytes", std::fs::metadata(folder.join("recordings").join(&name)).map(|meta| meta.len()).unwrap_or(0));
    }
    println!("status: {}", bar::recorder_status());
    for name in files().iter().filter(|name| name.ends_with(".take.json")) {
        println!("the take file: {}", std::fs::read_to_string(folder.join("recordings").join(name)).unwrap_or_default());
    }
    // How long each file of the voice is: with a mute in the middle, two files and neither holds the mute.
    for name in files().iter().filter(|name| name.contains(".voice")) {
        let said = std::process::Command::new("/usr/bin/afinfo").arg(folder.join("recordings").join(name)).output().map(|out| String::from_utf8_lossy(&out.stdout).into_owned()).unwrap_or_default();
        println!("  {name}: {}", said.lines().find(|line| line.contains("estimated duration")).unwrap_or("no length").trim());
    }
    app.exit(0);
}
