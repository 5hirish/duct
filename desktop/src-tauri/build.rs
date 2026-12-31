fn main() {
    // `sidecar.rs` reads these through `option_env!`, which cargo does not track
    // on its own — without these lines, changing a value leaves a stale binary
    // compiled against the old one.
    //
    // Both halves of the Google credential, not just the secret: a fork signs in
    // against its own Google project, and an id baked from one project beside a
    // secret from another fails at the token exchange rather than at build time.
    for key in ["GOOGLE_DESKTOP_OAUTH_CLIENT_ID", "GOOGLE_DESKTOP_OAUTH_CLIENT_SECRET"] {
        println!("cargo:rerun-if-env-changed={key}");
        bake_from_env_local(key);
    }
    // Same mechanism again, for which database the bundled sidecar talks to.
    println!("cargo:rerun-if-env-changed=DUCT_SIDECAR_ENV_FILE");
    bake_sidecar_env_file();
    // Same reason: telemetry/reporter.rs reads these through `option_env!`.
    for key in ["POSTHOG_PROJECT_TOKEN", "POSTHOG_HOST"] {
        println!("cargo:rerun-if-env-changed={key}");
    }

    // The recorder's capture crate (src/recorder/) carries a Swift bridge and
    // sets the Swift runtime path for its own targets only. The app's binary
    // needs the same line, or it stops at launch with "Library not loaded:
    // @rpath/libswift_Concurrency.dylib" (found on a real Mac, #701).
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rustc-link-arg=-Wl,-rpath,/usr/lib/swift");
    }

    // App-defined commands are allowed by default only for *local* content. The
    // window loads a remote origin (app.getduct.ai, or the Next dev server in a
    // dev build), and a capability can only grant permissions that exist — so
    // without this these commands are unreachable from the webview and every
    // invoke fails with "<command> not allowed. Plugin not found".
    //
    // Declaring them here autogenerates `allow-*` / `deny-*` permissions that
    // `capabilities/*.json` can reference. Keep this list in sync with the
    // `tauri::generate_handler!` list in `src/lib.rs`.
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
            "get_provider_key",
            "set_provider_key",
            "delete_provider_key",
            "get_shell_info",
            "notify",
            "open_notification_settings",
            "get_sidecar_info",
            "open_external",
            "check_for_update",
            "install_update",
            "get_telemetry_settings",
            "set_telemetry_enabled",
            "chatgpt_status",
            "chatgpt_login",
            "chatgpt_login_cancel",
            "chatgpt_credential",
            "chatgpt_logout",
            "device_call",
            "folder_pick",
            "folder_home",
            "recording_add",
            "folder_grants",
            "folder_revoke",
            "editor_status",
            "editor_start",
            "editor_job",
            "editor_cancel",
            "recorder_access",
            "recorder_allow",
            "recorder_pick",
            "recorder_devices",
            "recorder_level",
            "recorder_start",
            "recorder_stop",
            "recorder_status",
            "recorder_reveal",
            "recording_open",
            "local_models",
            "local_model_get",
            "local_model_cancel",
            "local_model_remove",
            "local_speech_start",
            "local_edges_start",
            "local_speech_job",
            "local_speech_cancel",
        ])),
    )
    .expect("failed to run tauri-build");
}

/// Supply `key` from `backend/.env.local` when the build environment does not
/// already carry it.
///
/// `option_env!` reads whatever environment happened to start the build, so
/// without this the value depends on *where* you build from: a terminal that
/// exported it produces a working app, the IDE run config right next to it
/// produces one that cannot sign in — and nothing about the build says which
/// you got. CI never reaches this path: it sets the variable from the repo
/// secret, and `.env.local` does not exist on a runner.
///
/// The same spelling the backend already uses, so one `.env.local` configures
/// the sidecar at runtime and the shell at compile time — which is also what
/// makes a fork's own Google client a one-file change rather than a code edit.
///
/// The emitted `cargo:rustc-env` line lands in `target/**/output`, which is
/// gitignored and local. The value is an installed-app secret that Google
/// documents as non-confidential (see the constant in `src/sidecar.rs`).
fn bake_from_env_local(key: &str) {
    let manifest = std::env::var("CARGO_MANIFEST_DIR").unwrap_or_default();
    let env_path = format!("{manifest}/../../backend/.env.local");
    println!("cargo:rerun-if-changed={env_path}");

    if std::env::var(key).is_ok_and(|v| !v.trim().is_empty()) {
        return;
    }
    let Ok(contents) = std::fs::read_to_string(&env_path) else {
        return;
    };
    for line in contents.lines() {
        let Some(rest) = line.trim().strip_prefix(&format!("{key}=")) else {
            continue;
        };
        let value = rest.trim().trim_matches('"').trim_matches('\'');
        if !value.is_empty() {
            println!("cargo:rustc-env={key}={value}");
        }
        return;
    }
}

/// Point a **debug** bundle's sidecar at the developer's `backend/.env.local`,
/// so a dev build runs against staging rather than an empty local SQLite.
///
/// This is the difference between a desktop build you can test and one you
/// cannot. The sidecar has always been able to run against a deployment — it
/// declines to migrate a database it did not create — but an app launched from
/// Spotlight or the Finder inherits no shell environment, so there was no way
/// to *tell* an installed bundle which database to use. The result was that the
/// desktop app could only ever see its own empty SQLite, and every attempt to
/// test it against real data failed somewhere further downstream.
///
/// Emitted through `cargo:rustc-env` rather than left to the ambient
/// environment, for the reason the secret above documents: `option_env!` reads
/// whatever environment started the build, so the same command from a different
/// shell produced a different app and nothing said which one you got.
///
/// Debug only. A release build's sidecar owns the SQLite file in its own data
/// directory, and a developer's absolute path would be meaningless on a user's
/// machine — so release gets nothing and keeps the local-first behaviour.
fn bake_sidecar_env_file() {
    const KEY: &str = "DUCT_SIDECAR_ENV_FILE";

    if let Ok(explicit) = std::env::var(KEY) {
        if !explicit.trim().is_empty() {
            println!("cargo:rustc-env={KEY}={explicit}");
            return;
        }
    }

    if std::env::var("PROFILE").as_deref() != Ok("debug") {
        return;
    }

    let manifest = std::env::var("CARGO_MANIFEST_DIR").unwrap_or_default();
    let env_path = format!("{manifest}/../../backend/.env.local");
    println!("cargo:rerun-if-changed={env_path}");
    if std::fs::metadata(&env_path).is_ok() {
        println!("cargo:rustc-env={KEY}={env_path}");
    }
}
