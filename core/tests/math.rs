use xrkinescope_core::{
    project, Calibration, CalibrationProfile, Error, PoseBuffer, PoseSample, Quaternion, Se3,
    TimestampNs,
};

fn near(actual: f64, expected: f64, tol: f64) {
    assert!((actual - expected).abs() < tol, "{actual} vs {expected}");
}

fn near3(actual: [f64; 3], expected: [f64; 3], tol: f64) {
    for (got, want) in actual.into_iter().zip(expected) {
        near(got, want, tol);
    }
}

fn cam(fx: f64, fy: f64, cx: f64, cy: f64, k1: f64) -> Calibration {
    Calibration::new(fx, fy, cx, cy, k1, 0.0, 0.0, 0.0, 0.0, 0, 0).unwrap()
}

#[test]
fn optical_axis_lands_on_the_principal_point() {
    let hit = project(
        &cam(500.0, 400.0, 320.0, 240.0, 0.0),
        &Se3::identity(),
        [0.0, 0.0, 2.0],
    );
    let (u, v) = hit.unwrap();
    near(u, 320.0, 1e-9);
    near(v, 240.0, 1e-9);
}

#[test]
fn distortion_matches_the_camera_check() {
    let hit = project(
        &cam(1000.0, 1000.0, 640.0, 360.0, 0.2),
        &Se3::identity(),
        [0.1, -0.05, 1.0],
    );
    let (u, v) = hit.unwrap();
    near(u, 740.25, 1e-9);
    near(v, 309.875, 1e-9);
}

#[test]
fn a_point_behind_the_camera_is_absent() {
    assert!(project(
        &cam(640.0, 640.0, 320.0, 240.0, 0.0),
        &Se3::identity(),
        [0.0, 0.0, -1.0]
    )
    .is_none());
}

#[test]
fn a_tenth_of_a_meter_to_the_right_is_64_pixels() {
    let hit = project(
        &cam(640.0, 640.0, 320.0, 240.0, 0.0),
        &Se3::identity(),
        [0.1, 0.0, 1.0],
    );
    let (u, v) = hit.unwrap();
    near(u, 384.0, 1e-9);
    near(v, 240.0, 1e-9);
}

#[test]
fn z_rotation_maps_x_onto_y() {
    let turn = Quaternion::from_axis_angle([0.0, 0.0, 1.0], std::f64::consts::FRAC_PI_2).unwrap();
    let pose = Se3::new(turn, [0.0, 0.0, 0.0]).unwrap();
    near3(
        pose.transform_point([1.0, 0.0, 0.0]),
        [0.0, 1.0, 0.0],
        1e-12,
    );
}

#[test]
fn compose_then_inverse_puts_the_point_back() {
    let turn = Quaternion::from_axis_angle([0.0, 0.0, 1.0], std::f64::consts::FRAC_PI_2).unwrap();
    let left = Se3::new(turn, [0.0, 0.0, 0.0]).unwrap();
    let right = Se3::new(Quaternion::identity(), [1.0, 0.0, 0.0]).unwrap();
    let composed = left.compose(right);
    near3(composed.translation(), [0.0, 1.0, 0.0], 1e-12);
    let round = composed.compose(composed.inverse());
    near3(
        round.transform_point([0.4, -0.2, 1.5]),
        [0.4, -0.2, 1.5],
        1e-12,
    );
}

#[test]
fn row_major_pose_rotates_like_the_quaternion() {
    let matrix = [
        0.0, -1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0,
    ];
    let pose = Se3::from_row_major(matrix).unwrap();
    near3(
        pose.transform_point([1.0, 0.0, 0.0]),
        [0.0, 1.0, 0.0],
        1e-12,
    );
}

#[test]
fn halfway_between_two_poses_is_the_midpoint() {
    let turn = Quaternion::from_axis_angle([0.0, 0.0, 1.0], std::f64::consts::FRAC_PI_2).unwrap();
    let buffer = PoseBuffer::new(vec![
        PoseSample {
            time: TimestampNs::new(0),
            pose: Se3::identity(),
        },
        PoseSample {
            time: TimestampNs::new(1_000_000_000),
            pose: Se3::new(turn, [0.0, 2.0, 0.0]).unwrap(),
        },
    ])
    .unwrap();
    let mid = buffer.query(TimestampNs::new(500_000_000)).unwrap();
    near3(mid.translation(), [0.0, 1.0, 0.0], 1e-12);
    let root2_over_2 = std::f64::consts::FRAC_1_SQRT_2;
    near3(
        mid.transform_point([1.0, 0.0, 0.0]),
        [root2_over_2, 1.0 + root2_over_2, 0.0],
        1e-9,
    );
    assert!(buffer.query(TimestampNs::new(-1)).is_none());
    assert!(buffer.query(TimestampNs::new(1_000_000_001)).is_none());
}

#[test]
fn samples_out_of_order_are_rejected() {
    let buffer = PoseBuffer::new(vec![
        PoseSample {
            time: TimestampNs::new(10),
            pose: Se3::identity(),
        },
        PoseSample {
            time: TimestampNs::new(0),
            pose: Se3::identity(),
        },
    ]);
    assert_eq!(buffer.unwrap_err(), Error::UnorderedSamples);
}

#[test]
fn json_defaults_fy_and_the_principal_point() {
    let profile = CalibrationProfile::from_json(r#"{"fx":800,"width":640,"height":480}"#).unwrap();
    assert_eq!(profile.calibration().fx(), 800.0);
    assert_eq!(profile.calibration().fy(), 800.0);
    assert_eq!(profile.calibration().cx(), 320.0);
    assert_eq!(profile.calibration().cy(), 240.0);
    assert_eq!(profile.calibration().width(), 640);
    assert_eq!(profile.calibration().height(), 480);
    near3(
        profile.pose().transform_point([1.0, 2.0, 3.0]),
        [1.0, 2.0, 3.0],
        1e-12,
    );
}

#[test]
fn json_without_fx_is_rejected() {
    let error = CalibrationProfile::from_json(r#"{"width":640,"height":480}"#).unwrap_err();
    assert_eq!(error, Error::MissingFx);
}
