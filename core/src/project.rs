use crate::calibration::Calibration;
use crate::se3::Se3;

/// OpenCV pinhole projection. `None` means the point is not in front of the camera.
pub fn project(calibration: &Calibration, t_c_w: &Se3, point_w: [f64; 3]) -> Option<(f64, f64)> {
    let camera = t_c_w.transform_point(point_w);
    if !(camera[2] > 0.0) {
        return None;
    }
    let xn = camera[0] / camera[2];
    let yn = camera[1] / camera[2];
    let r2 = xn * xn + yn * yn;
    let r4 = r2 * r2;
    let r6 = r4 * r2;
    let radial = 1.0 + calibration.k1() * r2 + calibration.k2() * r4 + calibration.k3() * r6;
    let u = calibration.fx()
        * (xn * radial
            + 2.0 * calibration.p1() * xn * yn
            + calibration.p2() * (r2 + 2.0 * xn * xn))
        + calibration.cx();
    let v = calibration.fy()
        * (yn * radial
            + calibration.p1() * (r2 + 2.0 * yn * yn)
            + 2.0 * calibration.p2() * xn * yn)
        + calibration.cy();
    Some((u, v))
}
