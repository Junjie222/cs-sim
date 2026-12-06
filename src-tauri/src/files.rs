//! File primitives for the webview's node:fs shim (src/tauri/shims/fs-promises.mjs).
//! Every path is canonicalized and checked against the read or write roots before use.
//! Errors are "CODE: message" strings so the shim can raise Node-style errors.

use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::os::windows::fs::{FileExt, MetadataExt, OpenOptionsExt};
use std::os::windows::io::AsRawHandle;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::State;
use windows_sys::Win32::Storage::FileSystem::{
    GetFileInformationByHandle, MoveFileExW, BY_HANDLE_FILE_INFORMATION, FILE_FLAG_BACKUP_SEMANTICS,
    FILE_FLAG_OPEN_REPARSE_POINT, FILE_SHARE_DELETE, FILE_SHARE_READ, FILE_SHARE_WRITE,
};

const MAX_READ: u64 = 64 * 1024 * 1024;
const FILETIME_UNIX_EPOCH: i128 = 116_444_736_000_000_000;

pub struct Files {
    read_roots: Vec<String>,
    write_roots: Mutex<Vec<String>>,
    granted: Mutex<HashSet<String>>,
    handles: Mutex<HashMap<u32, Arc<File>>>,
    next: AtomicU32,
}

pub fn code(error: &io::Error) -> String {
    let code = match error.kind() {
        io::ErrorKind::NotFound => "ENOENT",
        io::ErrorKind::AlreadyExists => "EEXIST",
        io::ErrorKind::PermissionDenied => "EPERM",
        io::ErrorKind::InvalidInput => "EINVAL",
        io::ErrorKind::DirectoryNotEmpty => "ENOTEMPTY",
        io::ErrorKind::IsADirectory => "EISDIR",
        io::ErrorKind::NotADirectory => "ENOTDIR",
        _ => match error.raw_os_error() {
            Some(2) | Some(3) => "ENOENT",
            Some(5) => "EPERM",
            Some(80) | Some(183) => "EEXIST",
            Some(145) => "ENOTEMPTY",
            _ => "EIO",
        },
    };
    format!("{code}: {error}")
}

fn denied(path: &Path) -> String {
    format!("EACCES: {} is outside the folders cs-sim may use", path.display())
}

fn key(path: &Path) -> String {
    let mut text = path.to_string_lossy().to_lowercase();
    if !text.ends_with('\\') {
        text.push('\\');
    }
    text
}

fn root_key(path: &Path) -> Option<String> {
    dunce::canonicalize(path).ok().map(|path| key(&path))
}

/// The canonical form of a path that may not exist yet: its parent is resolved, the name kept.
fn resolved(path: &Path) -> io::Result<PathBuf> {
    if !path.is_absolute() {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "path must be absolute"));
    }
    match dunce::canonicalize(path) {
        Ok(path) => Ok(path),
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            let parent = path.parent().ok_or(error)?;
            let name = path.file_name().ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "path has no name"))?;
            Ok(dunce::canonicalize(parent)?.join(name))
        }
        Err(error) => Err(error),
    }
}

impl Files {
    pub fn new(read: &[&Path], write: &[&Path]) -> Self {
        let write_roots: Vec<String> = write.iter().filter_map(|path| root_key(path)).collect();
        let mut read_roots: Vec<String> = read.iter().filter_map(|path| root_key(path)).collect();
        read_roots.extend(write_roots.iter().cloned());
        Files {
            read_roots,
            write_roots: Mutex::new(write_roots),
            granted: Mutex::new(HashSet::new()),
            handles: Mutex::new(HashMap::new()),
            next: AtomicU32::new(1),
        }
    }

    fn under(roots: &[String], path: &Path) -> bool {
        let text = key(path);
        roots.iter().any(|root| text.starts_with(root.as_str()))
    }

    pub fn readable(&self, path: &str) -> Result<PathBuf, String> {
        let original = PathBuf::from(path);
        let actual = resolved(&original).map_err(|error| code(&error))?;
        let granted = self.granted.lock().unwrap().contains(&key(&actual));
        if granted || Self::under(&self.read_roots, &actual) || Self::under(&self.write_roots.lock().unwrap(), &actual) {
            Ok(original)
        } else {
            Err(denied(&actual))
        }
    }

    pub fn writable(&self, path: &str) -> Result<PathBuf, String> {
        let original = PathBuf::from(path);
        let actual = resolved(&original).map_err(|error| code(&error))?;
        if Self::under(&self.write_roots.lock().unwrap(), &actual) {
            Ok(original)
        } else {
            Err(denied(&actual))
        }
    }

    /// A folder the user chose in a save dialog becomes writable for the session.
    pub fn grant_write_folder(&self, folder: &Path) {
        if let Some(root) = root_key(folder) {
            let mut roots = self.write_roots.lock().unwrap();
            if !roots.contains(&root) {
                roots.push(root);
            }
        }
    }

