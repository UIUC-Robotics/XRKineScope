use crate::Error;

/// Unit quaternion, `x y z w`.
#[derive(Clone, Copy, Debug)]
pub struct Quaternion {
    x: f64,
    y: f64,
    z: f64,
    w: f64,
}

impl Quaternion {
    pub fn new(x: f64, y: f64, z: f64, w: f64) -> Result<Self, Error> {
        if ![x, y, z, w].into_iter().all(f64::is_finite) {
            return Err(Error::NotFinite);
        }
        let norm = (x * x + y * y + z * z + w * w).sqrt();
        if norm == 0.0 {
            return Err(Error::ZeroQuaternion);
        }
        Ok(Self {
            x: x / norm,
            y: y / norm,
            z: z / norm,
            w: w / norm,
        })
    }

    pub fn identity() -> Self {
        Self {
            x: 0.0,
            y: 0.0,
            z: 0.0,
            w: 1.0,
        }
    }

    pub fn from_axis_angle(axis: [f64; 3], radians: f64) -> Result<Self, Error> {
        if !radians.is_finite() {
            return Err(Error::NotFinite);
        }
        let norm = (axis[0] * axis[0] + axis[1] * axis[1] + axis[2] * axis[2]).sqrt();
        if norm == 0.0 || !norm.is_finite() {
            return Err(Error::ZeroQuaternion);
        }
        let half = radians * 0.5;
        let scale = half.sin() / norm;
        Self::new(
            axis[0] * scale,
            axis[1] * scale,
            axis[2] * scale,
            half.cos(),
        )
    }

    pub fn rotate(self, point: [f64; 3]) -> [f64; 3] {
        let (x, y, z) = (point[0], point[1], point[2]);
        let tx = 2.0 * (self.y * z - self.z * y);
        let ty = 2.0 * (self.z * x - self.x * z);
        let tz = 2.0 * (self.x * y - self.y * x);
        [
            x + self.w * tx + (self.y * tz - self.z * ty),
            y + self.w * ty + (self.z * tx - self.x * tz),
            z + self.w * tz + (self.x * ty - self.y * tx),
        ]
    }

    fn conjugate(self) -> Self {
        Self {
            x: -self.x,
            y: -self.y,
            z: -self.z,
            w: self.w,
        }
    }

    fn negate(self) -> Self {
        Self {
            x: -self.x,
            y: -self.y,
            z: -self.z,
            w: -self.w,
        }
    }

    /// Hamilton product. `self` is applied after `next` when both act on a vector.
    fn mul(self, next: Self) -> Self {
        let w = self.w * next.w - self.x * next.x - self.y * next.y - self.z * next.z;
        let x = self.w * next.x + self.x * next.w + self.y * next.z - self.z * next.y;
        let y = self.w * next.y - self.x * next.z + self.y * next.w + self.z * next.x;
        let z = self.w * next.z + self.x * next.y - self.y * next.x + self.z * next.w;
        Self::new(x, y, z, w).expect("product of unit quaternions is a unit quaternion")
    }

    pub fn slerp(self, mut other: Self, t: f64) -> Self {
        let mut dot = self.x * other.x + self.y * other.y + self.z * other.z + self.w * other.w;
        if dot < 0.0 {
            other = other.negate();
            dot = -dot;
        }
        if dot > 0.9995 {
            return Self::new(
                self.x + t * (other.x - self.x),
                self.y + t * (other.y - self.y),
                self.z + t * (other.z - self.z),
                self.w + t * (other.w - self.w),
            )
            .expect("near slerp stays finite");
        }
        let theta = dot.clamp(-1.0, 1.0).acos();
        let sin_theta = theta.sin();
        let w0 = ((1.0 - t) * theta).sin() / sin_theta;
        let w1 = (t * theta).sin() / sin_theta;
        Self::new(
            w0 * self.x + w1 * other.x,
            w0 * self.y + w1 * other.y,
            w0 * self.z + w1 * other.z,
            w0 * self.w + w1 * other.w,
        )
        .expect("slerp stays finite")
    }
}

/// Rigid transform. `T` maps a source point into the destination, `R p + t`.
#[derive(Clone, Copy, Debug)]
pub struct Se3 {
    rotation: Quaternion,
    translation: [f64; 3],
}

impl Se3 {
    pub fn identity() -> Self {
        Self {
            rotation: Quaternion::identity(),
            translation: [0.0, 0.0, 0.0],
        }
    }

    pub fn new(rotation: Quaternion, translation: [f64; 3]) -> Result<Self, Error> {
        if !translation.into_iter().all(f64::is_finite) {
            return Err(Error::NotFinite);
        }
        Ok(Self {
            rotation,
            translation,
        })
    }

