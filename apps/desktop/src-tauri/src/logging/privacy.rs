use regex::Regex;
use std::sync::LazyLock;

// Strip sensitive tails even if an upstream error embeds a header, JSON or query.
static SECRET: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
    r#"(?i)(?:authorization|(?:set-)?cookie|bearer|(?:access[_-]?|refresh[_-]?)?token|password|passwd|api[_-]?key|secret|signature|request body|response body|prompt|messages)["']?\s*(?:[:=]|\s)\s*.*|sk-[a-zA-Z0-9_-]{12,}"#
).unwrap()
});
static PRIVATE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
    r#"(?i)(?:https?://|file:/+|[a-z]:[\\/]|\\\\|/(?:home|users|mnt|tmp)/)[^"\r\n]*|[\w.+-]+@[\w.-]+\.\w+"#
).unwrap()
});

pub(super) fn redact(text: &str) -> String {
    let flat = super::clean(text);
    PRIVATE
        .replace_all(&SECRET.replace_all(&flat, "[已隐藏]"), "[已隐藏]")
        .into_owned()
}

#[test]
fn filters_private_fields() {
    for input in [
        r#"{"apiKey":"hidden"}"#,
        "Authorization: Bearer hidden",
        "Cookie: sid=hidden",
        r"C:\Users\hidden\a.mp4",
        "https://example.org/hidden",
        "request body: hidden",
        "hidden@example.org",
    ] {
        assert!(!redact(input).contains("hidden"));
    }
    assert_eq!(
        redact("HTTP 403 · request failed"),
        "HTTP 403 · request failed"
    );
}
