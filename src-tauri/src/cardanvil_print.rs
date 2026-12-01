//! Print jobs from Card Anvil: forged cards to lay out and print.
//!
//! Card Anvil renders cards into a folder of its own, writes a manifest
//! beside them and starts this app with `--cardanvil-print <manifest>`. The
//! manifest is checked here, each image is copied into
//! `<app data>/cardanvil-print/<request id>/`, the request is kept beside
//! them as `<request id>.json`, and the manifest is deleted — Card Anvil's
//! receipt, after which it deletes its folder. The front end then offers the
//! cards as a new project, and resolves the request either way.
//!
//! Card Anvil owns the protocol: `docs/print-jobs.md` in its repository.
//! `tests/fixtures/print-job-v1.cardanvil-print` is a byte-identical copy of
//! its example manifest.
//!
//! Everything in a manifest is untrusted, like a dropped file. The checks are
//! plain functions over paths and JSON so they can be tested without an
//! `AppHandle`; the Tauri layer at the bottom only finds the folder, queues,
//! emits and focuses.

use std::collections::hash_map::RandomState;
use std::ffi::OsString;
use std::fs::File;
use std::hash::BuildHasher;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use tauri::{Emitter, Manager};

/// The command-line flag Card Anvil names its manifest with.
const FLAG: &str = "--cardanvil-print";

/// The event a new request reaches the front end by.
const REQUEST_EVENT: &str = "cardanvil-print://request";

const KIND: &str = "cardanvil.print-job";

/// The highest version of the protocol this app reads.
const SUPPORTED_VERSION: u64 = 1;

const MAX_MANIFEST_BYTES: u64 = 4 * 1024 * 1024;
const MAX_ITEMS: usize = 2000;
const MAX_IMAGE_BYTES: u64 = 100 * 1024 * 1024;
const MAX_QUANTITY: u64 = 100;
const MAX_SENDER_ID: usize = 64;

/// How long an unanswered request is kept.
const MAX_AGE: Duration = Duration::from_secs(14 * 24 * 60 * 60);

// ───────────────────────────── the command line ─────────────────────────────

/// The manifests named among some arguments: `--cardanvil-print <path>` and
/// `--cardanvil-print=<path>`. Everything else is ignored.
pub fn manifests_from_args<I>(args: I) -> Vec<PathBuf>
where
    I: IntoIterator<Item = OsString>,
{
    let mut manifests = Vec::new();
    let mut args = args.into_iter();
    while let Some(arg) = args.next() {
        if arg == FLAG {
            if let Some(path) = args.next() {
                manifests.push(PathBuf::from(path));
            }
            continue;
        }
        let joined = arg
            .to_str()
            .and_then(|arg| arg.strip_prefix(FLAG))
            .and_then(|rest| rest.strip_prefix('='));
        if let Some(path) = joined.filter(|path| !path.is_empty()) {
            manifests.push(PathBuf::from(path));
        }
    }
    manifests
}

