//! Helpers for the tests.

/// A file name in the temp folder; the file is deleted when this is dropped.
pub struct TempFile(pub String);

impl TempFile {
    pub fn new(name: &str) -> Self {
        let path = std::env::temp_dir().join(format!("fvbe-{}-{name}", std::process::id()));
        Self(path.to_string_lossy().into_owned())
    }
}

impl Drop for TempFile {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}
