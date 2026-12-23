"""Regenerate the bundled DiscAtelier physical game index using Python 3.11+."""
import hashlib
import io
import json
from pathlib import Path
import re
import sqlite3
import subprocess
import unicodedata
import zipfile

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "apps/desktop/src-tauri/catalog/madb.zip"
VERSION = "1.2.23"
SOURCE = f"https://github.com/mediaarts-db/dataset/releases/download/{VERSION}"
DIGESTS = {
    301: "81f256511eac56e4a96906ecea975683837ae3255bf5a046e50c2e85e09ba839",
    305: "9f4671d1aa9347769b56dce763045ec5a4f21d1618b410a935488176148d30d5",
    306: "7a3b6ea889e56c3faf9a9a579b0dc4a94c0fa7311275f54d65fa56a679c12b2e",
}
NOTICE = f"MADB {VERSION} · メディア芸術データベースデータセットは、自由な二次利用が可能です。由 DiscAtelier 筛选、整理。"
PLATFORMS = {
    "プレイステーション": "PS1", "プレイステーション2": "PS2", "プレイステーション3": "PS3",
    "プレイステーション4": "PS4", "プレイステーション5": "PS5", "プレイステーション・ポータブル": "PSP",
    "プレイステーション Vita": "PS Vita", "プレイステーションVita": "PS Vita",
    "ニンテンドーDS": "Nintendo DS", "ニンテンドー3DS": "Nintendo 3DS",
    "ニンテンドーゲームキューブ": "GameCube", "スーパーファミコン": "Super Famicom",
    "ファミリーコンピュータ": "Famicom", "ゲームボーイ": "Game Boy",
    "ゲームボーイアドバンス": "Game Boy Advance", "セガサターン": "Sega Saturn",
    "ドリームキャスト": "Dreamcast", "メガドライブ": "Mega Drive", "ゲームギア": "Game Gear",
    "PCエンジン": "PC Engine", "ネオジオ": "Neo Geo", "ネオジオCD": "Neo Geo CD",
    "ネオジオポケット": "Neo Geo Pocket", "ワンダースワン": "WonderSwan",
}
LANGUAGES = {"jpn": "日语", "日本語": "日语", "eng": "英语", "英語": "英语",
             "chi": "中文", "zho": "中文", "kor": "韩语", "ger": "德语"}
FORMATS = {
    "CD-ROM": "cd", "Compact Disc": "cd", "Blu-Ray Disc": "bd", "DVD-ROM": "dvd",
    "DVD-Video": "dvd", "コンパクトカセット": "cassette", "DSカード": "cartridge",
    "3DSカード": "cartridge", "PlayStation Vitaカード": "cartridge",
    "ゲームカード (Nintendo Switch)": "cartridge", "HuCARD": "cartridge",
}


def records(number):
    name = f"metadata{number}_json.zip"
    cache = ROOT / "artifacts" / VERSION / name
    data = cache.read_bytes() if cache.exists() else subprocess.check_output(
        ["curl", "-fsSL", "--max-time", "120", "--retry", "2", f"{SOURCE}/{name}"])
    if hashlib.sha256(data).hexdigest() != DIGESTS[number]:
        raise ValueError(f"Incorrect SHA-256 for {name}")
    if not cache.exists():
        cache.parent.mkdir(parents=True, exist_ok=True)
        cache.write_bytes(data)
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        return json.loads(archive.read(f"metadata{number}.json"))["@graph"]


def values(record, key):
    raw = record.get(key, [])
    return [(v["@value"] if isinstance(v, dict) else v).strip()
            for v in (raw if isinstance(raw, list) else [raw])]


def fold(text):
    # Only the full-text search index is normalized. Preserve all source codes.
    return re.sub(r"[\s-]", "", unicodedata.normalize("NFKC", text).lower())


