//! Saving exports on desktop: the file streams in, straight to disk.
//!
//! A webview can't hand over a multi-gigabyte file in one call: reading it
//! into one array fails, and so does sending that array here. So the front
//! end first asks where to save (`save_file_open`), then sends the file's
//! bytes a few megabytes at a time as it makes them. They go to
//! `<name>.part` beside the chosen path, which becomes the file once the last
//! write is in, so a failed or cancelled save leaves nothing behind.
//!
//! PDF exports don't come through here: `pdf_job.rs` merges their pages
//! itself.

use std::collections::HashMap;
use std::fs::File;
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};

use crate::io_error::{describe, describe_create, describe_replace};
use crate::pdf_job::part_path;

/// The front end sends a few megabytes at a time; a bound on one write.
const MAX_WRITE_BYTES: usize = 256 * 1024 * 1024;

type Result<T> = std::result::Result<T, String>;

/// A file being written: the `.part` until it's finished.
pub struct SaveFile {
    out: Option<BufWriter<File>>,
    part: PathBuf,
    dest: PathBuf,
}

impl SaveFile {
    pub fn create(dest: &Path) -> Result<Self> {
        let part = part_path(dest)?;
        let file = File::create(&part).map_err(describe_create)?;
        Ok(Self {
            out: Some(BufWriter::with_capacity(1024 * 1024, file)),
            part,
            dest: dest.to_path_buf(),
        })
    }

    pub fn write(&mut self, bytes: &[u8]) -> Result<()> {
        if bytes.len() > MAX_WRITE_BYTES {
            return Err("write is too large".into());
        }
        let out = self.out.as_mut().ok_or("the file is closed")?;
        out.write_all(bytes).map_err(describe)
    }

    /// Puts the file where it was asked for.
    pub fn finish(mut self) -> Result<()> {
        let out = self.out.take().ok_or("the file is closed")?;
        let result = (|| {
            let file = out.into_inner().map_err(|e| describe(e.into_error()))?;
            file.sync_all().map_err(describe)?;
            drop(file);
            std::fs::rename(&self.part, &self.dest).map_err(describe_replace)
        })();
        if result.is_err() {
            let _ = std::fs::remove_file(&self.part);
        }
        result
    }
}

impl Drop for SaveFile {
    /// Unfinished (cancelled, failed, or abandoned): the part goes.
    fn drop(&mut self) {
        if let Some(out) = self.out.take() {
            drop(out);
            let _ = std::fs::remove_file(&self.part);
        }
    }
}

// ──────────────────────────────── the Tauri side ───────────────────────────────

type Files = HashMap<u32, Arc<Mutex<SaveFile>>>;

static FILES: Mutex<Option<Files>> = Mutex::new(None);

fn files() -> MutexGuard<'static, Option<Files>> {
    FILES
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn get(id: u32) -> Result<Arc<Mutex<SaveFile>>> {
    files()
        .as_ref()
        .and_then(|files| files.get(&id).cloned())
        .ok_or_else(|| "no such file".into())
}

fn take(id: u32) -> Result<SaveFile> {
    let file = files()
        .as_mut()
        .and_then(|files| files.remove(&id))
        .ok_or("no such file")?;
    // A write still in progress holds the other reference; wait it out.
    let file = Arc::into_inner(file).ok_or("the file is still being written")?;
    Ok(file
        .into_inner()
        .unwrap_or_else(|poisoned| poisoned.into_inner()))
}

/// Asks where to save `file_name`, and opens that file for writing. Resolves
/// to null if the user cancelled.
#[tauri::command]
pub async fn save_file_open(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    file_name: String,
) -> Result<Option<u32>> {
    use tauri_plugin_dialog::DialogExt;

    let extension = Path::new(&file_name)
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_owned);
    let picked = tauri::async_runtime::spawn_blocking(move || {
        let mut dialog = app
            .dialog()
            .file()
            .set_parent(&window)
            .set_file_name(file_name);
        if let Some(extension) = &extension {
            dialog = dialog.add_filter(extension.to_uppercase(), &[extension.as_str()]);
        }
        dialog.blocking_save_file()
    })
    .await
    .map_err(|e| e.to_string())?;
    let Some(dest) = picked else {
        return Ok(None);
    };
    let dest = dest.into_path().map_err(|e| e.to_string())?;
    let file = SaveFile::create(&dest)?;

    static NEXT: AtomicU32 = AtomicU32::new(1);
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    files()
        .get_or_insert_with(HashMap::new)
        .insert(id, Arc::new(Mutex::new(file)));
    Ok(Some(id))
}