    /// Row-major 4×4. The top-left 3×3 is a rotation. The last column is translation.
    pub fn from_row_major(m: [f64; 16]) -> Result<Self, Error> {
        if !m.into_iter().all(f64::is_finite) {
            return Err(Error::NotFinite);
        }
        let bottom = [m[12], m[13], m[14], m[15]];
        if (bottom[0]).abs() > 1e-6
            || bottom[1].abs() > 1e-6
            || bottom[2].abs() > 1e-6
            || (bottom[3] - 1.0).abs() > 1e-6
        {
            return Err(Error::NotARotation);
        }
        let rows = [[m[0], m[1], m[2]], [m[4], m[5], m[6]], [m[8], m[9], m[10]]];
        if !is_rotation(rows) {
            return Err(Error::NotARotation);
        }
        Ok(Self {
            rotation: quaternion_from_rotation(rows)?,
            translation: [m[3], m[7], m[11]],
        })
    }

    pub fn translation(self) -> [f64; 3] {
        self.translation
    }

    pub fn transform_point(self, point: [f64; 3]) -> [f64; 3] {
        let rotated = self.rotation.rotate(point);
        [
            rotated[0] + self.translation[0],
            rotated[1] + self.translation[1],
            rotated[2] + self.translation[2],
        ]
    }

    /// `self` is `T_a_b`. `next` is `T_b_c`. The result is `T_a_c`.
    pub fn compose(self, next: Self) -> Self {
        let rotated = self.rotation.rotate(next.translation);
        Self {
            rotation: self.rotation.mul(next.rotation),
            translation: [
                rotated[0] + self.translation[0],
                rotated[1] + self.translation[1],
                rotated[2] + self.translation[2],
            ],
        }
    }

    pub fn inverse(self) -> Self {
        let rotation = self.rotation.conjugate();
        let translated = rotation.rotate(self.translation);
        Self {
            rotation,
            translation: [-translated[0], -translated[1], -translated[2]],
        }
    }

    pub fn interpolate(self, other: Self, t: f64) -> Self {
        Self {
            rotation: self.rotation.slerp(other.rotation, t),
            translation: [
                self.translation[0] + t * (other.translation[0] - self.translation[0]),
                self.translation[1] + t * (other.translation[1] - self.translation[1]),
                self.translation[2] + t * (other.translation[2] - self.translation[2]),
            ],
        }
    }
}

fn is_rotation(rows: [[f64; 3]; 3]) -> bool {
    if (det3(rows) - 1.0).abs() > 1e-6 {
        return false;
    }
    for i in 0..3 {
        for j in 0..3 {
            let mut dot = 0.0;
            for k in 0..3 {
                dot += rows[i][k] * rows[j][k];
            }
            let expect = if i == j { 1.0 } else { 0.0 };
            if (dot - expect).abs() > 1e-6 {
                return false;
            }
        }
    }
    true
}

fn det3(r: [[f64; 3]; 3]) -> f64 {
    r[0][0] * (r[1][1] * r[2][2] - r[1][2] * r[2][1])
        - r[0][1] * (r[1][0] * r[2][2] - r[1][2] * r[2][0])
        + r[0][2] * (r[1][0] * r[2][1] - r[1][1] * r[2][0])
}

fn quaternion_from_rotation(r: [[f64; 3]; 3]) -> Result<Quaternion, Error> {
    let trace = r[0][0] + r[1][1] + r[2][2];
    let (x, y, z, w) = if trace > 0.0 {
        let s = (trace + 1.0).sqrt() * 2.0;
        (
            (r[2][1] - r[1][2]) / s,
            (r[0][2] - r[2][0]) / s,
            (r[1][0] - r[0][1]) / s,
            0.25 * s,
        )
    } else if r[0][0] > r[1][1] && r[0][0] > r[2][2] {
        let s = (1.0 + r[0][0] - r[1][1] - r[2][2]).sqrt() * 2.0;
        (
            0.25 * s,
            (r[0][1] + r[1][0]) / s,
            (r[0][2] + r[2][0]) / s,
            (r[2][1] - r[1][2]) / s,
        )
    } else if r[1][1] > r[2][2] {
        let s = (1.0 + r[1][1] - r[0][0] - r[2][2]).sqrt() * 2.0;
        (
            (r[0][1] + r[1][0]) / s,
            0.25 * s,
            (r[1][2] + r[2][1]) / s,
            (r[0][2] - r[2][0]) / s,
        )
    } else {
        let s = (1.0 + r[2][2] - r[0][0] - r[1][1]).sqrt() * 2.0;
        (
            (r[0][2] + r[2][0]) / s,
            (r[1][2] + r[2][1]) / s,
            0.25 * s,
            (r[1][0] - r[0][1]) / s,
        )
    };
    Quaternion::new(x, y, z, w)
}