def medium(row):
    fmt = row.get("ma:mediaFormat", "").strip()
    if not fmt:
        # Some NDL packages explicitly list the carrier only in the description.
        head = str(row.get("schema:description", "")).partition(" ;")[0]
        if head == "キャリア: ROMカートリッジ 1個":
            return "cartridge", "", 1
        disc = re.fullmatch(r"キャリア: (Blu-ray Disc|Ultra HD Blu-ray|DVD-ROM|CD-ROM) ([12])枚", head)
        if disc:
            kind = {"Blu-ray Disc": "bd", "Ultra HD Blu-ray": "bd", "DVD-ROM": "dvd", "CD-ROM": "cd"}
            return kind[disc[1]], disc[1], int(disc[2])
    carrier = row.get("ma:carrierType", "")
    kind = FORMATS.get(fmt, {"コンピュータ・チップ・カートリッジ": "cartridge",
                            "コンピュータ・テープ・カセット": "cassette"}.get(carrier, "other"))
    label = {"ディスク": "光盘", "Wiiディスク": "Wii 光盘", "直径8cmディスク": "8 cm 光盘"}.get(fmt, fmt)
    extent = row.get("schema:materialExtent", "")
    count = re.fullmatch(r"([1-9]\d?) +computer (?:discs?|disc cartridges?|chip cartridges?|tape cassettes?)", extent)
    return kind, label, int(count[1]) if count else 1


def build(db):
    db.executescript("""
        CREATE TABLE source(version TEXT, notice TEXT);
        CREATE TABLE packages(id TEXT PRIMARY KEY, title TEXT, platform TEXT, version TEXT,
            released TEXT, publisher TEXT, language TEXT, rating TEXT, barcode TEXT,
            catalog TEXT, carrier TEXT, label TEXT, quantity INTEGER, terms TEXT);
        CREATE TABLE platforms(name TEXT, package INTEGER, PRIMARY KEY(name, package)) WITHOUT ROWID;
    """)
    db.execute("INSERT INTO source VALUES (?,?)", (VERSION, NOTICE))
    variations = {v["@id"]: v for v in records(305)}
    works = {w["@id"]: w for w in records(306)}
    for row in records(301):
        if row.get("ma:additionalGenre") != "物理パッケージ":
            continue
        variation = variations.get(row.get("ma:embodimentOf", {}).get("@id"), {})
        work = works.get(row.get("ma:workEmbodimentOf", {}).get("@id"), {})
        names = values(row, "schema:gamePlatform") or values(variation, "schema:gamePlatform")
        platforms = list(dict.fromkeys(PLATFORMS.get(name, name) for name in names if name))
        lang = row.get("schema:inLanguage") or variation.get("schema:inLanguage", "")
        codes = values(row, "schema:gtin")
        products = values(row, "schema:productID")
        title = row["rdfs:label"].strip()
        identifier = row["schema:identifier"]
        aliases = [title, identifier, *codes, *products, *values(row, "ma:variantTitle")]
        for rec in (row, work):
            aliases.extend(values(rec, "schema:name"))
            aliases.extend(values(rec, "schema:alternateName"))
        terms = "\n".join(dict.fromkeys(map(fold, aliases)))
        ratings = [v.removeprefix("https://collection.rcgs.jp/resource/") for v in values(row, "schema:contentRating")]
        result = db.execute("INSERT INTO packages VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)", (
            identifier, title, " / ".join(platforms), " / ".join(values(row, "schema:version")),
            row.get("ma:datePublished") or row.get("schema:datePublished", ""),
            " / ".join(values(row, "schema:publisher") or values(row, "ma:publisher")),
            LANGUAGES.get(lang, lang), " / ".join(ratings), "\n".join(codes), "\n".join(products),
            *medium(row), terms))
        db.executemany("INSERT INTO platforms VALUES (?,?)", [(p, result.lastrowid) for p in platforms])
    count, missing = db.execute("SELECT count(*), sum(title='') FROM packages").fetchone()
    if count != 41712 or missing or db.execute("PRAGMA integrity_check").fetchone() != ("ok",):
        raise ValueError(f"Unexpected catalog: {count} records, {missing} missing titles")
    db.commit()
    return db.serialize()


if __name__ == "__main__":
    content = build(sqlite3.connect(":memory:"))
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(OUT, "w") as output:
        output.writestr(zipfile.ZipInfo("madb.sqlite3"), content, zipfile.ZIP_DEFLATED, compresslevel=9)
        output.comment = NOTICE.encode()
    print(VERSION, len(content), OUT.stat().st_size, hashlib.sha256(OUT.read_bytes()).hexdigest())
