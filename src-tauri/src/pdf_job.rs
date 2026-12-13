//! PDF exports on desktop: pages stream in, one file goes out.
//!
//! A webview can't hold a multi-gigabyte PDF: pdf-lib builds the whole file
//! as one array, and Chromium and WebKit both cap how large that can get. So
//! on desktop each page leaves the page as soon as its worker has made it —
//! a small PDF of its own, kept as `<cache>/pdf-jobs/<job>/<index>.pdf` — and
//! when the last one is in, this side asks where to save and writes a single
//! PDF there, one page at a time. Memory stays near the size of one page
//! however large the export is.
//!
//! The front end also sends a "head": a PDF without pages that carries the
//! layout manifest attachment (see `attachManifest` in the front end). Its
//! catalog entries other than the page tree — the attachment's name tree —
//! become the merged document's, so a re-import finds the manifest.
//!
//! The merge and the checks are plain functions over bytes and paths so they
//! can be tested without an `AppHandle`; the Tauri layer at the bottom only
//! keeps the jobs, shows the dialog and reports progress.

use std::collections::{HashMap, HashSet, VecDeque};
use std::fs::File;
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Mutex, MutexGuard};

use lopdf::{Dictionary, Document, Object, ObjectId, Writer};
use serde::Serialize;
use tauri::Manager;

/// Far more pages than any project; a bound on what the page can make us keep.
const MAX_PAGES: u32 = 100_000;

/// One generated page is a few megabytes, a few hundred at very high DPI.
const MAX_PART_BYTES: usize = 1024 * 1024 * 1024;

/// The part the head arrives as, in place of a page index.
const HEAD_PART: &str = "head";

/// Catalog and page-tree root of the merged document; everything else is
/// numbered after them as it is written.
const CATALOG_ID: u32 = 1;
const PAGES_ID: u32 = 2;

/// Attributes a page can inherit from its ancestors in the page tree (ISO
/// 32000-1, 7.7.3.4). Written onto the page itself, since its new parent has
/// none of them.
const INHERITABLE: [&[u8]; 4] = [b"Resources", b"MediaBox", b"CropBox", b"Rotate"];

type Result<T> = std::result::Result<T, String>;

// ───────────────────────────────── the parts ────────────────────────────────

/// Which part of a job some bytes are: a page or the head.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Part {
    Head,
    Page(u32),
}

impl Part {
    pub fn parse(value: &str) -> Result<Self> {
        if value == HEAD_PART {
            return Ok(Self::Head);
        }
        let index: u32 = value.parse().map_err(|_| "not a page index")?;
        if index >= MAX_PAGES {
            return Err("page index out of range".into());
        }
        Ok(Self::Page(index))
    }

    pub fn path(self, dir: &Path) -> PathBuf {
        match self {
            Self::Head => dir.join("head.pdf"),
            Self::Page(index) => dir.join(format!("{index}.pdf")),
        }
    }
}

/// Bytes the front end sent as a part: they have to look like a PDF.
pub fn check_part(bytes: &[u8]) -> Result<()> {
    if bytes.len() > MAX_PART_BYTES {
        return Err("part is too large".into());
    }
    if !bytes.starts_with(b"%PDF-") {
        return Err("part is not a PDF".into());
    }
    Ok(())
}

// ───────────────────────────────── the merge ────────────────────────────────

/// A writer that knows how far into the file it is, for the xref.
struct Counting<W: Write> {
    inner: W,
    written: u64,
}

impl<W: Write> Write for Counting<W> {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        let n = self.inner.write(buf)?;
        self.written += n as u64;
        Ok(n)
    }

    fn flush(&mut self) -> std::io::Result<()> {
        self.inner.flush()
    }
}

/// Writes a PDF object by object. Ids are handed out as objects are reached,
/// so they run without gaps from 1 to the last one written.
struct MergeWriter<W: Write> {
    out: Counting<W>,
    /// Byte offset of each object, by id; 0 until it is written.
    offsets: Vec<u64>,
    kids: Vec<Object>,
}

