use serde::Deserialize;

use crate::se3::Se3;
use crate::Error;

#[derive(Clone, Copy, Debug)]
pub struct Calibration {
    fx: f64,
    fy: f64,
    cx: f64,
    cy: f64,
    k1: f64,
    k2: f64,
    p1: f64,
    p2: f64,
    k3: f64,
    width: u32,
    height: u32,
}

impl Calibration {
    pub fn new(
        fx: f64,
        fy: f64,
        cx: f64,
        cy: f64,
        k1: f64,
        k2: f64,
        p1: f64,
        p2: f64,
        k3: f64,
        width: u32,
        height: u32,
    ) -> Result<Self, Error> {
        if ![fx, fy, cx, cy, k1, k2, p1, p2, k3]
            .into_iter()
            .all(f64::is_finite)
        {
            return Err(Error::NotFinite);
        }
        Ok(Self {
            fx,
            fy,
            cx,
            cy,
            k1,
            k2,
            p1,
            p2,
            k3,
            width,
            height,
        })
    }

    pub fn fx(self) -> f64 {
        self.fx
    }

    pub fn fy(self) -> f64 {
        self.fy
    }

    pub fn cx(self) -> f64 {
        self.cx
    }

    pub fn cy(self) -> f64 {
        self.cy
    }

    pub fn k1(self) -> f64 {
        self.k1
    }

    pub fn k2(self) -> f64 {
        self.k2
    }

    pub fn p1(self) -> f64 {
        self.p1
    }

    pub fn p2(self) -> f64 {
        self.p2
    }

    pub fn k3(self) -> f64 {
        self.k3
    }

    pub fn width(self) -> u32 {
        self.width
    }

    pub fn height(self) -> u32 {
        self.height
    }
}

/// Intrinsics plus `T_C_W`. The pose maps a world point into the camera.
#[derive(Clone, Copy, Debug)]
pub struct CalibrationProfile {
    calibration: Calibration,
    pose: Se3,
}

impl CalibrationProfile {
    pub fn from_json(text: &str) -> Result<Self, Error> {
        let raw: Raw = serde_json::from_str(text).map_err(|_| Error::BadJson)?;
        let fx = raw.fx.ok_or(Error::MissingFx)?;
        if !fx.is_finite() {
            return Err(Error::NotFinite);
        }
        let width = raw.width.ok_or(Error::MissingSize)?;
        let height = raw.height.ok_or(Error::MissingSize)?;
        let fy = raw.fy.unwrap_or(fx);
        let calibration = Calibration::new(
            fx,
            fy,
            raw.cx.unwrap_or(f64::from(width) / 2.0),
            raw.cy.unwrap_or(f64::from(height) / 2.0),
            raw.k1.unwrap_or(0.0),
            raw.k2.unwrap_or(0.0),
            raw.p1.unwrap_or(0.0),
            raw.p2.unwrap_or(0.0),
            raw.k3.unwrap_or(0.0),
            width,
            height,
        )?;
        let pose = match raw.pose {
            None => Se3::identity(),
            Some(values) if values.len() == 16 => {
                let mut row = [0.0; 16];
                row.copy_from_slice(&values);
                Se3::from_row_major(row)?
            }
            Some(_) => return Err(Error::PoseLength),
        };
        Ok(Self { calibration, pose })
    }

    pub fn calibration(self) -> Calibration {
        self.calibration
    }

    pub fn pose(self) -> Se3 {
        self.pose
    }
}

#[derive(Deserialize)]
struct Raw {
    fx: Option<f64>,
    fy: Option<f64>,
    cx: Option<f64>,
    cy: Option<f64>,
    k1: Option<f64>,
    k2: Option<f64>,
    p1: Option<f64>,
    p2: Option<f64>,
    k3: Option<f64>,
    width: Option<u32>,
    height: Option<u32>,
    pose: Option<Vec<f64>>,
}
