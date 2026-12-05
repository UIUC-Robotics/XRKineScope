use xrkinescope_core::{
    project, CalibrationProfile, PoseBuffer, PoseSample, Quaternion, Se3, TimestampNs,
};

fn near(actual: f64, expected: f64) {
    assert!((actual - expected).abs() < 1e-9, "{actual} vs {expected}");
}

fn frame_pixel(
    profile: &CalibrationProfile,
    buffer: &PoseBuffer,
    time: TimestampNs,
    point: [f64; 3],
) -> Option<(f64, f64)> {
    let pose = buffer.query(time)?;
    project(&profile.calibration(), &pose, point)
}

#[test]
fn one_frame_projects_a_world_point_through_the_pose_at_that_time() {
    let profile = CalibrationProfile::from_json(r#"{"fx":640,"width":640,"height":480}"#).unwrap();
    let moved = Se3::new(Quaternion::identity(), [0.0, 0.0, 0.5]).unwrap();
    let buffer = PoseBuffer::new(vec![
        PoseSample {
            time: TimestampNs::new(0),
            pose: Se3::identity(),
        },
        PoseSample {
            time: TimestampNs::new(1_000_000_000),
            pose: moved,
        },
    ])
    .unwrap();
    let point = [0.1, 0.0, 1.0];

    let (u, v) = frame_pixel(&profile, &buffer, TimestampNs::new(0), point).unwrap();
    near(u, 384.0);
    near(v, 240.0);

    let (u, v) = frame_pixel(&profile, &buffer, TimestampNs::new(500_000_000), point).unwrap();
    near(u, 371.2);
    near(v, 240.0);

    let (u, v) = frame_pixel(&profile, &buffer, TimestampNs::new(1_000_000_000), point).unwrap();
    near(u, 320.0 + 128.0 / 3.0);
    near(v, 240.0);

    assert!(frame_pixel(
        &profile,
        &buffer,
        TimestampNs::new(500_000_000),
        [0.0, 0.0, -1.0]
    )
    .is_none());
    assert!(frame_pixel(&profile, &buffer, TimestampNs::new(-1), point).is_none());
}
