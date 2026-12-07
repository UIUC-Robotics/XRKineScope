const HEADER = 24;
const POS_QUAT = "vrpn_Tracker Pos_Quat";

export type VrpnPose = {
  readonly name: string;
  readonly position: readonly [number, number, number];
  readonly rotation: readonly [number, number, number, number];
};

// A repeated packet, including the same rotation with the quaternion sign flipped, is not a new pose.
export function poseMoved(previous: VrpnPose, next: VrpnPose): boolean {
  const from = previous.position;
  const to = next.position;
  if (from[0] !== to[0] || from[1] !== to[1] || from[2] !== to[2]) return true;
  const left = previous.rotation;
  const right = next.rotation;
  const same = left[0] === right[0] && left[1] === right[1] && left[2] === right[2] && left[3] === right[3];
  const flipped = left[0] === -right[0] && left[1] === -right[1] && left[2] === -right[2] && left[3] === -right[3];
  return !same && !flipped;
}

export class VrpnSession {
  private types = new Map<number, string>();
  private senders = new Map<number, string>();
  private posType: number | null = null;

  note(bytes: Uint8Array): VrpnPose | null {
    const message = readVrpnMessage(bytes);
    if (!message) return null;
    if (message.type === -2) {
      const name = cName(message.payload);
      if (!name) return null;
      this.types.set(message.sender, name);
      if (name === POS_QUAT) this.posType = message.sender;
      return null;
    }
    if (message.type === -1) {
      const name = cName(message.payload);
      if (name) this.senders.set(message.sender, name);
      return null;
    }
    if (this.posType === null || message.type !== this.posType) return null;
    const body = this.senders.get(message.sender);
    const decoded = pose(message.payload);
    if (!body || !decoded) return null;
    const name = decoded.sensor === 0 ? body : `${body}/${decoded.sensor}`;
    return { name, position: decoded.position, rotation: decoded.rotation };
  }
}

function readVrpnMessage(bytes: Uint8Array): { sender: number; type: number; payload: Uint8Array } | null {
  if (bytes.byteLength < HEADER) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const declared = view.getUint32(0, false);
  if (declared < HEADER || declared > bytes.byteLength) return null;
  return {
    sender: view.getInt32(12, false),
    type: view.getInt32(16, false),
    payload: bytes.subarray(HEADER, declared),
  };
}

function cName(payload: Uint8Array): string | null {
  if (payload.byteLength < 5) return null;
  const len = new DataView(payload.buffer, payload.byteOffset, payload.byteLength).getUint32(0, false);
  if (len < 2 || 4 + len > payload.byteLength) return null;
  const name = new TextDecoder().decode(payload.subarray(4, 4 + len - 1));
  if (name.length === 0 || name.includes("\0")) return null;
  return name;
}

function pose(payload: Uint8Array): { sensor: number; position: VrpnPose["position"]; rotation: VrpnPose["rotation"] } | null {
  // int32 sensor, int32 alignment scrap, then 3 position doubles and 4 quaternion doubles (x, y, z, w).
  if (payload.byteLength < 64) return null;
  const view = new DataView(payload.buffer, payload.byteOffset, payload.byteLength);
  const sensor = view.getInt32(0, false);
  const value: number[] = [];
  for (let index = 0; index < 7; index += 1) {
    const number = view.getFloat64(8 + index * 8, false);
    if (!Number.isFinite(number)) return null;
    value.push(number);
  }
  const qx = value[3] ?? 0;
  const qy = value[4] ?? 0;
  const qz = value[5] ?? 0;
  const qw = value[6] ?? 0;
  const norm = Math.hypot(qx, qy, qz, qw);
  if (!(norm > 1e-8)) return null;
  const x = value[0];
  const y = value[1];
  const z = value[2];
  if (x === undefined || y === undefined || z === undefined) return null;
  return {
    sensor,
    position: [x, y, z],
    rotation: [qx / norm, qy / norm, qz / norm, qw / norm],
  };
}
