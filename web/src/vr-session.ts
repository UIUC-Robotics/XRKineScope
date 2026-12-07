import { applyPose, stageFromWorld, type ArenaSegment, type XrPose } from "./arena";

declare global {
  interface WebGLContextAttributes {
    xrCompatible?: boolean;
  }

  interface WebGL2RenderingContext {
    makeXRCompatible(): Promise<void>;
  }

  interface Navigator {
    readonly xr?: XRSystem;
  }

  interface XRSystem {
    isSessionSupported(mode: "immersive-vr"): Promise<boolean>;
    requestSession(mode: "immersive-vr", options?: { optionalFeatures?: readonly string[] }): Promise<XRSession>;
  }

  interface XRSession extends EventTarget {
    readonly renderState: { readonly baseLayer: XRWebGLLayer | null };
    updateRenderState(state: { baseLayer: XRWebGLLayer }): void;
    requestReferenceSpace(type: "local-floor" | "local"): Promise<XRReferenceSpace>;
    requestAnimationFrame(callback: (time: number, frame: XRFrame) => void): number;
    end(): Promise<void>;
  }

  interface XRReferenceSpace {}

  interface XRFrame {
    getViewerPose(space: XRReferenceSpace): XRViewerPose | null;
  }

  interface XRViewerPose {
    readonly transform: XRRigidTransform;
    readonly views: readonly XRView[];
  }

  interface XRView {
    readonly projectionMatrix: Float32Array;
    readonly transform: XRRigidTransform;
  }

  interface XRRigidTransform {
    readonly position: DOMPointReadOnly;
    readonly orientation: DOMPointReadOnly;
    readonly inverse: XRRigidTransform;
    readonly matrix: Float32Array;
  }

  interface XRWebGLLayer {
    readonly framebuffer: WebGLFramebuffer | null;
    getViewport(view: XRView): XRViewport | null;
  }

  interface XRViewport {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  }

  var XRWebGLLayer: {
    new (session: XRSession, context: WebGL2RenderingContext): XRWebGLLayer;
  };
}

const VERT = `#version 300 es
in vec3 position;
uniform mat4 projection;
uniform mat4 view;
uniform float pointSize;
void main() {
  gl_Position = projection * view * vec4(position, 1.0);
  gl_PointSize = pointSize;
}
`;

const FRAG = `#version 300 es
precision mediump float;
uniform vec4 color;
out vec4 outColor;
void main() {
  outColor = color;
}
`;

type Program = {
  readonly program: WebGLProgram;
  readonly projection: WebGLUniformLocation;
  readonly view: WebGLUniformLocation;
  readonly color: WebGLUniformLocation;
  readonly pointSize: WebGLUniformLocation;
};

export function startArenaSession(
  session: XRSession,
  canvas: HTMLCanvasElement,
  segments: () => readonly ArenaSegment[],
  body: () => XrPose | null,
  onFail: () => void,
  pointSize: () => number,
): void {
  let ended = false;
  session.addEventListener("end", () => {
    ended = true;
  });
  void boot(session, canvas, segments, body, pointSize, () => ended, () => {
    if (ended) return;
    onFail();
    void session.end();
  });
}

async function boot(
  session: XRSession,
  canvas: HTMLCanvasElement,
  segments: () => readonly ArenaSegment[],
  body: () => XrPose | null,
  pointSize: () => number,
  ended: () => boolean,
  fail: () => void,
): Promise<void> {
  const gl = canvas.getContext("webgl2", { xrCompatible: true, antialias: false });
  if (!gl || ended()) {
    if (!ended()) fail();
    return;
  }
  try {
    await gl.makeXRCompatible();
  } catch {
    if (!ended()) fail();
    return;
  }
  if (ended()) return;
  const layer = new XRWebGLLayer(session, gl);
  session.updateRenderState({ baseLayer: layer });
  const space = await referenceSpace(session);
  const program = linkProgram(gl);
  const buffer = gl.createBuffer();
  if (!space || !program || !buffer) {
    if (!ended()) fail();
    return;
  }
  const onFrame = (_time: number, frame: XRFrame) => {
    if (ended()) return;
    session.requestAnimationFrame(onFrame);
    paint(gl, session, frame, space, program, buffer, segments(), body(), pointSize());
  };
  session.requestAnimationFrame(onFrame);
}

