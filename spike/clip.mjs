export function cameraSettings(trackSettings, videoWidth, videoHeight) {
  const track = trackSettings ?? {};
  return {
    width: track.width == null ? videoWidth : track.width,
    height: track.height == null ? videoHeight : track.height,
    frameRate: track.frameRate == null ? null : track.frameRate,
  };
}

export function settingsHeld(start, end) {
  if (start.width !== end.width || start.height !== end.height) return false;
  if (start.frameRate == null && end.frameRate == null) return true;
  if (start.frameRate == null || end.frameRate == null) return false;
  return Math.abs(start.frameRate - end.frameRate) <= 0.01;
}

export function beginClip(settings, nowMs) {
  return {
    phase: "recording",
    startedAtMs: nowMs,
    settingsAtStart: cameraSettings(settings, settings.width, settings.height),
    frames: [],
    motion: [],
  };
}

export function noteFrame(clip, frame) {
  if (clip.phase !== "recording") return clip;
  return { ...clip, frames: [...clip.frames, frame] };
}

export function noteMotion(clip, sample, nowMs) {
  if (clip.phase !== "recording") return clip;
  return { ...clip, motion: [...clip.motion, { ...sample, performanceMs: nowMs }] };
}

export function withoutFrameTimes(clip) {
  if (clip.phase !== "recording" || clip.timestampsAbsent) return clip;
  return { ...clip, timestampsAbsent: true };
}

export function finishClip(clip, settings, nowMs, mimeType, bytes) {
  const settingsAtEnd = cameraSettings(settings, settings.width, settings.height);
  return {
    phase: "ready",
    startedAtMs: clip.startedAtMs,
    stoppedAtMs: nowMs,
    settingsAtStart: clip.settingsAtStart,
    settingsAtEnd,
    settingsHeld: settingsHeld(clip.settingsAtStart, settingsAtEnd),
    mimeType,
    bytes,
    frames: clip.frames,
    motion: clip.motion,
    timestampsAbsent: clip.timestampsAbsent === true,
  };
}

export function failClip(message) {
  return { phase: "failed", message };
}

function frameRateText(frameRate) {
  return frameRate == null ? "absent" : String(frameRate);
}

export function formatClip(clip) {
  if (clip.phase === "failed") return `phase failed\n${clip.message}`;
  if (clip.phase !== "recording" && clip.phase !== "ready") return "phase idle";
  const settings = clip.phase === "ready" ? clip.settingsAtEnd : clip.settingsAtStart;
  const lines = [`phase ${clip.phase}`];
  if (clip.phase === "ready") lines.push(`bytes ${clip.bytes}`);
  lines.push(`${settings.width}x${settings.height}`);
  lines.push(`frame rate ${frameRateText(settings.frameRate)}`);
  if (clip.phase === "ready") lines.push(`settings held ${clip.settingsHeld ? "yes" : "no"}`);
  lines.push(`frames ${clip.frames.length}`);
  lines.push(`motion ${clip.motion.length}`);
  if (clip.timestampsAbsent) lines.push("timestamps are absent");
  return lines.join("\n");
}
