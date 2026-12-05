use xrkinescope_core::{project, CalibrationProfile, Error, Quaternion, Se3};

fn near(actual: f64, expected: f64) {
    assert!((actual - expected).abs() < 1e-9, "{actual} vs {expected}");
}

#[test]
fn a_saved_pose_moves_the_pixel() {
    let still = CalibrationProfile::from_json(r#"{"fx":640,"width":640,"height":480}"#).unwrap();
    let shifted = CalibrationProfile::from_json(
        r#"{"fx":640,"width":640,"height":480,"pose":[1,0,0,0,0,1,0,0,0,0,1,0.5,0,0,0,1]}"#,
    )
    .unwrap();
    let point = [0.1, 0.0, 1.0];
    let (u, v) = project(&still.calibration(), &still.pose(), point).unwrap();
    near(u, 384.0);
    near(v, 240.0);
    let (u, v) = project(&shifted.calibration(), &shifted.pose(), point).unwrap();
    near(u, 320.0 + 128.0 / 3.0);
    near(v, 240.0);
}

#[test]
fn a_sign_flipped_quaternion_takes_the_short_rotation() {
    let long_way = Quaternion::from_axis_angle(
        [0.0, 0.0, 1.0],
        std::f64::consts::FRAC_PI_2 - std::f64::consts::TAU,
    )
    .unwrap();
    let end = Se3::new(long_way, [0.0, 0.0, 0.0]).unwrap();
    near3(end.transform_point([1.0, 0.0, 0.0]), [0.0, 1.0, 0.0]);
    let mid = Se3::identity().interpolate(end, 0.5);
    let root2_over_2 = std::f64::consts::FRAC_1_SQRT_2;
    near3(
        mid.transform_point([1.0, 0.0, 0.0]),
        [root2_over_2, root2_over_2, 0.0],
    );
}

#[test]
fn callers_branch_on_the_profile_error() {
    assert_eq!(
        CalibrationProfile::from_json("{").unwrap_err(),
        Error::BadJson
    );
    assert_eq!(
        CalibrationProfile::from_json(r#"{"fx":640}"#).unwrap_err(),
        Error::MissingSize
    );
    assert_eq!(
        CalibrationProfile::from_json(r#"{"fx":640,"width":640,"height":480,"pose":[1]}"#)
            .unwrap_err(),
        Error::PoseLength
    );
    let skewed = [
        2.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0,
    ];
    assert_eq!(
        Se3::from_row_major(skewed).unwrap_err(),
        Error::NotARotation
    );
    assert_eq!(
        Quaternion::new(0.0, 0.0, 0.0, 0.0).unwrap_err(),
        Error::ZeroQuaternion
    );
    assert_eq!(
        Quaternion::new(f64::INFINITY, 0.0, 0.0, 1.0).unwrap_err(),
        Error::NotFinite
    );

    let ok = CalibrationProfile::from_json(r#"{"fx":640,"width":640,"height":480}"#).unwrap();
    assert!(project(&ok.calibration(), &ok.pose(), [0.0, 0.0, 1.0]).is_some());
}

fn near3(actual: [f64; 3], expected: [f64; 3]) {
    for (got, want) in actual.into_iter().zip(expected) {
        near(got, want);
    }
}