async function referenceSpace(session: XRSession): Promise<XRReferenceSpace | null> {
  try {
    return await session.requestReferenceSpace("local-floor");
  } catch {
    try {
      return await session.requestReferenceSpace("local");
    } catch {
      return null;
    }
  }
}

function paint(
  gl: WebGL2RenderingContext,
  session: XRSession,
  frame: XRFrame,
  space: XRReferenceSpace,
  program: Program,
  buffer: WebGLBuffer,
  segments: readonly ArenaSegment[],
  body: XrPose | null,
  pointSize: number,
): void {
  const layer = session.renderState.baseLayer;
  if (!layer) return;
  const viewerPose = frame.getViewerPose(space);
  if (!viewerPose) return;
  gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
  gl.clearColor(0, 0, 0, 1);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.DEPTH_TEST);
  if (!body) return;
  const stage = stageFromWorld(readPose(viewerPose.transform), body);
  for (const view of viewerPose.views) {
    const viewport = layer.getViewport(view);
    if (!viewport) continue;
    gl.viewport(viewport.x, viewport.y, viewport.width, viewport.height);
    gl.useProgram(program.program);
    gl.uniform1f(program.pointSize, pointSize);
    gl.uniformMatrix4fv(program.projection, false, view.projectionMatrix);
    gl.uniformMatrix4fv(program.view, false, view.transform.inverse.matrix);
    for (const segment of segments) {
      const count = segment.positions.length / 3;
      if (count < (segment.kind === "lines" ? 2 : 1)) continue;
      const data = place(stage, segment.positions);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      gl.uniform4f(program.color, segment.color[0], segment.color[1], segment.color[2], segment.color[3]);
      gl.drawArrays(segment.kind === "points" ? gl.POINTS : gl.LINES, 0, count);
    }
  }
}

function readPose(transform: XRRigidTransform): XrPose {
  return {
    position: [transform.position.x, transform.position.y, transform.position.z],
    rotation: [transform.orientation.x, transform.orientation.y, transform.orientation.z, transform.orientation.w],
  };
}

function place(stage: XrPose, positions: readonly number[]): Float32Array {
  const data = new Float32Array(positions.length);
  for (let index = 0; index + 2 < positions.length; index += 3) {
    const point = applyPose(stage, [positions[index] ?? 0, positions[index + 1] ?? 0, positions[index + 2] ?? 0]);
    data[index] = point[0];
    data[index + 1] = point[1];
    data[index + 2] = point[2];
  }
  return data;
}

function linkProgram(gl: WebGL2RenderingContext): Program | null {
  const program = gl.createProgram();
  const vert = compile(gl, gl.VERTEX_SHADER, VERT);
  const frag = compile(gl, gl.FRAGMENT_SHADER, FRAG);
  if (!program || !vert || !frag) return null;
  gl.attachShader(program, vert);
  gl.attachShader(program, frag);
  gl.bindAttribLocation(program, 0, "position");
  gl.linkProgram(program);
  gl.deleteShader(vert);
  gl.deleteShader(frag);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }
  const projection = gl.getUniformLocation(program, "projection");
  const view = gl.getUniformLocation(program, "view");
  const color = gl.getUniformLocation(program, "color");
  const pointSize = gl.getUniformLocation(program, "pointSize");
  if (!projection || !view || !color || !pointSize) {
    gl.deleteProgram(program);
    return null;
  }
  return { program, projection, view, color, pointSize };
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}
