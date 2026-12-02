use discatelier_contracts::LibraryCopy;
use std::collections::{BTreeSet, HashSet};

pub fn filter(
    copies: &mut Vec<LibraryCopy>,
    tags: &[String],
    artist: &str,
) -> (Vec<String>, Vec<String>) {
    let selected: HashSet<_> = tags.iter().collect();
    let mut tag_options = BTreeSet::new();
    let mut artist_options = BTreeSet::new();
    copies.retain(|item| {
        let edition = &item.edition;
        tag_options.extend(edition.tags.iter().cloned());
        let mut artist_matches = artist.is_empty();
        if edition.category_id == "music" {
            for name in edition
                .creator
                .split(" / ")
                .flat_map(|credit| credit.split('、'))
                .map(str::trim)
                .filter(|name| !name.is_empty())
            {
                artist_options.insert(name.to_owned());
                artist_matches |= name == artist;
            }
        }
        artist_matches
            && (selected.is_empty() || edition.tags.iter().any(|tag| selected.contains(tag)))
    });
    (
        tag_options.into_iter().collect(),
        artist_options.into_iter().collect(),
    )
}
