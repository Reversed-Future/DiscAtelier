use std::time::Duration;

#[derive(Debug, PartialEq)]
pub(crate) enum Step {
    Wait,
    Select(i32),
    Seek(f64),
    Ready,
    TimedOut,
}

pub(crate) struct TitleResume {
    title: i32,
    seconds: f64,
    last_select: Option<Duration>,
    last_seek: Option<Duration>,
    landed: Option<Duration>,
}

impl TitleResume {
    pub(crate) fn new(title: i32, seconds: f64) -> Self {
        Self {
            title,
            seconds,
            last_select: None,
            last_seek: None,
            landed: None,
        }
    }

    pub(crate) fn step(
        &mut self,
        now: Duration,
        listed: bool,
        current: Option<i32>,
        duration: Option<f64>,
        position: f64,
        seekable: bool,
    ) -> Step {
        if now >= Duration::from_secs(90) {
            return Step::TimedOut;
        }
        if !listed {
            return Step::Wait;
        }
        if current != Some(self.title) {
            self.last_seek = None;
            self.landed = None;
            // Disc-authored opening clips may ignore title changes until their menu is ready.
            if self
                .last_select
                .is_none_or(|last| now - last >= Duration::from_secs(4))
            {
                self.last_select = Some(now);
                return Step::Select(self.title);
            }
            return Step::Wait;
        }
        if self.seconds == 0.0 {
            return Step::Ready;
        }
        // A title number can change before the clock/duration of its opening clip changes.
        if !seekable || !duration.is_some_and(|length| length + 0.5 >= self.seconds) {
            self.landed = None;
            return Step::Wait;
        }
        if (self.seconds - 0.75..=self.seconds + 5.0).contains(&position) {
            let landed = *self.landed.get_or_insert(now);
            return if now - landed >= Duration::from_millis(450) {
                Step::Ready
            } else {
                Step::Wait
            };
        }
        self.landed = None;
        if self
            .last_seek
            .is_none_or(|last| now - last >= Duration::from_secs(3))
        {
            self.last_seek = Some(now);
            return Step::Seek(self.seconds);
        }
        Step::Wait
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn sec(n: u64) -> Duration {
        Duration::from_secs(n)
    }

    #[test]
    fn retries_after_an_opening_clip_and_verifies_the_actual_clock() {
        let mut r = TitleResume::new(1, 2440.0);
        assert_eq!(
            r.step(sec(1), true, Some(15), Some(13.0), 1.0, true),
            Step::Select(1)
        );
        assert_eq!(
            r.step(sec(3), true, Some(15), Some(13.0), 3.0, true),
            Step::Wait
        );
        assert_eq!(
            r.step(sec(13), true, Some(15), Some(13.0), 12.5, true),
            Step::Select(1)
        );
        assert_eq!(
            r.step(sec(14), true, Some(1), Some(13.0), 0.0, true),
            Step::Wait
        );
        assert_eq!(
            r.step(sec(15), true, Some(1), Some(6395.0), 0.0, true),
            Step::Seek(2440.0)
        );
        assert_eq!(
            r.step(sec(18), true, Some(1), Some(6395.0), 2.0, true),
            Step::Seek(2440.0)
        );
        assert_eq!(
            r.step(sec(19), true, Some(1), Some(6395.0), 2440.1, true),
            Step::Wait
        );
        assert_eq!(
            r.step(sec(20), true, Some(1), Some(6395.0), 2440.8, true),
            Step::Ready
        );
    }
}