impl<W: Write> MergeWriter<W> {
    fn new(out: W) -> Result<Self> {
        let mut out = Counting {
            inner: out,
            written: 0,
        };
        // The binary comment tells transfer tools the file isn't text.
        out.write_all(b"%PDF-1.7\n%\xE2\xE3\xCF\xD3\n")
            .map_err(|e| e.to_string())?;
        Ok(Self {
            out,
            // Index 0 is the free head of the xref; the catalog and the page
            // tree are reserved and written last.
            offsets: vec![0, 0, 0],
            kids: Vec::new(),
        })
    }

    fn reserve(&mut self) -> u32 {
        self.offsets.push(0);
        (self.offsets.len() - 1) as u32
    }

    fn write_object(&mut self, id: u32, mut object: Object) -> Result<()> {
        // A length may be an indirect object that isn't copied, and is only
        // right for the bytes as they were read; state it outright.
        if let Object::Stream(stream) = &mut object {
            stream
                .dict
                .set("Length", Object::Integer(stream.content.len() as i64));
        }
        self.offsets[id as usize] = self.out.written;
        let io = |e: std::io::Error| e.to_string();
        write!(
            self.out,
            "{id} 0 obj\n{}",
            if Writer::need_separator(&object) {
                " "
            } else {
                ""
            }
        )
        .map_err(io)?;
        Writer::write_object(&mut self.out, &object).map_err(io)?;
        write!(
            self.out,
            "{}\nendobj\n",
            if Writer::need_end_separator(&object) {
                " "
            } else {
                ""
            }
        )
        .map_err(io)
    }

    /// Appends every page of `doc`, in order.
    fn add_document(&mut self, mut doc: Document) -> Result<()> {
        let page_ids: Vec<ObjectId> = doc.page_iter().collect();
        let mut copier = Copier::new(&page_ids);
        for page_id in page_ids {
            let mut page = page_with_inherited(&doc, page_id)?;
            page.remove(b"Parent");
            let new_id = copier.assign(self, page_id);
            copier.current_page = Some(page_id);
            let mut page = Object::Dictionary(page);
            copier.map(self, &doc, &mut page);
            if let Object::Dictionary(dict) = &mut page {
                dict.set("Parent", Object::Reference((PAGES_ID, 0)));
            }
            doc.objects.remove(&page_id);
            self.write_object(new_id, page)?;
            copier.drain(self, &mut doc)?;
            self.kids.push(Object::Reference((new_id, 0)));
        }
        Ok(())
    }

    /// The head's catalog entries, minus its page tree, with what they reach
    /// written out; and its document information dictionary.
    fn add_head(&mut self, mut doc: Document) -> Result<(Dictionary, Option<Object>)> {
        let mut catalog = doc.catalog().map_err(|e| e.to_string())?.clone();
        catalog.remove(b"Type");
        catalog.remove(b"Pages");
        let mut copier = Copier::new(&[]);
        let mut catalog = Object::Dictionary(catalog);
        copier.map(self, &doc, &mut catalog);
        let mut info = doc.trailer.get(b"Info").ok().cloned();
        if let Some(info) = &mut info {
            copier.map(self, &doc, info);
        }
        copier.drain(self, &mut doc)?;
        match catalog {
            Object::Dictionary(catalog) => Ok((catalog, info)),
            _ => unreachable!(),
        }
    }

