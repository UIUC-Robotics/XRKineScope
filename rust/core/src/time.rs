use crate::se3::Se3;
use crate::Error;

/// Nanoseconds on one clock. The clock id stays with the sample that carries this value.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct TimestampNs(i64);

impl TimestampNs {
    pub fn new(nanoseconds: i64) -> Self {
        Self(nanoseconds)
    }

    pub fn get(self) -> i64 {
        self.0
    }
}

#[derive(Clone, Copy, Debug)]
pub struct PoseSample {
    pub time: TimestampNs,
    pub pose: Se3,
}

/// Poses ordered by time. A query between two samples is interpolated. A query outside the span is absent.
#[derive(Clone, Debug)]
pub struct PoseBuffer {
    samples: Vec<PoseSample>,
}

impl PoseBuffer {
    pub fn new(samples: Vec<PoseSample>) -> Result<Self, Error> {
        for pair in samples.windows(2) {
            if pair[1].time <= pair[0].time {
                return Err(Error::UnorderedSamples);
            }
        }
        Ok(Self { samples })
    }

    pub fn query(&self, time: TimestampNs) -> Option<Se3> {
        let index = self
            .samples
            .binary_search_by_key(&time, |sample| sample.time);
        match index {
            Ok(hit) => Some(self.samples[hit].pose),
            Err(0) => None,
            Err(index) if index == self.samples.len() => None,
            Err(index) => {
                let before = self.samples[index - 1];
                let after = self.samples[index];
                let span = (after.time.get() - before.time.get()) as f64;
                let t = (time.get() - before.time.get()) as f64 / span;
                Some(before.pose.interpolate(after.pose, t))
            }
        }
    }
}
