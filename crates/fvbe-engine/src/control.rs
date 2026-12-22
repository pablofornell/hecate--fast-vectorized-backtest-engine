use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

/// Progress and cancellation of a batch. Share it by reference between threads.
#[derive(Debug)]
pub struct Control {
    done: AtomicUsize,
    cancelled: AtomicBool,
    /// A batch whose indicators need more runs in groups of strategies, one
    /// group after the other. Only one strategy that needs more than the limit
    /// alone gives [`crate::Error::Memory`].
    pub max_indicator_bytes: usize,
}

impl Default for Control {
    fn default() -> Self {
        Self {
            done: AtomicUsize::new(0),
            cancelled: AtomicBool::new(false),
            max_indicator_bytes: 4 << 30,
        }
    }
}

impl Control {
    /// Number of finished strategies.
    pub fn done(&self) -> usize {
        self.done.load(Ordering::Relaxed)
    }
    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::Relaxed);
    }
    pub fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Relaxed)
    }
    pub(crate) fn finish_one(&self) {
        self.done.fetch_add(1, Ordering::Relaxed);
    }
}
