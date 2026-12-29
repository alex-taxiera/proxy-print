//! What a command rejects with when a write to disk fails.
//!
//! Failures the user can do something about are named by a fixed string in
//! place of the operating system's message: that one is in the user's
//! language ("Acceso denegado. (os error 5)") and differs by platform, so the
//! page couldn't tell them apart. `src/desktop/io-error.ts` looks for these.

use std::io::{Error, ErrorKind};

/// The disk being written to is full.
pub const DISK_FULL: &str = "disk full";

/// The folder the user picked to save in may not be written to: it's
/// read-only, or protected, as Windows' Controlled folder access protects
/// Documents and Desktop from apps it doesn't trust.
pub const FOLDER_DENIED: &str = "folder denied";

/// The file the user picked to save over couldn't be replaced: it's open in
/// another program, such as a PDF viewer, or it's read-only.
pub const FILE_IN_USE: &str = "file in use";

/// An I/O error as a command's rejection: `DISK_FULL` when the disk is full
/// or the user's quota on it is used up, else the operating system's message.
pub fn describe(e: Error) -> String {
    match e.kind() {
        ErrorKind::StorageFull | ErrorKind::QuotaExceeded => DISK_FULL.into(),
        _ => e.to_string(),
    }
}

/// `describe`, for creating the file the user is saving, beside the one they
/// picked: access denied there is the folder's.
pub fn describe_create(e: Error) -> String {
    match e.kind() {
        ErrorKind::PermissionDenied => FOLDER_DENIED.into(),
        _ => describe(e),
    }
}

/// `describe`, for putting the finished file in place of the one the user
/// picked. The folder already let it be written beside it, so access denied
/// is the old file's: Windows won't replace a file another program has open
/// (Acrobat and Edge keep the PDFs they show open), or a read-only one.
pub fn describe_replace(e: Error) -> String {
    if e.kind() == ErrorKind::PermissionDenied || is_sharing_violation(&e) {
        FILE_IN_USE.into()
    } else {
        describe(e)
    }
}

/// ERROR_SHARING_VIOLATION or ERROR_LOCK_VIOLATION: another program has the
/// file open, or part of it locked.
fn is_sharing_violation(e: &Error) -> bool {
    cfg!(windows) && matches!(e.raw_os_error(), Some(32 | 33))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_full_disk_is_named_whatever_the_language() {
        assert_eq!(describe(ErrorKind::StorageFull.into()), DISK_FULL);
        assert_eq!(describe(ErrorKind::QuotaExceeded.into()), DISK_FULL);
    }

    #[cfg(windows)]
    #[test]
    fn windows_disk_full_codes_are_a_full_disk() {
        // ERROR_DISK_FULL, and ERROR_HANDLE_DISK_FULL.
        assert_eq!(describe(Error::from_raw_os_error(112)), DISK_FULL);
        assert_eq!(describe(Error::from_raw_os_error(39)), DISK_FULL);
    }

    #[cfg(unix)]
    #[test]
    fn enospc_is_a_full_disk() {
        // ENOSPC, on Linux and macOS alike.
        assert_eq!(describe(Error::from_raw_os_error(28)), DISK_FULL);
    }

    #[test]
    fn other_failures_keep_their_message() {
        let e = Error::new(ErrorKind::PermissionDenied, "access is denied");
        assert_eq!(describe(e), "access is denied");
        let e = Error::new(ErrorKind::NotFound, "not found");
        assert_eq!(describe_create(e), "not found");
        let e = Error::new(ErrorKind::NotFound, "not found");
        assert_eq!(describe_replace(e), "not found");
    }

    #[test]
    fn a_denied_create_is_the_folder() {
        let e = Error::new(ErrorKind::PermissionDenied, "access is denied");
        assert_eq!(describe_create(e), FOLDER_DENIED);
        assert_eq!(describe_create(ErrorKind::StorageFull.into()), DISK_FULL);
    }

    #[test]
    fn a_denied_replace_is_the_old_file() {
        let e = Error::new(ErrorKind::PermissionDenied, "access is denied");
        assert_eq!(describe_replace(e), FILE_IN_USE);
        assert_eq!(describe_replace(ErrorKind::StorageFull.into()), DISK_FULL);
    }

    #[cfg(windows)]
    #[test]
    fn windows_access_and_sharing_codes() {
        // ERROR_ACCESS_DENIED, as 3N's "Acceso denegado. (os error 5)".
        assert_eq!(describe_create(Error::from_raw_os_error(5)), FOLDER_DENIED);
        assert_eq!(describe_replace(Error::from_raw_os_error(5)), FILE_IN_USE);
        // ERROR_SHARING_VIOLATION and ERROR_LOCK_VIOLATION.
        assert_eq!(describe_replace(Error::from_raw_os_error(32)), FILE_IN_USE);
        assert_eq!(describe_replace(Error::from_raw_os_error(33)), FILE_IN_USE);
    }
}
