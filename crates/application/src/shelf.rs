use discatelier_contracts::{LibraryCopy, TagMatchMode};
use std::collections::{BTreeSet, HashSet};

pub fn filter(
    copies: &mut Vec<LibraryCopy>,
    tags: &[String],
    artist: &str,
    mode: TagMatchMode,
) -> (Vec<String>, Vec<String>) {
    let selected: HashSet<_> = tags.iter().map(String::as_str).collect();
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
        artist_matches && matches_tags(&edition.tags, &selected, mode)
    });
    (
        tag_options.into_iter().collect(),
        artist_options.into_iter().collect(),
    )
}

fn matches_tags(tags: &[String], selected: &HashSet<&str>, mode: TagMatchMode) -> bool {
    selected.is_empty()
        || match mode {
            TagMatchMode::Any => tags.iter().any(|tag| selected.contains(tag.as_str())),
            TagMatchMode::All => selected
                .iter()
                .all(|name| tags.iter().any(|tag| tag.as_str() == *name)),
        }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tag_modes_filter_by_any_or_all_of_the_selected_tags() {
        let tags = vec!["原声".into(), "现场".into()];
        for (selected, any, all) in [
            (vec![], true, true),
            (vec!["原声"], true, true),
            (vec!["现场", "原声"], true, true),
            (vec!["现场", "限定"], true, false),
            (vec!["限定"], false, false),
        ] {
            let selected = selected.into_iter().collect();
            assert_eq!(matches_tags(&tags, &selected, TagMatchMode::Any), any);
            assert_eq!(matches_tags(&tags, &selected, TagMatchMode::All), all);
        }
    }
}