    /// The page tree, the catalog, the cross-reference stream and the trailer.
    fn finish(mut self, extra_catalog: Dictionary, info: Option<Object>) -> Result<W> {
        let count = self.kids.len() as i64;
        let kids = std::mem::take(&mut self.kids);
        self.write_object(
            PAGES_ID,
            Object::Dictionary(Dictionary::from_iter([
                ("Type", Object::Name(b"Pages".to_vec())),
                ("Kids", Object::Array(kids)),
                ("Count", Object::Integer(count)),
            ])),
        )?;

        let mut catalog = extra_catalog;
        catalog.set("Type", Object::Name(b"Catalog".to_vec()));
        catalog.set("Pages", Object::Reference((PAGES_ID, 0)));
        self.write_object(CATALOG_ID, Object::Dictionary(catalog))?;

        // A cross-reference stream rather than a table: a table's offsets
        // stop at ten digits, about 9.3 GB.
        let xref_id = self.reserve();
        let xref_offset = self.out.written;
        self.offsets[xref_id as usize] = xref_offset;
        const W: [usize; 3] = [1, 5, 2];
        let mut rows = Vec::with_capacity(self.offsets.len() * 8);
        // Object 0: the head of the free list.
        rows.extend_from_slice(&[0, 0, 0, 0, 0, 0, 0xFF, 0xFF]);
        for (id, &offset) in self.offsets.iter().enumerate().skip(1) {
            if offset == 0 || offset >= 1 << 40 {
                return Err(format!("object {id} has no usable offset"));
            }
            rows.push(1);
            rows.extend_from_slice(&offset.to_be_bytes()[3..]);
            rows.extend_from_slice(&[0, 0]);
        }
        let mut dict = Dictionary::from_iter([
            ("Type", Object::Name(b"XRef".to_vec())),
            ("Size", Object::Integer(self.offsets.len() as i64)),
            (
                "W",
                Object::Array(W.iter().map(|&w| Object::Integer(w as i64)).collect()),
            ),
            ("Root", Object::Reference((CATALOG_ID, 0))),
        ]);
        if let Some(info) = info {
            dict.set("Info", info);
        }
        self.write_object(
            xref_id,
            Object::Stream(lopdf::Stream::new(dict, rows).with_compression(false)),
        )?;
        write!(self.out, "startxref\n{xref_offset}\n%%EOF\n").map_err(|e| e.to_string())?;
        self.out.flush().map_err(|e| e.to_string())?;
        Ok(self.out.inner)
    }
}

/// Copies the objects one document's roots reach, renumbering them into the
/// merged file.
struct Copier {
    ids: HashMap<ObjectId, u32>,
    queue: VecDeque<(ObjectId, u32)>,
    /// This document's pages: a reference to one is only kept from the page
    /// itself. Anything else would drag in its page tree.
    pages: HashSet<ObjectId>,
    current_page: Option<ObjectId>,
}

impl Copier {
    fn new(pages: &[ObjectId]) -> Self {
        Self {
            ids: HashMap::new(),
            queue: VecDeque::new(),
            pages: pages.iter().copied().collect(),
            current_page: None,
        }
    }

    fn assign<W: Write>(&mut self, writer: &mut MergeWriter<W>, old: ObjectId) -> u32 {
        *self.ids.entry(old).or_insert_with(|| writer.reserve())
    }

    /// Whether a reference to `id` may be followed: not to another page, nor
    /// to the document's page tree or catalog.
    fn may_follow(&self, doc: &Document, id: ObjectId) -> bool {
        if self.pages.contains(&id) {
            return self.current_page == Some(id);
        }
        let Some(Object::Dictionary(dict)) = doc.objects.get(&id) else {
            return doc.objects.contains_key(&id) || self.ids.contains_key(&id);
        };
        !matches!(
            dict.get(b"Type").and_then(Object::as_name),
            Ok(b"Pages" | b"Page" | b"Catalog")
        )
    }

    /// Rewrites every reference in `object` to its new id, queueing the
    /// objects not seen yet. A reference that can't be followed becomes null.
    fn map<W: Write>(&mut self, writer: &mut MergeWriter<W>, doc: &Document, object: &mut Object) {
        match object {
            Object::Reference(old) => {
                let old = *old;
                if let Some(&new) = self.ids.get(&old) {
                    *object = Object::Reference((new, 0));
                } else if self.may_follow(doc, old) {
                    let new = self.assign(writer, old);
                    self.queue.push_back((old, new));
                    *object = Object::Reference((new, 0));
                } else {
                    *object = Object::Null;
                }
            }
            Object::Array(items) => {
                for item in items {
                    self.map(writer, doc, item);
                }
            }
            Object::Dictionary(dict) => {
                for (_, value) in dict.iter_mut() {
                    self.map(writer, doc, value);
                }
            }
            Object::Stream(stream) => {
                for (_, value) in stream.dict.iter_mut() {
                    self.map(writer, doc, value);
                }
            }
            _ => {}
        }
    }

    /// Writes everything queued, and whatever that reaches in turn. Objects
    /// are taken out of `doc` as they go, so each image is held once.
    fn drain<W: Write>(&mut self, writer: &mut MergeWriter<W>, doc: &mut Document) -> Result<()> {
        while let Some((old, new)) = self.queue.pop_front() {
            let mut object = doc.objects.remove(&old).unwrap_or(Object::Null);
            self.map(writer, doc, &mut object);
            writer.write_object(new, object)?;
        }
        Ok(())
    }
}