/// The next bytes of a file, as a raw body named by the `x-save-file` header.
#[tauri::command(async)]
pub fn save_file_write(request: tauri::ipc::Request<'_>) -> Result<()> {
    let id: u32 = request
        .headers()
        .get("x-save-file")
        .and_then(|value| value.to_str().ok())
        .ok_or("missing x-save-file")?
        .parse()
        .map_err(|_| "bad file id")?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected the file's bytes".into());
    };
    let file = get(id)?;
    let mut file = file.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    file.write(bytes)
}

/// Completes the file: it appears where the user chose.
#[tauri::command(async)]
pub fn save_file_close(id: u32) -> Result<()> {
    take(id)?.finish()
}

/// Drops what was written.
#[tauri::command(async)]
pub fn save_file_abort(id: u32) {
    // Dropping it deletes the part.
    let _ = take(id);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "print-my-proxy-save-file-{name}-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn writes_in_pieces_then_moves_into_place() {
        let dir = temp_dir("finish");
        let dest = dir.join("bundle.zip");
        let mut file = SaveFile::create(&dest).unwrap();
        file.write(b"PK").unwrap();
        file.write(b"\x03\x04rest").unwrap();
        assert!(!dest.exists());
        assert!(part_path(&dest).unwrap().exists());

        file.finish().unwrap();
        assert_eq!(std::fs::read(&dest).unwrap(), b"PK\x03\x04rest");
        assert!(!part_path(&dest).unwrap().exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_unfinished_file_leaves_nothing() {
        let dir = temp_dir("drop");
        let dest = dir.join("bundle.zip");
        let mut file = SaveFile::create(&dest).unwrap();
        file.write(b"partial").unwrap();
        drop(file);
        assert!(!dest.exists());
        assert!(!part_path(&dest).unwrap().exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn replaces_an_existing_file_only_when_finished() {
        let dir = temp_dir("replace");
        let dest = dir.join("bundle.zip");
        std::fs::write(&dest, b"old").unwrap();

        let mut file = SaveFile::create(&dest).unwrap();
        file.write(b"new").unwrap();
        drop(file);
        assert_eq!(std::fs::read(&dest).unwrap(), b"old");

        let mut file = SaveFile::create(&dest).unwrap();
        file.write(b"new").unwrap();
        file.finish().unwrap();
        assert_eq!(std::fs::read(&dest).unwrap(), b"new");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_read_only_file_is_not_replaced() {
        let dir = temp_dir("read-only");
        let dest = dir.join("bundle.zip");
        std::fs::write(&dest, b"old").unwrap();
        let mut permissions = std::fs::metadata(&dest).unwrap().permissions();
        permissions.set_readonly(true);
        std::fs::set_permissions(&dest, permissions.clone()).unwrap();

        let mut file = SaveFile::create(&dest).unwrap();
        file.write(b"new").unwrap();
        let result = file.finish();
        #[allow(clippy::permissions_set_readonly_false)]
        permissions.set_readonly(false);
        std::fs::set_permissions(&dest, permissions).unwrap();

        // Unix renames over a read-only file; Windows refuses.
        if cfg!(windows) {
            assert_eq!(result, Err(crate::io_error::FILE_IN_USE.into()));
            assert_eq!(std::fs::read(&dest).unwrap(), b"old");
            assert!(!part_path(&dest).unwrap().exists());
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// As a PDF viewer has the file it shows open: shared for reading only.
    #[cfg(windows)]
    #[test]
    fn a_file_open_elsewhere_is_not_replaced() {
        use std::os::windows::fs::OpenOptionsExt;
        const FILE_SHARE_READ: u32 = 1;

        let dir = temp_dir("in-use");
        let dest = dir.join("cards.pdf");
        std::fs::write(&dest, b"old").unwrap();
        let viewer = std::fs::OpenOptions::new()
            .read(true)
            .share_mode(FILE_SHARE_READ)
            .open(&dest)
            .unwrap();

        let mut file = SaveFile::create(&dest).unwrap();
        file.write(b"new").unwrap();
        assert_eq!(file.finish(), Err(crate::io_error::FILE_IN_USE.into()));
        drop(viewer);
        assert_eq!(std::fs::read(&dest).unwrap(), b"old");
        assert!(!part_path(&dest).unwrap().exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn refuses_an_oversized_write() {
        let dir = temp_dir("oversized");
        let mut file = SaveFile::create(&dir.join("x.bin")).unwrap();
        assert!(file.write(&vec![0; MAX_WRITE_BYTES + 1]).is_err());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
