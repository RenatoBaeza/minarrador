use std::path::Path;

/// The values `oauth::config` reads with `option_env!`. Only these are taken
/// from `.env`: nothing else in that file is compiled into the binary.
const SYNC_VARS: [&str; 3] = [
    "MINARRADOR_SYNC_URL",
    "MINARRADOR_GOOGLE_CLIENT_ID",
    "MINARRADOR_GOOGLE_CLIENT_SECRET",
];

fn main() {
    load_dotenv(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../.env"));
    tauri_build::build()
}

/// Hands the sync variables in the repository's `.env` to the compiler, so
/// `option_env!` sees them. A variable already set in the environment wins.
/// The file is watched only when it exists (a missing watched file would
/// rebuild the crate every time): after creating it in a tree that has
/// already been built, touch this file once.
fn load_dotenv(path: &Path) {
    for name in SYNC_VARS {
        println!("cargo:rerun-if-env-changed={name}");
    }
    let Ok(text) = std::fs::read_to_string(path) else { return };
    println!("cargo:rerun-if-changed={}", path.display());
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let line = line.strip_prefix("export ").unwrap_or(line);
        let Some((key, value)) = line.split_once('=') else { continue };
        let key = key.trim();
        if !SYNC_VARS.contains(&key) || std::env::var_os(key).is_some() {
            continue;
        }
        let value = unquote(value.trim());
        // Placeholders from .env.example are left out, as if unset.
        if value.is_empty() || value.contains('<') {
            continue;
        }
        println!("cargo:rustc-env={key}={value}");
    }
}

fn unquote(value: &str) -> &str {
    for quote in ['"', '\''] {
        if let Some(inner) = value.strip_prefix(quote).and_then(|v| v.strip_suffix(quote)) {
            return inner;
        }
    }
    value
}