/// The page's dictionary with what it inherits from its ancestors filled in.
fn page_with_inherited(doc: &Document, page_id: ObjectId) -> Result<Dictionary> {
    let mut page = doc
        .get_dictionary(page_id)
        .map_err(|e| e.to_string())?
        .clone();
    let mut seen = HashSet::from([page_id]);
    let mut parent = page.get(b"Parent").and_then(Object::as_reference).ok();
    while let Some(id) = parent.filter(|id| seen.insert(*id)) {
        let Ok(node) = doc.get_dictionary(id) else {
            break;
        };
        for key in INHERITABLE {
            if !page.has(key) {
                if let Ok(value) = node.get(key) {
                    page.set(key.to_vec(), value.clone());
                }
            }
        }
        parent = node.get(b"Parent").and_then(Object::as_reference).ok();
    }
    Ok(page)
}

fn load(bytes: &[u8], what: &str) -> Result<Document> {
    Document::load_mem(bytes).map_err(|e| format!("couldn't read {what}: {e}"))
}

/// Writes one PDF to `out`: the pages of each document `pages` yields, in
/// order, under the head's catalog entries. `on_page` hears after each one.
pub fn merge<W, I>(out: W, head: &[u8], pages: I, mut on_page: impl FnMut(u32)) -> Result<W>
where
    W: Write,
    I: IntoIterator<Item = Result<Vec<u8>>>,
{
    let mut writer = MergeWriter::new(out)?;
    for (index, bytes) in pages.into_iter().enumerate() {
        let doc = load(&bytes?, &format!("page {}", index + 1))?;
        writer.add_document(doc)?;
        on_page(index as u32 + 1);
    }
    let (catalog, info) = writer.add_head(load(head, "the layout manifest")?)?;
    writer.finish(catalog, info)
}

/// Merges a job's folder into `dest`. The file is written beside it as
/// `<name>.part` and renamed once complete, so `dest` is never half written.
pub fn merge_job(dir: &Path, page_count: u32, dest: &Path, on_page: impl FnMut(u32)) -> Result<()> {
    if page_count == 0 || page_count > MAX_PAGES {
        return Err("no pages to save".into());
    }
    let head = std::fs::read(Part::Head.path(dir)).map_err(|e| format!("no head: {e}"))?;
    let part = part_path(dest)?;
    let result = (|| {
        let file = File::create(&part).map_err(|e| e.to_string())?;
        let pages = (0..page_count).map(|index| {
            std::fs::read(Part::Page(index).path(dir))
                .map_err(|e| format!("page {} is missing: {e}", index + 1))
        });
        let out = merge(BufWriter::new(file), &head, pages, on_page)?;
        let file = out.into_inner().map_err(|e| e.to_string())?;
        file.sync_all().map_err(|e| e.to_string())?;
        drop(file);
        std::fs::rename(&part, dest).map_err(|e| e.to_string())
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&part);
    }
    result
}

pub(crate) fn part_path(dest: &Path) -> Result<PathBuf> {
    let name = dest.file_name().ok_or("no file name")?;
    let mut part = name.to_os_string();
    part.push(".part");
    Ok(dest.with_file_name(part))
}

// ──────────────────────────────── the Tauri side ───────────────────────────────

static JOBS: Mutex<Option<HashMap<u32, PathBuf>>> = Mutex::new(None);

fn jobs() -> MutexGuard<'static, Option<HashMap<u32, PathBuf>>> {
    JOBS.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn job_dir(job: u32) -> Result<PathBuf> {
    jobs()
        .as_ref()
        .and_then(|jobs| jobs.get(&job).cloned())
        .ok_or_else(|| "no such PDF job".into())
}

fn end_job(job: u32) {
    let dir = jobs().as_mut().and_then(|jobs| jobs.remove(&job));
    if let Some(dir) = dir {
        let _ = std::fs::remove_dir_all(dir);
    }
}