    /// A file the user chose in an open dialog becomes readable for the session.
    pub fn grant_read_file(&self, file: &Path) {
        if let Ok(path) = dunce::canonicalize(file) {
            self.granted.lock().unwrap().insert(key(&path));
        }
    }

    fn handle(&self, fd: u32) -> Result<Arc<File>, String> {
        self.handles.lock().unwrap().get(&fd).cloned().ok_or_else(|| "EBADF: unknown file handle".to_string())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stat {
    kind: &'static str,
    size: String,
    dev: String,
    ino: String,
    mtime_ns: String,
    mtime_ms: f64,
}

/// Volume serial and file index, the same values Node reports as dev and ino on Windows.
fn identity(file: &File) -> (u64, u64) {
    let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
    if unsafe { GetFileInformationByHandle(file.as_raw_handle() as _, &mut info) } == 0 {
        return (0, 0);
    }
    (info.dwVolumeSerialNumber as u64, ((info.nFileIndexHigh as u64) << 32) | info.nFileIndexLow as u64)
}

fn stat_of(meta: &fs::Metadata, ids: (u64, u64)) -> Stat {
    let kind = if meta.file_type().is_symlink() {
        "symlink"
    } else if meta.is_dir() {
        "dir"
    } else if meta.is_file() {
        "file"
    } else {
        "other"
    };
    let since_epoch = meta.last_write_time() as i128 - FILETIME_UNIX_EPOCH;
    Stat {
        kind,
        size: meta.file_size().to_string(),
        dev: ids.0.to_string(),
        ino: ids.1.to_string(),
        mtime_ns: (since_epoch * 100).to_string(),
        mtime_ms: since_epoch as f64 / 10_000.0,
    }
}

fn path_stat(path: &Path, follow: bool) -> io::Result<Stat> {
    let meta = if follow { fs::metadata(path)? } else { fs::symlink_metadata(path)? };
    let mut flags = FILE_FLAG_BACKUP_SEMANTICS;
    if !follow {
        flags |= FILE_FLAG_OPEN_REPARSE_POINT;
    }
    let ids = OpenOptions::new()
        .access_mode(0)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE)
        .custom_flags(flags)
        .open(path)
        .map(|file| identity(&file))
        .unwrap_or((0, 0));
    Ok(stat_of(&meta, ids))
}

#[tauri::command]
pub fn fs_stat(files: State<Files>, path: String, follow: bool) -> Result<Stat, String> {
    let path = files.readable(&path)?;
    path_stat(&path, follow).map_err(|error| code(&error))
}

#[tauri::command]
pub fn fs_realpath(files: State<Files>, path: String) -> Result<String, String> {
    files.readable(&path)?;
    let real = dunce::canonicalize(&path).map_err(|error| code(&error))?;
    files.readable(&real.to_string_lossy())?;
    Ok(real.to_string_lossy().into_owned())
}

#[derive(Serialize)]
pub struct Entry {
    name: String,
    kind: &'static str,
}

#[tauri::command]
pub fn fs_readdir(files: State<Files>, path: String) -> Result<Vec<Entry>, String> {
    let path = files.readable(&path)?;
    let mut entries = Vec::new();
    for entry in fs::read_dir(&path).map_err(|error| code(&error))? {
        let entry = entry.map_err(|error| code(&error))?;
        let kind = match entry.file_type() {
            Ok(kind) if kind.is_symlink() => "symlink",
            Ok(kind) if kind.is_dir() => "dir",
            Ok(kind) if kind.is_file() => "file",
            _ => "other",
        };
        entries.push(Entry { name: entry.file_name().to_string_lossy().into_owned(), kind });
    }
    Ok(entries)
}

#[tauri::command]
pub fn fs_open(files: State<Files>, path: String, flags: String) -> Result<u32, String> {
    let file = match flags.as_str() {
        "r" => File::open(files.readable(&path)?),
        "wx" => OpenOptions::new().write(true).create_new(true).open(files.writable(&path)?),
        "w" => OpenOptions::new().write(true).create(true).truncate(true).open(files.writable(&path)?),
        _ => return Err("EINVAL: unsupported open flags".into()),
    }
    .map_err(|error| code(&error))?;
    let fd = files.next.fetch_add(1, Ordering::Relaxed);
    files.handles.lock().unwrap().insert(fd, Arc::new(file));
    Ok(fd)
}

#[tauri::command]
pub fn fs_read(files: State<Files>, fd: u32, position: u64, length: u64) -> Result<Response, String> {
    if length > MAX_READ {
        return Err("EINVAL: read is too large".into());
    }
    let file = files.handle(fd)?;
    let mut buffer = vec![0u8; length as usize];
    let mut filled = 0usize;
    while filled < buffer.len() {
        let read = file.seek_read(&mut buffer[filled..], position + filled as u64).map_err(|error| code(&error))?;
        if read == 0 {
            break;
        }
        filled += read;
    }
    buffer.truncate(filled);
    Ok(Response::new(buffer))
}

#[tauri::command]
pub fn fs_write(files: State<Files>, request: Request) -> Result<(), String> {
    let fd: u32 = request
        .headers()
        .get("fd")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse().ok())
        .ok_or("EINVAL: missing file handle")?;
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("EINVAL: expected raw bytes".into());
    };
    let file = files.handle(fd)?;
    (&*file).write_all(bytes).map_err(|error| code(&error))
}

