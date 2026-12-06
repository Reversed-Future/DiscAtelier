use serde::Serialize;
#[derive(Serialize)]
pub struct Measurement {
    source: u32,
    height: u32,
    target: u32,
    preload: f64,
    coverage: f64,
    average: f64,
    p95: f64,
    samples: u32,
}
pub(super) fn parse(text: &str) -> Option<Vec<Measurement>> {
    const GROUPS: [(u32, u32); 7] = [
        (1080, 1080),
        (1080, 900),
        (1080, 720),
        (1440, 1440),
        (1440, 1080),
        (1440, 900),
        (1440, 720),
    ];
    const TARGETS: [u32; 6] = [2, 3, 4, 30, 60, 120];
    const COUNT: usize = GROUPS.len() * TARGETS.len();
    let mut output = Vec::with_capacity(COUNT);
    let groups = GROUPS.into_iter().flat_map(|group| [group; TARGETS.len()]);
    for (line, (source, height)) in text.lines().zip(groups) {
        let mut fields = line.split(',');
        if fields.next()?.parse::<u32>().ok()? != source
            || fields.next()?.parse::<u32>().ok()? != height
        {
            return None;
        }
        let target = fields.next()?.parse::<u32>().ok()?;
        if target != TARGETS[output.len() % TARGETS.len()] {
            return None;
        }
        let average = fields.next()?.parse::<f64>().ok()?;
        let p95 = fields.next()?.parse::<f64>().ok()?;
        let samples = fields.next()?.parse::<u32>().ok()?;
        let preload = fields.next()?.parse::<f64>().ok()?;
        let coverage = fields.next()?.parse::<f64>().ok()?;
        if samples != (if target == 30 { 12 } else { 48 })
            || !preload.is_finite()
            || !coverage.is_finite()
            || preload < coverage
            || (target <= 4 && (preload != 0. || coverage != 0.))
            || (target > 4 && !(0. < coverage && coverage <= 1400.))
            || fields.next().is_some()
            || !average.is_finite()
            || !p95.is_finite()
            || average <= 0.
            || p95 <= 0.
        {
            return None;
        }
        output.push(Measurement {
            source,
            height,
            target,
            preload,
            coverage,
            average,
            p95,
            samples,
        });
    }
    (output.len() == COUNT && text.lines().count() == COUNT).then_some(output)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_incomplete_and_non_finite_results() {
        let block = [1440,1080,900,720].map(|h|format!("{h},2,41,45,48,0,0\n{h},3,50,55,48,0,0\n{h},4,71,79,48,0,0\n{h},30,41,45,12,1375,1375\n{h},60,41,45,48,1500,1375\n{h},120,41,45,48,1000,1000\n")).concat();
        let data = [1080, 1440]
            .map(|source| {
                block
                    .lines()
                    .filter(|line| source == 1440 || !line.starts_with("1440,"))
                    .map(|line| format!("{source},{line}\n"))
                    .collect::<String>()
            })
            .concat();
        assert_eq!(parse(&data).unwrap().len(), 42);
        assert!(parse(&data.replace("1440,", "1080,")).is_none());
        assert!(parse(&data.replace(",3,50", ",2,50")).is_none());
        assert!(parse(&data.replace(",4,71,79,48,0,0", ",4,71,79,48,100,100")).is_none());
        assert!(parse(&data.replace("41", "NaN")).is_none());
        assert!(parse(&data.replace("48", "1")).is_none());
        assert!(parse(&data.replace("1375", "NaN")).is_none());
        assert!(parse(&data.replace(",120,", ",60,")).is_none());
        assert!(parse("900,27,31,48").is_none());
    }
}