fn jobs_root(app: &tauri::AppHandle) -> Result<PathBuf> {
    Ok(app
        .path()
        .app_cache_dir()
        .map_err(|e| e.to_string())?
        .join("pdf-jobs"))
}

/// Deletes what jobs of an earlier run left behind: none outlives the app.
pub fn clear_stale(app: &tauri::AppHandle) {
    if let Ok(root) = jobs_root(app) {
        let _ = std::fs::remove_dir_all(root);
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    written: u32,
    total: u32,
}

#[tauri::command]
pub fn pdf_job_start(app: tauri::AppHandle) -> Result<u32> {
    static NEXT: AtomicU32 = AtomicU32::new(1);
    let job = NEXT.fetch_add(1, Ordering::Relaxed);
    let dir = jobs_root(&app)?.join(job.to_string());
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    jobs().get_or_insert_with(HashMap::new).insert(job, dir);
    Ok(job)
}

/// One part as a raw body, named by the `x-pdf-job` and `x-pdf-part`
/// headers: a page index, or `head`.
#[tauri::command(async)]
pub fn pdf_job_add_part(request: tauri::ipc::Request<'_>) -> Result<()> {
    let header = |name: &str| {
        request
            .headers()
            .get(name)
            .and_then(|value| value.to_str().ok())
            .ok_or_else(|| format!("missing {name}"))
    };
    let job: u32 = header("x-pdf-job")?.parse().map_err(|_| "bad job")?;
    let part = Part::parse(header("x-pdf-part")?)?;
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected the part's bytes".into());
    };
    check_part(bytes)?;
    std::fs::write(part.path(&job_dir(job)?), bytes).map_err(|e| e.to_string())
}

/// Asks where to save, then writes the job's pages there as one PDF.
/// Resolves to false if the user cancelled. The job is over either way.
#[tauri::command]
pub async fn pdf_job_finish(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    job: u32,
    file_name: String,
    page_count: u32,
    on_progress: tauri::ipc::Channel<Progress>,
) -> Result<bool> {
    let result = finish(app, window, job, file_name, page_count, on_progress).await;
    end_job(job);
    result
}

async fn finish(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    job: u32,
    file_name: String,
    page_count: u32,
    on_progress: tauri::ipc::Channel<Progress>,
) -> Result<bool> {
    use tauri_plugin_dialog::DialogExt;

    let dir = job_dir(job)?;
    let picked = tauri::async_runtime::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_parent(&window)
            .set_file_name(file_name)
            .add_filter("PDF", &["pdf"])
            .blocking_save_file()
    })
    .await
    .map_err(|e| e.to_string())?;
    let Some(dest) = picked else {
        return Ok(false);
    };
    let dest = dest.into_path().map_err(|e| e.to_string())?;

    tauri::async_runtime::spawn_blocking(move || {
        merge_job(&dir, page_count, &dest, |written| {
            let _ = on_progress.send(Progress {
                written,
                total: page_count,
            });
        })
    })
    .await
    .map_err(|e| e.to_string())??;
    Ok(true)
}

