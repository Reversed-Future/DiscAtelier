use super::invalid;
use discatelier_contracts::{AppError, ArchiveEntry, ArchiveRecord};

pub(super) fn entry(item: &ArchiveEntry) -> Result<(), AppError> {
    let details = &item.details;
    if uuid::Uuid::parse_str(&item.id).is_err()
        || details.notes.chars().count() > 2000
        || !["", "sealed", "mint", "good", "light", "worn", "damaged"]
            .contains(&details.condition.as_str())
    {
        return Err(invalid("附件编号、品相或备注无效。"));
    }
    let ArchiveRecord::Accessory {
        kind,
        name,
        expected,
        quantity,
        state,
        ..
    } = &details.record;
    let valid = match state.as_str() {
        "complete" => quantity >= expected && *quantity <= 9999,
        "partial" => *quantity > 0 && quantity < expected,
        "missing" | "unknown" | "excluded" => *quantity == 0,
        _ => false,
    };
    if !valid
        || !(1..=9999).contains(expected)
        || ![
            "obi", "booklet", "photo", "card", "shop", "box", "poster", "insert", "custom",
        ]
        .contains(&kind.as_str())
        || name.chars().count() > 120
        || (kind == "custom" && name.trim().is_empty())
    {
        return Err(invalid("请检查附件名称、状态与实际数量。"));
    }
    if item.photos.is_empty() && item.display.is_some() {
        return Err(invalid("请保留展示图对应的原始照片。"));
    }
    if item.photos.len() > 12 {
        return Err(invalid("每件附件最多 12 张照片。"));
    }
    Ok(())
}
