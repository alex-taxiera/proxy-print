//! What a command rejects with when a write to disk fails.

use std::io::{Error, ErrorKind};

/// A command's rejection when the disk it writes to is full, in place of the
/// operating system's message: that one is in the user's language ("Espaço
/// insuficiente no disco. (os error 112)") and differs by platform, so the
/// page couldn't tell it apart. `src/desktop/disk-full.ts` looks for this.
pub const DISK_FULL: &str = "disk full";

/// An I/O error as a command's rejection: `DISK_FULL` when the disk is full
/// or the user's quota on it is used up, else the operating system's message.
pub fn describe(e: Error) -> String {
    match e.kind() {
        ErrorKind::StorageFull | ErrorKind::QuotaExceeded => DISK_FULL.into(),
        _ => e.to_string(),
    }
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
    }
}