#[tauri::command]
pub fn fs_fstat(files: State<Files>, fd: u32) -> Result<Stat, String> {
    let file = files.handle(fd)?;
    let meta = file.metadata().map_err(|error| code(&error))?;
    Ok(stat_of(&meta, identity(&file)))
}

#[tauri::command]
pub fn fs_sync(files: State<Files>, fd: u32) -> Result<(), String> {
    files.handle(fd)?.sync_all().map_err(|error| code(&error))
}

#[tauri::command]
pub fn fs_close(files: State<Files>, fd: u32) -> Result<(), String> {
    files.handles.lock().unwrap().remove(&fd);
    Ok(())
}

#[tauri::command]
pub fn fs_read_file(files: State<Files>, path: String) -> Result<Response, String> {
    let path = files.readable(&path)?;
    let size = fs::metadata(&path).map_err(|error| code(&error))?.len();
    if size > MAX_READ {
        return Err("EINVAL: file is too large to read at once".into());
    }
    fs::read(&path).map(Response::new).map_err(|error| code(&error))
}

#[tauri::command]
pub fn fs_rename(files: State<Files>, from: String, to: String) -> Result<(), String> {
    fs::rename(files.writable(&from)?, files.writable(&to)?).map_err(|error| code(&error))
}

fn wide(path: &Path) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    path.as_os_str().encode_wide().chain(std::iter::once(0)).collect()
}

/// Publishes a staged file without ever replacing the destination: a hard link where the
/// volume supports it, otherwise a same-volume move that refuses an existing destination.
#[tauri::command]
pub fn fs_link(files: State<Files>, from: String, to: String) -> Result<(), String> {
    let (from, to) = (files.writable(&from)?, files.writable(&to)?);
    match fs::hard_link(&from, &to) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => Err(code(&error)),
        Err(link_error) => {
            if unsafe { MoveFileExW(wide(&from).as_ptr(), wide(&to).as_ptr(), 0) } != 0 {
                return Ok(());
            }
            let move_error = io::Error::last_os_error();
            Err(code(if matches!(move_error.raw_os_error(), Some(80) | Some(183)) { &move_error } else { &link_error }))
        }
    }
}

#[tauri::command]
pub fn fs_unlink(files: State<Files>, path: String) -> Result<(), String> {
    fs::remove_file(files.writable(&path)?).map_err(|error| code(&error))
}

#[tauri::command]
pub fn fs_rmdir(files: State<Files>, path: String) -> Result<(), String> {
    fs::remove_dir(files.writable(&path)?).map_err(|error| code(&error))
}

#[tauri::command]
pub fn fs_mkdir(files: State<Files>, path: String, recursive: bool) -> Result<(), String> {
    let path = PathBuf::from(&path);
    // A recursive mkdir may create several levels; check the nearest existing ancestor.
    let mut existing = path.as_path();
    while !existing.exists() {
        existing = existing.parent().ok_or("EINVAL: path has no existing parent")?;
    }
    files.writable(&existing.to_string_lossy())?;
    let result = if recursive { fs::create_dir_all(&path) } else { fs::create_dir(&path) };
    result.map_err(|error| code(&error))
}

#[tauri::command]
pub fn fs_mkdtemp(files: State<Files>, prefix: String) -> Result<String, String> {
    files.writable(&prefix)?;
    let seed = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let alphabet = b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    for attempt in 0..64u128 {
        let mut value = seed ^ (attempt.wrapping_mul(0x9E37_79B9_7F4A_7C15)) ^ (std::process::id() as u128) << 64;
        let suffix: String = (0..6)
            .map(|_| {
                let c = alphabet[(value % alphabet.len() as u128) as usize] as char;
                value /= alphabet.len() as u128;
                c
            })
            .collect();
        let candidate = format!("{prefix}{suffix}");
        match fs::create_dir(&candidate) {
            Ok(()) => return Ok(candidate),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(code(&error)),
        }
    }
    Err("EEXIST: could not create a unique temporary folder".into())
}
