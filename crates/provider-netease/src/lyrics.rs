use discatelier_contracts::AppError;
use discatelier_integration_http::{error, request};
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Fields verified against api-enhanced 4.41.1 /lyric and /lyric/new.
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Lyrics {
    pub original: String,
    pub translation: String,
    pub romanization: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub word_timed: String,
}
pub fn parse(value: Value) -> Result<Lyrics, AppError> {
    super::checked(value.clone())?;
    fn text(value: &Value, key: &str) -> Result<String, AppError> {
        match value.get(key).and_then(|v| v.get("lyric")) {
            None | Some(Value::Null) => Ok(String::new()),
            Some(Value::String(text)) if text.len() <= 512 * 1024 => Ok(text.clone()),
            _ => Err(error("网易云歌词格式无效。")),
        }
    }
    Ok(Lyrics {
        original: text(&value, "lrc")?,
        translation: text(&value, "tlyric")?,
        romanization: text(&value, "romalrc")?,
        // An invalid optional track must not hide a usable LRC.
        word_timed: text(&value, "yrc").unwrap_or_default(),
    })
}
pub fn fetch(base: &str, id: u64) -> Result<Lyrics, AppError> {
    let query = [("id", id.to_string())];
    if let Ok(lyrics) = request(base, "lyric/new", &query, None, None).and_then(parse) {
        if !lyrics.original.is_empty() || !lyrics.word_timed.is_empty() {
            return Ok(lyrics);
        }
    }
    parse(request(base, "lyric", &query, None, None)?)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn word_lyrics_are_optional_and_do_not_replace_the_line_track() {
        let yrc = "[1000,900](1000,300,0)春(1300,600,0)风";
        let value = parse(serde_json::json!({
            "code":200, "lrc":{"lyric":"[00:01]春风"}, "yrc":{"lyric":yrc}
        })).unwrap();
        assert_eq!(value.original, "[00:01]春风");
        assert_eq!(serde_json::to_value(value).unwrap()["wordTimed"], yrc);
        let value = parse(serde_json::json!({
            "code":200, "lrc":{"lyric":"[00:01]春风"}, "yrc":{"lyric":42}
        })).unwrap();
        assert!(value.word_timed.is_empty());
        assert!(!value.original.is_empty());
    }
    #[test]
    fn parses_verified_fields_and_distinguishes_empty_from_failure() {
        let value = parse(serde_json::json!({"code":200,"lrc":{"lyric":"[00:01.00]Original"},"tlyric":{"lyric":"[00:01.00]Translation"},"romalrc":{"lyric":""}})).unwrap();
        assert_eq!(value.original, "[00:01.00]Original");
        assert!(!value.translation.is_empty());
        assert!(parse(serde_json::json!({"code":200}))
            .unwrap()
            .original
            .is_empty());
        assert!(parse(serde_json::json!({"code":500})).is_err());
        assert!(parse(serde_json::json!({"code":200,"lrc":{"lyric":42}})).is_err());
    }
}