// ──────────────────────────────── the request ───────────────────────────────

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardSize {
    pub width_mm: f64,
    pub height_mm: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Bleed {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub app: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CardRef {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub set: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub collector_number: Option<String>,
}

/// One image, copied into the request's folder.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RequestImage {
    /// Its file name in the request's folder.
    pub file: String,
    pub mime: String,
    pub width_px: u32,
    pub height_px: u32,
    pub bleed_mm: Bleed,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RequestItem {
    /// Its position in the manifest.
    pub index: usize,
    pub front: RequestImage,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub back: Option<RequestImage>,
    pub quantity: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub card: Option<CardRef>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Skipped {
    pub index: usize,
    /// `"front"` or `"back"`.
    pub face: String,
    pub reason: String,
}

/// A print job this app has accepted, as the front end sees it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrintRequest {
    /// This app's own id for it: 32 lower-case hex digits.
    pub id: String,
    /// Milliseconds since the Unix epoch.
    pub received_at: u64,
    pub source: Source,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    pub card_size: CardSize,
    pub items: Vec<RequestItem>,
    pub skipped: Vec<Skipped>,
}

// ─────────────────────────────── the manifest ───────────────────────────────

/// One image as the manifest describes it, before it is looked at.
#[derive(Debug)]
struct ImageDraft {
    path: String,
    width_px: u32,
    height_px: u32,
    bleed_mm: Bleed,
}

#[derive(Debug)]
struct ItemDraft {
    index: usize,
    front: Result<ImageDraft, String>,
    back: Option<Result<ImageDraft, String>>,
    quantity: u32,
    card: Option<CardRef>,
}

#[derive(Debug)]
struct Manifest {
    source: Source,
    title: Option<String>,
    card_size: CardSize,
    items: Vec<ItemDraft>,
}

/// Reads and checks the manifest at `path`, without looking at its images.
fn read_manifest(path: &Path) -> Result<Manifest, String> {
    let metadata = std::fs::metadata(path).map_err(|e| format!("can't read it: {e}"))?;
    if !metadata.is_file() {
        return Err("it isn't a file".to_string());
    }
    if metadata.len() > MAX_MANIFEST_BYTES {
        return Err("it is over 4 MiB".to_string());
    }
    let bytes = std::fs::read(path).map_err(|e| format!("can't read it: {e}"))?;
    parse_manifest(&bytes)
}

fn parse_manifest(bytes: &[u8]) -> Result<Manifest, String> {
    let value: Value = serde_json::from_slice(bytes).map_err(|e| format!("it isn't JSON: {e}"))?;
    let root = value.as_object().ok_or("it isn't a JSON object")?;
    if root.get("kind").and_then(Value::as_str) != Some(KIND) {
        return Err(format!("its kind isn't {KIND}"));
    }
    let version = root
        .get("version")
        .and_then(Value::as_u64)
        .ok_or("it has no version")?;
    if version == 0 || version > SUPPORTED_VERSION {
        return Err(format!(
            "it is version {version}; this app reads up to {SUPPORTED_VERSION}"
        ));
    }
    let id = root.get("id").and_then(Value::as_str).unwrap_or_default();
    if !is_valid_sender_id(id) {
        return Err("its id is missing or invalid".to_string());
    }
    let source = root
        .get("source")
        .and_then(Value::as_object)
        .ok_or("it has no source")?;
    let source = Source {
        app: text(source, "app", 60).ok_or("it names no source app")?,
        version: text(source, "version", 40),
        url: web_url(source, "url"),
    };
    let size = root
        .get("cardSize")
        .and_then(Value::as_object)
        .ok_or("it has no cardSize")?;
    let card_size = CardSize {
        width_mm: number_in(size, "widthMm", 10.0, 500.0)
            .ok_or("its card width is out of range")?,
        height_mm: number_in(size, "heightMm", 10.0, 500.0)
            .ok_or("its card height is out of range")?,
    };
    let items = root
        .get("items")
        .and_then(Value::as_array)
        .ok_or("it has no items")?;
    if items.is_empty() || items.len() > MAX_ITEMS {
        return Err(format!(
            "it has {} items; 1 to {MAX_ITEMS} are allowed",
            items.len()
        ));
    }
    Ok(Manifest {
        source,
        title: text(root, "title", 120),
        card_size,
        items: items.iter().enumerate().map(item_draft).collect(),
    })
}

fn item_draft((index, item): (usize, &Value)) -> ItemDraft {
    let item = item.as_object();
    let image = |key: &str| item.and_then(|item| item.get(key));
    ItemDraft {
        index,
        front: image("front")
            .map(image_draft)
            .unwrap_or_else(|| Err("it has no front image".to_string())),
        back: image("back").map(image_draft),
        quantity: item
            .and_then(|item| item.get("quantity"))
            .and_then(Value::as_u64)
            .map_or(1, |quantity| quantity.clamp(1, MAX_QUANTITY) as u32),
        card: item
            .and_then(|item| item.get("card"))
            .and_then(Value::as_object)
            .and_then(|card| {
                Some(CardRef {
                    name: text(card, "name", 200)?,
                    set: text(card, "set", 16),
                    collector_number: text(card, "collectorNumber", 16),
                })
            }),
    }
}

fn image_draft(value: &Value) -> Result<ImageDraft, String> {
    let image = value.as_object().ok_or("the image isn't an object")?;
    let path = image
        .get("path")
        .and_then(Value::as_str)
        .filter(|path| !path.is_empty())
        .ok_or("the image has no path")?;
    let pixels = |key| {
        image
            .get(key)
            .and_then(Value::as_u64)
            .filter(|n| (1..=100_000).contains(n))
            .map(|n| n as u32)
    };
    let bleed = image
        .get("bleedMm")
        .and_then(Value::as_object)
        .ok_or("the image has no bleed")?;
    Ok(ImageDraft {
        path: path.to_string(),
        width_px: pixels("widthPx").ok_or("the image's width is out of range")?,
        height_px: pixels("heightPx").ok_or("the image's height is out of range")?,
        bleed_mm: Bleed {
            x: number_in(bleed, "x", 0.0, 25.0).ok_or("the image's bleed is out of range")?,
            y: number_in(bleed, "y", 0.0, 25.0).ok_or("the image's bleed is out of range")?,
        },
    })
}

fn is_valid_sender_id(id: &str) -> bool {
    (1..=MAX_SENDER_ID).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

/// A string field, trimmed, without control characters, cut to `max_chars`.
fn text(object: &Map<String, Value>, key: &str, max_chars: usize) -> Option<String> {
    let raw = object.get(key)?.as_str()?;
    let cleaned: String = raw.chars().filter(|c| !c.is_control()).collect();
    let cleaned: String = cleaned.trim().chars().take(max_chars).collect();
    (!cleaned.is_empty()).then_some(cleaned)
}

fn web_url(object: &Map<String, Value>, key: &str) -> Option<String> {
    let url = object.get(key)?.as_str()?.trim();
    let is_web = url.starts_with("https://") || url.starts_with("http://");
    (is_web && url.len() <= 2048).then(|| url.to_string())
}

fn number_in(object: &Map<String, Value>, key: &str, min: f64, max: f64) -> Option<f64> {
    object
        .get(key)?
        .as_f64()
        .filter(|n| n.is_finite() && (min..=max).contains(n))
}

// ──────────────────────────────── the images ────────────────────────────────

/// The image type its first bytes say it is. The extension isn't trusted.
fn sniff(head: &[u8]) -> Option<(&'static str, &'static str)> {
    if head.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some(("image/png", "png"))
    } else if head.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some(("image/jpeg", "jpg"))
    } else {
        None
    }
}

/// Copies the image `draft` names into `dir` as `<stem>.<ext>`, checking it
/// on the way: an absolute path to a PNG or JPEG file of at most 100 MiB.
fn copy_image(draft: &ImageDraft, dir: &Path, stem: &str) -> Result<RequestImage, String> {
    let path = Path::new(&draft.path);
    if !path.is_absolute() {
        return Err("its path isn't absolute".to_string());
    }
    let metadata = std::fs::metadata(path).map_err(|e| format!("can't read it: {e}"))?;
    if !metadata.is_file() {
        return Err("it isn't a file".to_string());
    }
    if metadata.len() > MAX_IMAGE_BYTES {
        return Err("it is over 100 MiB".to_string());
    }
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    File::open(path)
        .and_then(|file| file.take(MAX_IMAGE_BYTES + 1).read_to_end(&mut bytes))
        .map_err(|e| format!("can't read it: {e}"))?;
    if bytes.len() as u64 > MAX_IMAGE_BYTES {
        return Err("it is over 100 MiB".to_string());
    }
    let (mime, extension) = sniff(&bytes).ok_or("it isn't a PNG or JPEG image")?;
    let file = format!("{stem}.{extension}");
    std::fs::write(dir.join(&file), &bytes).map_err(|e| format!("can't copy it: {e}"))?;
    Ok(RequestImage {
        file,
        mime: mime.to_string(),
        width_px: draft.width_px,
        height_px: draft.height_px,
        bleed_mm: draft.bleed_mm,
    })
}

// ─────────────────────────────── the requests ───────────────────────────────

fn is_request_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// A fresh id: two randomly keyed hashes of the time and a counter. It only
/// has to be unlikely to repeat on this machine.
fn new_request_id() -> String {
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let count = COUNTER.fetch_add(1, Ordering::Relaxed);
    let seed = (nanos, count, std::process::id());
    let a = RandomState::new().hash_one(seed);
    let b = RandomState::new().hash_one(seed);
    format!("{a:016x}{b:016x}")
}

fn now_ms(now: SystemTime) -> u64 {
    now.duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn request_path(dir: &Path, id: &str) -> PathBuf {
    dir.join(format!("{id}.json"))
}

/// Writes a request to its file atomically: a temporary file, then a rename.
fn save(dir: &Path, request: &PrintRequest) -> Result<(), String> {
    let path = request_path(dir, &request.id);
    let temporary = dir.join(format!("{}.json.tmp", request.id));
    let json = serde_json::to_vec(request).map_err(|e| e.to_string())?;
    let written = File::create(&temporary).and_then(|mut file| {
        file.write_all(&json)?;
        file.sync_all()
    });
    if let Err(e) = written.and_then(|()| std::fs::rename(&temporary, &path)) {
        let _ = std::fs::remove_file(&temporary);
        return Err(e.to_string());
    }
    Ok(())
}

/// Takes the manifest at `manifest`: checks it, copies its images and keeps
/// the request in `dir`, then deletes the manifest — Card Anvil's receipt.
/// A manifest that is rejected is left where it is.
fn accept(manifest_path: &Path, dir: &Path, now: SystemTime) -> Result<PrintRequest, String> {
    let manifest = read_manifest(manifest_path)?;
    let id = new_request_id();
    let images = dir.join(&id);
    std::fs::create_dir_all(&images).map_err(|e| e.to_string())?;

    let mut items = Vec::new();
    let mut skipped = Vec::new();
    for draft in manifest.items {
        let skip = |face: &str, reason: String| Skipped {
            index: draft.index,
            face: face.to_string(),
            reason,
        };
        let front = draft
            .front
            .and_then(|front| copy_image(&front, &images, &format!("{}-front", draft.index)));
        let front = match front {
            Ok(front) => front,
            Err(reason) => {
                skipped.push(skip("front", reason));
                continue;
            }
        };
        let back = match draft.back.map(|back| {
            back.and_then(|back| copy_image(&back, &images, &format!("{}-back", draft.index)))
        }) {
            Some(Ok(back)) => Some(back),
            Some(Err(reason)) => {
                skipped.push(skip("back", reason));
                None
            }
            None => None,
        };
        items.push(RequestItem {
            index: draft.index,
            front,
            back,
            quantity: draft.quantity,
            card: draft.card,
        });
    }

    let request = PrintRequest {
        id,
        received_at: now_ms(now),
        source: manifest.source,
        title: manifest.title,
        card_size: manifest.card_size,
        items,
        skipped,
    };
    if let Err(error) = save(dir, &request) {
        let _ = std::fs::remove_dir_all(&images);
        return Err(error);
    }
    // The receipt. A manifest that can't be deleted leaves Card Anvil
    // thinking nothing arrived, so the request goes too.
    if let Err(error) = std::fs::remove_file(manifest_path) {
        let _ = delete_saved(dir, std::slice::from_ref(&request.id));
        return Err(format!("can't delete the manifest: {error}"));
    }
    Ok(request)
}

/// Every request kept in `dir`, oldest first. One older than `MAX_AGE` is
/// deleted, as is one that can't be read.
fn load_saved_from(dir: &Path, now: SystemTime) -> Vec<PrintRequest> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut requests = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        let id = match path.file_name().and_then(|name| name.to_str()) {
            Some(name) => match name.strip_suffix(".json") {
                Some(id) if is_request_id(id) => id.to_string(),
                _ => continue,
            },
            None => continue,
        };
        let request = std::fs::read(&path)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<PrintRequest>(&bytes).ok())
            .filter(|request| request.id == id);
        let expired = request.as_ref().is_none_or(|request| {
            now_ms(now).saturating_sub(request.received_at) > MAX_AGE.as_millis() as u64
        });
        match request {
            Some(request) if !expired => requests.push(request),
            _ => {
                let _ = delete_saved(dir, &[id]);
            }
        }
    }
    requests.sort_by_key(|request| request.received_at);
    requests
}

