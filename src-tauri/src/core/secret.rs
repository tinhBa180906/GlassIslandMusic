use std::fmt;

/// Wrapper for sensitive values (OAuth tokens, cookies, auth codes) that never leaks
/// through `Debug` or `Display` formatting and wipes its backing buffer on drop (`NFR-04`).
#[derive(Clone, PartialEq, Eq)]
pub struct RedactedSecret(String);

impl RedactedSecret {
    pub fn new(value: impl Into<String>) -> Self {
        Self(value.into())
    }

    /// Explicitly exposes the underlying secret value for vault or HTTP authorization use only.
    pub fn expose(&self) -> &str {
        &self.0
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

impl From<String> for RedactedSecret {
    fn from(value: String) -> Self {
        Self(value)
    }
}

impl From<&str> for RedactedSecret {
    fn from(value: &str) -> Self {
        Self(value.to_owned())
    }
}

impl fmt::Debug for RedactedSecret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[REDACTED]")
    }
}

impl fmt::Display for RedactedSecret {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str("[REDACTED]")
    }
}

impl Drop for RedactedSecret {
    fn drop(&mut self) {
        let mut bytes = std::mem::take(&mut self.0).into_bytes();
        bytes.fill(0);
        std::hint::black_box(&bytes);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn never_leaks_secret_in_debug_or_display() {
        let raw = "sk_live_super_secret_oauth_refresh_token_987654";
        let secret = RedactedSecret::new(raw);

        let debug_out = format!("{secret:?}");
        let display_out = format!("{secret}");

        assert_eq!(debug_out, "[REDACTED]");
        assert_eq!(display_out, "[REDACTED]");
        assert!(!debug_out.contains(raw));
        assert!(!display_out.contains(raw));
        assert_eq!(secret.expose(), raw);
        assert!(!secret.is_empty());
    }
}
