use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DiscPoint {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DiscAdjust {
    pub exposure: i16,
    pub contrast: i16,
    pub saturation: i16,
    pub clarity: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct DiscEdit {
    pub outer: [DiscPoint; 8],
    pub inner: [DiscPoint; 8],
    pub adjust: DiscAdjust,
    pub trim: f64,
    pub rotation: f64,
    pub auto: bool,
}

impl DiscEdit {
    pub fn valid(&self) -> bool {
        let a = &self.adjust;
        [a.exposure, a.contrast, a.saturation]
            .iter()
            .all(|v| (-50..=50).contains(v))
            && a.clarity <= 100
            && (0.0..=1.5).contains(&self.trim)
            && (-180.0..=180.0).contains(&self.rotation)
            && self
                .outer
                .iter()
                .chain(&self.inner)
                .all(|p| (0.0..8192.0).contains(&p.x) && (0.0..8192.0).contains(&p.y))
    }
}