/// Deletes the requests `ids` and their images. Ids that aren't request ids
/// are ignored, so nothing outside `dir` can be named.
fn delete_saved(dir: &Path, ids: &[String]) -> Result<(), String> {
    let mut failed = None;
    for id in ids.iter().filter(|id| is_request_id(id)) {
        for result in [
            std::fs::remove_file(request_path(dir, id)),
            std::fs::remove_dir_all(dir.join(id)),
        ] {
            match result {
                Ok(()) => {}
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => {
                    failed.get_or_insert(e.to_string());
                }
            }
        }
    }
    failed.map_or(Ok(()), Err)
}

/// The bytes of one image of a kept request. Only files the request names,
/// in its own folder, are read.
fn read_image(
    dir: &Path,
    request: &PrintRequest,
    index: usize,
    face: &str,
) -> Result<Vec<u8>, String> {
    let item = request
        .items
        .iter()
        .find(|item| item.index == index)
        .ok_or("no such card")?;
    let image = match face {
        "front" => &item.front,
        "back" => item.back.as_ref().ok_or("the card has no back")?,
        _ => return Err(format!("no such face: {face}")),
    };
    std::fs::read(dir.join(&request.id).join(&image.file)).map_err(|e| e.to_string())
}

// ──────────────────────────────── the app ───────────────────────────────────

