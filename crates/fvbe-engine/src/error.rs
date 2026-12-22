use std::fmt;

/// An input that the engine refuses. The text is for the user.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Error {
    Candles(String),
    Config(String),
    Strategy {
        name: String,
        reason: String,
    },
    Window(String),
    /// The indicators of the batch need more memory than permitted.
    Memory {
        needed: usize,
        limit: usize,
    },
    Cancelled,
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::Candles(m) => write!(f, "invalid candles: {m}"),
            Error::Config(m) => write!(f, "invalid configuration: {m}"),
            Error::Window(m) => write!(f, "invalid window: {m}"),
            Error::Strategy { name, reason } => write!(f, "invalid strategy \"{name}\": {reason}"),
            Error::Memory { needed, limit } => write!(
                f,
                "the indicators need {} MiB, the limit is {} MiB: use fewer different indicators or fewer candles",
                needed >> 20,
                limit >> 20
            ),
            Error::Cancelled => write!(f, "the run was cancelled"),
        }
    }
}

impl std::error::Error for Error {}
