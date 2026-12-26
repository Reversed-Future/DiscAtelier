use discatelier_contracts::PlaybackPhase;
use std::time::{Duration, Instant};

// The ended snapshot can arrive before the queue starts its next request.
const END_GRACE: Duration = Duration::from_millis(1200);

#[derive(Default, Debug, PartialEq)]
pub(super) enum Display {
    #[default]
    Hidden,
    Active,
    Switching,
    Waiting(Instant),
}

impl Display {
    pub fn observe(&mut self, phase: Option<&PlaybackPhase>, busy: bool, now: Instant) {
        *self = match phase {
            Some(p) if p.active() => Self::Active,
            Some(PlaybackPhase::Ended) | None if *self != Self::Hidden => {
                if busy {
                    Self::Switching
                } else if let Self::Waiting(deadline) = self {
                    Self::Waiting(*deadline)
                } else {
                    Self::Waiting(now + END_GRACE)
                }
            }
            _ => Self::Hidden,
        };
    }

    pub fn expire(&mut self, now: Instant) -> Option<Duration> {
        if let Self::Waiting(deadline) = self {
            if *deadline > now {
                return Some(*deadline - now);
            }
            *self = Self::Hidden;
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use PlaybackPhase::*;

    #[test]
    fn late_timer_does_not_hide_the_next_song() {
        let now = Instant::now();
        let mut display = Display::Active;
        display.observe(Some(&Ended), false, now);
        assert_eq!(display.expire(now), Some(END_GRACE));
        display.observe(None, true, now);
        display.expire(now + END_GRACE * 2);
        assert_eq!(display, Display::Switching);
        for phase in [Loading, Playing, Paused, Buffering] {
            display.observe(Some(&phase), false, now);
            display.expire(now + END_GRACE * 3);
            assert_eq!(display, Display::Active);
        }
    }

    #[test]
    fn repeated_polls_do_not_extend_a_real_end() {
        let now = Instant::now();
        let mut display = Display::Switching;
        display.observe(Some(&Ended), false, now);
        display.observe(None, false, now + END_GRACE / 2);
        display.expire(now + END_GRACE);
        assert_eq!(display, Display::Hidden);
        display.observe(Some(&Ended), true, now + END_GRACE);
        assert_eq!(display, Display::Hidden);
    }

    #[test]
    fn explicit_stop_and_errors_hide_immediately() {
        for phase in [Stopped, Failed, Interrupted] {
            let mut display = Display::Switching;
            display.observe(Some(&phase), true, Instant::now());
            assert_eq!(display, Display::Hidden);
        }
    }
}
