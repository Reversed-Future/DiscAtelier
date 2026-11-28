//! Resolve an HDMV title's explicitly authored playlist for a saved content bookmark.
//! BD-J, indirect playlist numbers and titles with multiple playlists use normal menu navigation.
use std::{fs::File, io::Read, path::Path};

fn word(data: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_be_bytes(
        data.get(at..at.checked_add(2)?)?.try_into().ok()?,
    ))
}
fn dword(data: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_be_bytes(
        data.get(at..at.checked_add(4)?)?.try_into().ok()?,
    ))
}

fn section(data: &[u8], at: usize) -> Option<&[u8]> {
    let size = usize::try_from(dword(data, at)?).ok()?;
    let start = at.checked_add(4)?;
    data.get(start..start.checked_add(size)?)
}

fn object_id(index: &[u8], title: i32) -> Option<usize> {
    if !index.starts_with(b"INDX") {
        return None;
    }
    let titles = section(index, usize::try_from(dword(index, 8)?).ok()?)?;
    let slot = usize::try_from(title.checked_sub(1)?).ok()?;
    // First Playback and Top Menu precede the array of 12-byte title descriptors.
    if slot >= usize::from(word(titles, 24)?) {
        return None;
    }
    let at = 26 + slot * 12;
    if titles.get(at)? >> 6 != 1 {
        return None;
    }
    Some(usize::from(word(titles, at + 6)?))
}

fn authored_playlist(objects: &[u8], id: usize) -> Option<u32> {
    if !objects.starts_with(b"MOBJ") {
        return None;
    }
    let data = section(objects, 40)?;
    if id >= usize::from(word(data, 4)?) {
        return None;
    }
    let mut at = 6;
    for index in 0..=id {
        let count = usize::from(word(data, at + 2)?);
        at += 4;
        let commands = data.get(at..at + count * 12)?;
        at += commands.len();
        if index != id {
            continue;
        }
        let mut playlist = None;
        for command in commands.chunks_exact(12) {
            // HDMV branch group, PlayPL / PlayPLatPI / PlayPLatMark, immediate first operand.
            if command[0] & 0x1f == 2 && command[1] & 0x0f <= 2 {
                if command[1] & 0x80 == 0 {
                    return None;
                }
                let number = dword(command, 4)?;
                if number > 99999 || playlist.is_some_and(|other| other != number) {
                    return None;
                }
                playlist = Some(number);
            } else if command[0] & 0x1f == 1 && playlist.is_none() {
                // A different title/object may provide the actual content.
                return None;
            }
        }
        return playlist;
    }
    None
}

fn metadata(path: &Path) -> Option<Vec<u8>> {
    const LIMIT: u64 = 8 * 1024 * 1024;
    let file = File::open(path).ok()?;
    let mut data = Vec::new();
    file.take(LIMIT + 1).read_to_end(&mut data).ok()?;
    (data.len() as u64 <= LIMIT).then_some(data)
}

pub fn for_bookmark(root: &Path, title: i32, duration: f64) -> Option<String> {
    if !duration.is_finite() || duration <= 0.0 {
        return None;
    }
    let nav = root.join("BDMV");
    let id = object_id(&metadata(&nav.join("index.bdmv"))?, title)?;
    let number = authored_playlist(&metadata(&nav.join("MovieObject.bdmv"))?, id)?;
    let name = format!("{number:05}.mpls");
    let actual = super::bluray::playlist(root, &name).ok()?.duration_seconds;
    // VLC reports whole milliseconds; reject a different timeline even for a valid authored number.
    ((actual - duration).abs() <= 0.001).then_some(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn objects(commands: &[[u8; 12]]) -> Vec<u8> {
        let mut data = vec![0; 54];
        data[..4].copy_from_slice(b"MOBJ");
        data[40..44].copy_from_slice(&(10u32 + commands.len() as u32 * 12).to_be_bytes());
        data[48..50].copy_from_slice(&1u16.to_be_bytes());
        data[52..54].copy_from_slice(&(commands.len() as u16).to_be_bytes());
        for command in commands {
            data.extend_from_slice(command);
        }
        data
    }

    #[test]
    fn accepts_only_an_explicit_unambiguous_playlist_in_the_same_object() {
        let direct = [0x42, 0x82, 0, 0, 0, 0, 0, 2, 0, 0, 0, 3];
        let mut indirect = direct;
        indirect[1] &= 0x7f;
        let mut other = direct;
        other[7] = 3;
        assert_eq!(authored_playlist(&objects(&[direct]), 0), Some(2));
        assert_eq!(authored_playlist(&objects(&[direct, other]), 0), None);
        assert_eq!(authored_playlist(&objects(&[indirect]), 0), None);
        assert_eq!(authored_playlist(&objects(&[direct])[..55], 0), None);
    }
}