/// Whether the front end has asked for pending requests, so new ones are
/// emitted to it rather than only queued.
static FRONTEND_READY: AtomicBool = AtomicBool::new(false);

static PENDING: Mutex<Vec<PrintRequest>> = Mutex::new(Vec::new());

fn pending() -> MutexGuard<'static, Vec<PrintRequest>> {
    PENDING
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn requests_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("cardanvil-print"))
}

fn enqueue(app: &tauri::AppHandle, request: PrintRequest) {
    {
        let mut pending = pending();
        if pending.iter().any(|queued| queued.id == request.id) {
            return;
        }
        pending.push(request.clone());
    }
    if FRONTEND_READY.load(Ordering::SeqCst) {
        let _ = app.emit(REQUEST_EVENT, &request);
    }
}

fn bring_forward(app: &tauri::AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

/// Takes the manifests named on a command line, off the main thread. A
/// rejected one is logged and left in place, which tells Card Anvil.
pub fn receive(app: &tauri::AppHandle, manifests: Vec<PathBuf>) {
    if manifests.is_empty() {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let Ok(dir) = requests_dir(&app) else {
            return;
        };
        if let Err(error) = std::fs::create_dir_all(&dir) {
            eprintln!(
                "Card Anvil print job: can't make {}: {error}",
                dir.display()
            );
            return;
        }
        let mut any = false;
        for manifest in manifests {
            match accept(&manifest, &dir, SystemTime::now()) {
                Ok(request) => {
                    any = true;
                    enqueue(&app, request);
                }
                Err(reason) => {
                    eprintln!(
                        "Card Anvil print job: rejected {}: {reason}",
                        manifest.display()
                    );
                }
            }
        }
        if any {
            bring_forward(&app);
        }
    });
}

