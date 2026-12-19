use crate::db_error;
use discatelier_contracts::*;
use discatelier_domain::CopyDraft;
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use sha2::{Digest, Sha256};
use uuid::Uuid;

pub(crate) fn receipt(
    transaction: &Transaction<'_>,
    request_id: &str,
    payload: &str,
) -> Result<Option<String>, AppError> {
    let existing: Option<(String, String)> = transaction
        .query_row(
            "SELECT payload_hash,result_id FROM write_receipts WHERE request_id=?1",
            [request_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()
        .map_err(db_error)?;
    match existing {
        Some((hash, id)) if hash == payload => Ok(Some(id)),
        Some(_) => Err(AppError::new(
            "conflict",
            "请求已用于另一项修改，请重新打开表单。",
        )),
        None => Ok(None),
    }
}
pub(crate) fn save_receipt(
    transaction: &Transaction<'_>,
    request_id: &str,
    payload: &str,
    id: &str,
) -> Result<(), AppError> {
    transaction
        .execute(
            "INSERT INTO write_receipts VALUES (?1,?2,?3)",
            params![request_id, payload, id],
        )
        .map_err(db_error)?;
    Ok(())
}
pub fn create(
    connection: &mut Connection,
    request: &CreateCopy,
    prepared: &crate::models::prepared::PreparedModels,
) -> Result<String, AppError> {
    let payload = format!(
        "create:{:x}",
        Sha256::digest(
            serde_json::to_vec(request).map_err(|_| AppError::new("validation", "数据编码失败"))?
        )
    );
    let transaction = connection
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    if let Some(id) = receipt(&transaction, &request.request_id, &payload)? {
        return Ok(id);
    }
    let id = insert_copy(&transaction, request, prepared)?;
    save_receipt(&transaction, &request.request_id, &payload, &id)?;
    transaction.commit().map_err(db_error)?;
    Ok(id)
}

pub(crate) fn insert_copy(
    transaction: &Transaction<'_>,
    request: &CreateCopy,
    prepared: &crate::models::prepared::PreparedModels,
) -> Result<String, AppError> {
    if request.existing_edition_id.is_some()
        && (request.cover.is_some() || request.model.is_some() || request.model_token.is_some())
    {
        return Err(AppError::new(
            "validation",
            "同版副本继承版本封面和模型，请在版本编辑中修改。",
        ));
    }
    let artwork = request
        .cover
        .as_deref()
        .map(crate::artwork::decode)
        .transpose()?;
    let cover_id = artwork
        .as_ref()
        .map(|asset| crate::artwork::save(transaction, asset))
        .transpose()?;
    let model_id = crate::models::save_input(
        transaction,
        request.model.as_deref(),
        request.model_token.as_deref(),
        prepared,
    )?;
    let edition_id = if let Some(edition) = &request.edition {
        let work_id = Uuid::new_v4().to_string();
        let edition_id = Uuid::new_v4().to_string();
        transaction
            .execute(
                "INSERT INTO works VALUES (?1,?2,?3,?4)",
                params![work_id, edition.category_id, edition.title, edition.creator],
            )
            .map_err(db_error)?;
        transaction
            .execute(
                "INSERT INTO editions (id,work_id,edition_label,barcode,catalog_number,cover_asset_id,model_asset_id) VALUES (?1,?2,?3,?4,?5,?6,?7)",
                params![
                    edition_id,
                    work_id,
                    edition.edition_label,
                    edition.barcode,
                    edition.catalog_number,
                    cover_id,
                    model_id
                ],
            )
            .map_err(db_error)?;
        crate::edition_tags::replace(transaction, &edition_id, &edition.tags)?;
        for (position, medium) in edition.media.iter().enumerate() {
            transaction
                .execute(
                    "INSERT INTO media VALUES (?1,?2,?3,?4,?5)",
                    params![
                        Uuid::new_v4().to_string(),
                        edition_id,
                        (position + 1) as i64,
                        medium.carrier_id,
                        medium.label
                    ],
                )
                .map_err(db_error)?;
        }
        edition_id
    } else {
        let id = request
            .existing_edition_id
            .as_ref()
            .ok_or_else(|| AppError::new("validation", "缺少发行版本"))?;
        let exists: bool = transaction
            .query_row(
                "SELECT EXISTS(SELECT 1 FROM active_copies WHERE edition_id=?1)",
                [id],
                |row| row.get(0),
            )
            .map_err(db_error)?;
        if !exists {
            return Err(AppError::new("not_found", "发行版本不存在"));
        }
        id.clone()
    };
    let id = Uuid::new_v4().to_string();
    let value = &request.copy;
    if value.sale.is_some() {
        return Err(AppError::new("validation", "请先添加购入记录，再标记为已出。"));
    }
    transaction
        .execute(
            "INSERT INTO copies VALUES (?1,?2,?3,?4,?5,?6,?7,1)",
            params![
                id,
                edition_id,
                value.status,
                chrono::Utc::now().to_rfc3339(),
                value.acquired_at,
                value.storage_location,
                value.notes
            ],
        )
        .map_err(db_error)?;
    transaction
        .execute(
            "INSERT INTO purchases VALUES (?1,?2,?3,?4,?5)",
            params![
                id,
                value.amount_minor,
                value.currency,
                value.seller,
                value.purchase_url
            ],
        )
        .map_err(db_error)?;
    if let Some(physical) = &request.physical {
        if let Some(faces) = &physical.disc_faces {
            let draft = request.edition.as_ref().filter(|_| request.existing_edition_id.is_none())
                .ok_or_else(|| AppError::new("invalid_disc", "同版副本沿用已有碟面，请在版本编辑中修改。"))?;
            crate::discs::sync_faces(transaction, &edition_id, draft, Some(faces))?;
        }
        crate::archives::create_entries(transaction, &id, &edition_id, &physical.accessories)?;
    }
    Ok(id)
}
pub fn update(connection: &mut Connection, request: &UpdateCopy) -> Result<String, AppError> {
    let payload = format!(
        "update:{:x}",
        Sha256::digest(
            serde_json::to_vec(request).map_err(|_| AppError::new("validation", "数据编码失败"))?
        )
    );
    let transaction = connection
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(db_error)?;
    if let Some(id) = receipt(&transaction, &request.request_id, &payload)? {
        return Ok(id);
    }
    update_purchase(&transaction, &request.id, request.expected_revision, &request.copy)?;
    save_receipt(&transaction, &request.request_id, &payload, &request.id)?;
    transaction.commit().map_err(db_error)?;
    Ok(request.id.clone())
}

fn update_purchase(
    transaction: &Transaction<'_>, id: &str, revision: i64, value: &CopyDraft,
) -> Result<(), AppError> {
    // Keep the original purchase status constrained by migration 001.
    // A sale row is the single source of truth for the effective sold status.
    let status = if value.sale.is_some() { "owned" } else { &value.status };
    let changed = transaction.execute(
        "UPDATE copies SET status=?1,acquired_at=?2,storage_location=?3,notes=?4,revision=revision+1 WHERE id=?5 AND revision=?6 AND id IN (SELECT id FROM active_copies WHERE id=?5)
         AND (NOT ?7 OR status='owned')",
        params![status,value.acquired_at,value.storage_location,value.notes,id,revision,value.sale.is_some()]
    ).map_err(db_error)?;
    if changed != 1 {
        return Err(AppError::new(
            "conflict",
            "这条收藏已发生变化，请重新打开后再编辑。",
        ));
    }
    if let Some(sale) = &value.sale {
        transaction.execute(
            "INSERT INTO copy_sales(copy_id,sold_at,amount_minor,currency,platform,notes)
             VALUES(?1,?2,?3,?4,?5,?6)
             ON CONFLICT(copy_id) DO UPDATE SET sold_at=excluded.sold_at,amount_minor=excluded.amount_minor,
               currency=excluded.currency,platform=excluded.platform,notes=excluded.notes",
            params![id, sale.sold_at, sale.amount_minor, sale.currency, sale.platform, sale.notes],
        ).map_err(db_error)?;
    } else {
        transaction.execute("DELETE FROM copy_sales WHERE copy_id=?1", [id]).map_err(db_error)?;
    }
    transaction.execute("UPDATE purchases SET amount_minor=?1,currency=?2,seller=?3,purchase_url=?4 WHERE copy_id=?5",
        params![value.amount_minor,value.currency,value.seller,value.purchase_url,id]).map_err(db_error)?;
    Ok(())
}

pub(crate) fn apply_purchases(
    transaction: &Transaction<'_>, purchases: &[PurchaseEdit], edition_id: Option<&str>,
) -> Result<(), AppError> {
    if let (Some(edition), Some(first)) = (edition_id, purchases.first()) {
        let belongs: bool = transaction.query_row(
            "SELECT EXISTS(SELECT 1 FROM active_copies WHERE id=?1 AND edition_id=?2)",
            params![first.id, edition], |row| row.get(0),
        ).map_err(db_error)?;
        if !belongs { return Err(AppError::new("conflict", "这套收藏与当前版本不匹配。")); }
    }
    for edit in purchases {
        update_purchase(transaction, &edit.id, edit.expected_revision, &edit.copy)?;
    }
    Ok(())
}

pub fn update_purchases(connection: &mut Connection, request_id: &str, edits: &[PurchaseEdit]) -> Result<String, AppError> {
    let first = edits.first().ok_or_else(|| AppError::new("validation", "请选择要编辑的购入记录。"))?;
    let encoded = serde_json::to_vec(edits).map_err(|_| AppError::new("validation", "数据编码失败"))?;
    let payload = format!("purchases:{:x}", Sha256::digest(encoded));
    let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate).map_err(db_error)?;
    if let Some(id) = receipt(&transaction, request_id, &payload)? { return Ok(id); }
    apply_purchases(&transaction, edits, None)?;
    save_receipt(&transaction, request_id, &payload, &first.id)?;
    transaction.commit().map_err(db_error)?;
    Ok(first.id.clone())
}
