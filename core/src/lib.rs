//! Calibration parameters, SE3, and nanosecond timestamps.

mod calibration;
mod project;
mod se3;
mod time;

pub use calibration::{Calibration, CalibrationProfile};
pub use project::project;
pub use se3::{Quaternion, Se3};
pub use time::{PoseBuffer, PoseSample, TimestampNs};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Error {
    ZeroQuaternion,
    NotARotation,
    PoseLength,
    UnorderedSamples,
    MissingFx,
    MissingSize,
    NotFinite,
    BadJson,
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Error::ZeroQuaternion => write!(f, "quaternion norm is zero"),
            Error::NotARotation => write!(f, "matrix is not a rotation"),
            Error::PoseLength => write!(f, "pose needs 16 numbers"),
            Error::UnorderedSamples => write!(f, "pose samples are not in time order"),
            Error::MissingFx => write!(f, "calibration needs fx"),
            Error::MissingSize => write!(f, "calibration needs width and height"),
            Error::NotFinite => write!(f, "calibration number is not finite"),
            Error::BadJson => write!(f, "calibration JSON is not an object"),
        }
    }
}

impl std::error::Error for Error {}