/// Queues the requests an earlier run left unanswered. Called once at
/// startup, before any new one is received.
pub fn load_saved(app: &tauri::AppHandle) {
    let Ok(dir) = requests_dir(app) else {
        return;
    };
    for request in load_saved_from(&dir, SystemTime::now()) {
        enqueue(app, request);
    }
}

/// Every unanswered request. Marks the front end ready for new ones; doesn't
/// drain, so a reload loses nothing.
#[tauri::command]
pub fn cardanvil_print_pending() -> Vec<PrintRequest> {
    FRONTEND_READY.store(true, Ordering::SeqCst);
    pending().clone()
}

/// One image's bytes: `face` is `"front"` or `"back"`.
#[tauri::command]
pub async fn cardanvil_print_read_image(
    app: tauri::AppHandle,
    id: String,
    index: usize,
    face: String,
) -> Result<tauri::ipc::Response, String> {
    let request = pending()
        .iter()
        .find(|request| request.id == id)
        .cloned()
        .ok_or("no such request")?;
    let dir = requests_dir(&app)?;
    let bytes =
        tauri::async_runtime::spawn_blocking(move || read_image(&dir, &request, index, &face))
            .await
            .map_err(|e| e.to_string())??;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Forgets requests and deletes their files, once the user has answered.
#[tauri::command]
pub fn cardanvil_print_resolve(app: tauri::AppHandle, ids: Vec<String>) -> Result<(), String> {
    pending().retain(|request| !ids.contains(&request.id));
    delete_saved(&requests_dir(&app)?, &ids)
}

#[cfg(test)]
mod tests {
    use super::*;

    const FIXTURE: &str = include_str!(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/tests/fixtures/print-job-v1.cardanvil-print"
    ));

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR\0\0\x0c\xc0\0\0\x11\x58";
    const JPEG: &[u8] = &[0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10];

    struct TempDir(PathBuf);

    impl TempDir {
        fn new(name: &str) -> Self {
            let dir = std::env::temp_dir().join(format!(
                "print-my-proxy-cardanvil-{}-{name}",
                std::process::id()
            ));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }

        fn file(&self, name: &str, bytes: &[u8]) -> PathBuf {
            let path = self.0.join(name);
            std::fs::write(&path, bytes).unwrap();
            path
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    /// The fixture, with its images moved into `dir`.
    fn fixture_in(dir: &TempDir) -> Value {
        let mut manifest: Value = serde_json::from_str(FIXTURE).unwrap();
        for item in manifest["items"].as_array_mut().unwrap() {
            for face in ["front", "back"] {
                let Some(image) = item.get_mut(face) else {
                    continue;
                };
                let original = image["path"].as_str().unwrap().to_string();
                let name = original.rsplit('\\').next().unwrap();
                let bytes = if name.ends_with(".jpeg") { JPEG } else { PNG };
                let path = dir.file(name, bytes);
                image["path"] = Value::String(path.to_string_lossy().into_owned());
            }
        }
        manifest
    }

    fn write_manifest(dir: &TempDir, manifest: &Value) -> PathBuf {
        dir.file("job.cardanvil-print", manifest.to_string().as_bytes())
    }

    fn os(args: &[&str]) -> Vec<OsString> {
        args.iter().map(OsString::from).collect()
    }

    #[test]
    fn finds_the_flag_in_both_forms() {
        assert_eq!(
            manifests_from_args(os(&[
                "--cardanvil-print",
                "a.cardanvil-print",
                "--other",
                "--cardanvil-print=b"
            ])),
            [PathBuf::from("a.cardanvil-print"), PathBuf::from("b")]
        );
        assert!(manifests_from_args(os(&["--cardanvil-print="])).is_empty());
        assert!(manifests_from_args(os(&["card.png", "--inbox", "x"])).is_empty());
    }

    #[test]
    fn reads_the_fixture() {
        let manifest = parse_manifest(FIXTURE.as_bytes()).unwrap();
        assert_eq!(manifest.source.app, "Card Anvil");
        assert_eq!(manifest.source.version.as_deref(), Some("1.4.0"));
        assert_eq!(manifest.title.as_deref(), Some("Karn's Workshop"));
        assert_eq!(
            manifest.card_size,
            CardSize {
                width_mm: 63.0,
                height_mm: 88.0
            }
        );
        assert_eq!(manifest.items.len(), 2);
        let first = &manifest.items[0];
        assert_eq!(first.quantity, 4);
        assert_eq!(
            first.card.as_ref().unwrap().collector_number.as_deref(),
            Some("161")
        );
        let front = first.front.as_ref().unwrap();
        assert_eq!((front.width_px, front.height_px), (3264, 4440));
        assert_eq!(front.bleed_mm, Bleed { x: 3.044, y: 2.99 });
        assert!(first.back.as_ref().unwrap().is_ok());
        assert_eq!(manifest.items[1].quantity, 1);
        assert!(manifest.items[1].back.is_none());
    }

    #[test]
    fn rejects_manifests_it_cannot_read() {
        let fixture: Value = serde_json::from_str(FIXTURE).unwrap();
        let with = |key: &str, value: Value| {
            let mut manifest = fixture.clone();
            manifest[key] = value;
            serde_json::to_vec(&manifest).unwrap()
        };
        assert!(parse_manifest(b"not json").is_err());
        assert!(parse_manifest(&with("kind", "cardanvil.inbox".into())).is_err());
        assert!(parse_manifest(&with("version", 2.into())).is_err());
        assert!(parse_manifest(&with("id", "../../x".into())).is_err());
        assert!(parse_manifest(&with("source", serde_json::json!({}))).is_err());
        assert!(parse_manifest(&with(
            "cardSize",
            serde_json::json!({ "widthMm": 1, "heightMm": 88 })
        ))
        .is_err());
        assert!(parse_manifest(&with("items", serde_json::json!([]))).is_err());
        // Unknown fields are ignored.
        assert!(parse_manifest(&with("somethingNew", true.into())).is_ok());
    }

    #[test]
    fn accepts_a_job_and_deletes_the_manifest() {
        let dir = TempDir::new("accept");
        let requests = dir.0.join("requests");
        let manifest = write_manifest(&dir, &fixture_in(&dir));

        let request = accept(&manifest, &requests, SystemTime::now()).unwrap();

        assert!(!manifest.exists(), "the receipt");
        assert!(is_request_id(&request.id));
        assert_eq!(request.items.len(), 2);
        assert!(request.skipped.is_empty());
        let first = &request.items[0];
        assert_eq!(first.front.file, "0-front.png");
        assert_eq!(first.back.as_ref().unwrap().file, "0-back.jpg");
        assert_eq!(first.back.as_ref().unwrap().mime, "image/jpeg");
        // The images are copies: Card Anvil deletes its own once it has the receipt.
        std::fs::remove_file(dir.0.join("Lightning Bolt.png")).unwrap();
        assert_eq!(read_image(&requests, &request, 0, "front").unwrap(), PNG);
        assert!(read_image(&requests, &request, 1, "back").is_err());
        assert!(read_image(&requests, &request, 0, "../x").is_err());

        let saved = load_saved_from(&requests, SystemTime::now());
        assert_eq!(saved, std::slice::from_ref(&request));
        delete_saved(&requests, std::slice::from_ref(&request.id)).unwrap();
        assert!(load_saved_from(&requests, SystemTime::now()).is_empty());
        assert!(!requests.join(&request.id).exists());
    }

    #[test]
    fn skips_cards_whose_images_fail_and_keeps_the_rest() {
        let dir = TempDir::new("skip");
        let mut manifest = fixture_in(&dir);
        manifest["items"][0]["back"]["path"] =
            Value::String(dir.file("notes.jpeg", b"hello").to_string_lossy().into());
        manifest["items"][1]["front"]["path"] = "relative.png".into();
        let path = write_manifest(&dir, &manifest);

        let request = accept(&path, &dir.0.join("requests"), SystemTime::now()).unwrap();

        assert_eq!(request.items.len(), 1);
        assert!(
            request.items[0].back.is_none(),
            "a bad back loses only the back"
        );
        let skipped: Vec<_> = request
            .skipped
            .iter()
            .map(|s| (s.index, s.face.as_str()))
            .collect();
        assert_eq!(skipped, [(0, "back"), (1, "front")]);
    }

    #[test]
    fn leaves_a_rejected_manifest_in_place() {
        let dir = TempDir::new("reject");
        let mut manifest = fixture_in(&dir);
        manifest["version"] = 99.into();
        let path = write_manifest(&dir, &manifest);

        assert!(accept(&path, &dir.0.join("requests"), SystemTime::now()).is_err());
        assert!(
            path.exists(),
            "Card Anvil reads a manifest left in place as a refusal"
        );
    }

    #[test]
    fn drops_requests_older_than_two_weeks() {
        let dir = TempDir::new("expire");
        let requests = dir.0.join("requests");
        let path = write_manifest(&dir, &fixture_in(&dir));
        let request = accept(&path, &requests, SystemTime::now()).unwrap();

        let later = SystemTime::now() + MAX_AGE + Duration::from_secs(60);
        assert!(load_saved_from(&requests, later).is_empty());
        assert!(!requests.join(&request.id).exists());
    }

    #[test]
    fn deletes_nothing_but_requests() {
        let dir = TempDir::new("delete");
        let other = dir.file("keep.json", b"{}");
        delete_saved(&dir.0, &["keep".to_string(), "..".to_string()]).unwrap();
        assert!(other.exists());
    }

    #[test]
    fn request_ids_are_fresh_hex() {
        let a = new_request_id();
        let b = new_request_id();
        assert!(is_request_id(&a) && is_request_id(&b));
        assert_ne!(a, b);
    }
}