#[tauri::command]
pub fn pdf_job_cancel(job: u32) {
    end_job(job);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fixture(name: &str) -> Vec<u8> {
        std::fs::read(
            Path::new(env!("CARGO_MANIFEST_DIR"))
                .join("tests/fixtures/pdf-job")
                .join(name),
        )
        .unwrap()
    }

    fn merged(pages: Vec<Vec<u8>>) -> Vec<u8> {
        let mut heard = Vec::new();
        let out = merge(
            Vec::new(),
            &fixture("head.pdf"),
            pages.into_iter().map(Ok),
            |n| heard.push(n),
        )
        .unwrap();
        assert_eq!(heard, (1..=heard.len() as u32).collect::<Vec<_>>());
        out
    }

    fn media_box(doc: &Document, page: ObjectId) -> Vec<f32> {
        doc.get_dictionary(page)
            .unwrap()
            .get(b"MediaBox")
            .unwrap()
            .as_array()
            .unwrap()
            .iter()
            .map(|n| n.as_float().unwrap())
            .collect()
    }

    /// A page whose media box and resources sit on its parent.
    fn inheriting_page() -> Vec<u8> {
        let mut doc = Document::with_version("1.7");
        let pages_id = doc.new_object_id();
        let font_id = doc.add_object(Dictionary::from_iter([
            ("Type", Object::Name(b"Font".to_vec())),
            ("Subtype", Object::Name(b"Type1".to_vec())),
            ("BaseFont", Object::Name(b"Helvetica".to_vec())),
        ]));
        let content_id = doc.add_object(lopdf::Stream::new(
            Dictionary::new(),
            b"BT /F1 12 Tf 10 10 Td (hi) Tj ET".to_vec(),
        ));
        let page_id = doc.add_object(Dictionary::from_iter([
            ("Type", Object::Name(b"Page".to_vec())),
            ("Parent", Object::Reference(pages_id)),
            ("Contents", Object::Reference(content_id)),
        ]));
        doc.objects.insert(
            pages_id,
            Object::Dictionary(Dictionary::from_iter([
                ("Type", Object::Name(b"Pages".to_vec())),
                ("Kids", Object::Array(vec![Object::Reference(page_id)])),
                ("Count", Object::Integer(1)),
                (
                    "MediaBox",
                    Object::Array(vec![0.into(), 0.into(), 100.into(), 200.into()]),
                ),
                (
                    "Resources",
                    Object::Dictionary(Dictionary::from_iter([(
                        "Font",
                        Object::Dictionary(Dictionary::from_iter([(
                            "F1",
                            Object::Reference(font_id),
                        )])),
                    )])),
                ),
            ])),
        );
        let catalog_id = doc.add_object(Dictionary::from_iter([
            ("Type", Object::Name(b"Catalog".to_vec())),
            ("Pages", Object::Reference(pages_id)),
        ]));
        doc.trailer.set("Root", Object::Reference(catalog_id));
        let mut bytes = Vec::new();
        doc.save_to(&mut bytes).unwrap();
        bytes
    }

    #[test]
    fn merges_pages_in_order() {
        let out = merged(vec![
            fixture("page-letter.pdf"),
            fixture("page-a4.pdf"),
            fixture("page-letter.pdf"),
        ]);
        let doc = Document::load_mem(&out).unwrap();
        let pages: Vec<ObjectId> = doc.page_iter().collect();
        assert_eq!(pages.len(), 3);
        assert_eq!(media_box(&doc, pages[0]), [0.0, 0.0, 612.0, 792.0]);
        assert_eq!(media_box(&doc, pages[1])[2..], [595.28, 841.89]);
        assert_eq!(media_box(&doc, pages[2]), [0.0, 0.0, 612.0, 792.0]);
        for page in pages {
            let (resources, _) = doc.get_page_resources(page).unwrap();
            let xobjects = resources
                .unwrap()
                .get(b"XObject")
                .unwrap()
                .as_dict()
                .unwrap();
            let (_, image) = xobjects.iter().next().unwrap();
            let image = doc.get_object(image.as_reference().unwrap()).unwrap();
            assert_eq!(
                image
                    .as_stream()
                    .unwrap()
                    .dict
                    .get(b"Subtype")
                    .unwrap()
                    .as_name()
                    .unwrap(),
                b"Image"
            );
            assert!(!doc.get_page_content(page).is_empty());
        }
    }

    #[test]
    fn keeps_the_manifest_attachment() {
        let out = merged(vec![fixture("page-letter.pdf")]);
        let doc = Document::load_mem(&out).unwrap();
        let names = doc
            .catalog()
            .unwrap()
            .get_deref(b"Names", &doc)
            .unwrap()
            .as_dict()
            .unwrap();
        let files = names
            .get_deref(b"EmbeddedFiles", &doc)
            .unwrap()
            .as_dict()
            .unwrap();
        let entries = files.get_deref(b"Names", &doc).unwrap().as_array().unwrap();
        assert_eq!(
            lopdf::decode_text_string(&entries[0]).unwrap(),
            "proxy-print-manifest.json"
        );
        let spec = doc
            .get_object(entries[1].as_reference().unwrap())
            .unwrap()
            .as_dict()
            .unwrap();
        let file = spec
            .get(b"EF")
            .unwrap()
            .as_dict()
            .unwrap()
            .get(b"F")
            .unwrap()
            .as_reference()
            .unwrap();
        let content = doc
            .get_object(file)
            .unwrap()
            .as_stream()
            .unwrap()
            .get_plain_content()
            .unwrap();
        assert_eq!(content, br#"{"fixture":true}"#);
    }

    #[test]
    fn writes_a_well_formed_file() {
        let out = merged(vec![fixture("page-letter.pdf"), fixture("page-a4.pdf")]);
        let doc = Document::load_mem(&out).unwrap();
        // Read as written, every offset pointing at its object.
        assert!(doc.xref_recovery.is_none());
        let max_id = doc.objects.keys().map(|(id, _)| *id).max().unwrap();
        for id in 1..=max_id {
            let offset = doc.reference_table.get(id).map(|entry| match entry {
                lopdf::xref::XrefEntry::Normal { offset, .. } => *offset as usize,
                other => panic!("object {id}: {other:?}"),
            });
            let offset = offset.unwrap_or_else(|| panic!("object {id} not in xref"));
            assert!(out[offset..].starts_with(format!("{id} 0 obj").as_bytes()));
        }
        assert!(out.ends_with(b"%%EOF\n"));
    }

    #[test]
    fn fills_in_inherited_attributes() {
        let out = merged(vec![inheriting_page()]);
        let doc = Document::load_mem(&out).unwrap();
        let page = doc.page_iter().next().unwrap();
        let dict = doc.get_dictionary(page).unwrap();
        assert_eq!(media_box(&doc, page), [0.0, 0.0, 100.0, 200.0]);
        let font = dict
            .get(b"Resources")
            .unwrap()
            .as_dict()
            .unwrap()
            .get(b"Font")
            .unwrap()
            .as_dict()
            .unwrap()
            .get(b"F1")
            .unwrap()
            .as_reference()
            .unwrap();
        assert_eq!(
            doc.get_dictionary(font)
                .unwrap()
                .get(b"BaseFont")
                .unwrap()
                .as_name()
                .unwrap(),
            b"Helvetica"
        );
        assert_eq!(
            dict.get(b"Parent").unwrap().as_reference().unwrap(),
            (PAGES_ID, 0)
        );
    }

    #[test]
    fn rejects_a_bad_page() {
        let pages = vec![
            Ok(fixture("page-letter.pdf")),
            Ok(b"%PDF-1.7 nonsense".to_vec()),
        ];
        let error = merge(Vec::new(), &fixture("head.pdf"), pages, |_| {}).unwrap_err();
        assert!(error.contains("page 2"), "{error}");
    }

    #[test]
    fn checks_parts() {
        assert_eq!(Part::parse("head"), Ok(Part::Head));
        assert_eq!(Part::parse("0"), Ok(Part::Page(0)));
        assert_eq!(Part::parse("99999"), Ok(Part::Page(99_999)));
        assert!(Part::parse("100000").is_err());
        assert!(Part::parse("-1").is_err());
        assert!(Part::parse("../x").is_err());
        assert!(Part::parse("").is_err());
        assert!(check_part(b"%PDF-1.7\n").is_ok());
        assert!(check_part(b"<html>").is_err());
        assert!(check_part(b"").is_err());
    }

    #[test]
    fn merges_a_job_folder_without_leaving_a_part_file() {
        let dir =
            std::env::temp_dir().join(format!("print-my-proxy-pdf-job-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(Part::Head.path(&dir), fixture("head.pdf")).unwrap();
        std::fs::write(Part::Page(0).path(&dir), fixture("page-letter.pdf")).unwrap();
        std::fs::write(Part::Page(1).path(&dir), fixture("page-a4.pdf")).unwrap();
        let dest = dir.join("out.pdf");

        // A missing page fails, and leaves nothing behind.
        let error = merge_job(&dir, 3, &dest, |_| {}).unwrap_err();
        assert!(error.contains("page 3"), "{error}");
        assert!(!dest.exists());
        assert!(!part_path(&dest).unwrap().exists());

        merge_job(&dir, 2, &dest, |_| {}).unwrap();
        assert!(!part_path(&dest).unwrap().exists());
        let doc = Document::load(&dest).unwrap();
        assert_eq!(doc.get_pages().len(), 2);

        let _ = std::fs::remove_dir_all(&dir);
    }
}
