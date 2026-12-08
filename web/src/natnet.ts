export type CloudPoint = { readonly id: string; readonly position_m: readonly [number, number, number] };

export type NatNetBody = {
  readonly id: number;
  readonly position_m: readonly [number, number, number];
  readonly rotation: readonly [number, number, number, number];
};

export type NatNetFrame = {
  readonly points: readonly CloudPoint[];
  readonly sets: readonly string[];
  readonly bodies: readonly NatNetBody[];
};

// Motive's "all" set repeats the other sets.
const DUPLICATE_SET = "all";
// NatNet 4.1 body: ID, position, quaternion, mean marker error, tracking flags.
const BODY_BYTES = 38;

export function markersFromNatNet(packet: Uint8Array): readonly CloudPoint[] | null {
  return natNetFrame(packet)?.points ?? null;
}

export function natNetFrame(packet: Uint8Array): NatNetFrame | null {
  if (packet.byteLength < 16) return null;
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength);
  if (view.getUint16(0, true) !== 7) return null;
  let offset = 4;
  if (readI32(view, offset) === null) return null;
  offset += 4;
  const setCount = readI32(view, offset);
  if (setCount === null || setCount < 0 || setCount > 200) return null;
  offset += 4;
  const section = readI32(view, offset);
  if (section === null || section < 0 || offset + 4 + section > view.byteLength) return null;
  offset += 4;
  const points: CloudPoint[] = [];
  const sets: string[] = [];
  const setStart = offset;
  for (let index = 0; index < setCount; index += 1) {
    const name = readName(packet, offset);
    if (!name) return null;
    offset = name.next;
    const count = readI32(view, offset);
    if (count === null || count < 0 || count > 20000) return null;
    offset += 4;
    if (offset + count * 12 > view.byteLength) return null;
    if (name.text !== DUPLICATE_SET) sets.push(name.text);
    for (let marker = 0; marker < count; marker += 1) {
      const position = readVec3(view, offset);
      if (!position) return null;
      offset += 12;
      if (name.text !== DUPLICATE_SET) points.push({ id: `${name.text}:${marker}`, position_m: position });
    }
  }
  if (offset - setStart !== section) return null;
  const unlabeled = readI32(view, offset);
  if (unlabeled === null || unlabeled < 0 || unlabeled > 20000) return null;
  offset += 4;
  const unlabeledBytes = readI32(view, offset);
  if (unlabeledBytes === null || unlabeledBytes !== unlabeled * 12) return null;
  offset += 4;
  if (offset + unlabeledBytes > view.byteLength) return null;
  for (let marker = 0; marker < unlabeled; marker += 1) {
    const position = readVec3(view, offset);
    if (!position) return null;
    offset += 12;
    // shortcut: unlabeled ids follow this frame's order, use Motive point-cloud ids if a row must stay put across frames before Space sync.
    points.push({ id: `unlabeled:${marker}`, position_m: position });
  }
  return { points, sets, bodies: readBodies(view, offset) };
}

function readBodies(view: DataView, offset: number): NatNetBody[] {
  if (offset === view.byteLength) return [];
  const count = readI32(view, offset);
  if (count === null || count < 0 || count > 200) return [];
  const size = readI32(view, offset + 4);
  offset += 8;
  if (size !== count * BODY_BYTES || offset + size > view.byteLength) return [];
  const bodies: NatNetBody[] = [];
  for (let index = 0; index < count; index++, offset += BODY_BYTES) {
    if (!(view.getUint16(offset + 36, true) & 1)) continue;
    const id = view.getInt32(offset, true);
    const position = readVec3(view, offset + 4);
    const rotation = readQuat(view, offset + 16);
    if (position && rotation) bodies.push({ id, position_m: position, rotation });
  }
  return bodies;
}

function readI32(view: DataView, offset: number): number | null {
  if (offset + 4 > view.byteLength) return null;
  return view.getInt32(offset, true);
}

function readVec3(view: DataView, offset: number): [number, number, number] | null {
  if (offset + 12 > view.byteLength) return null;
  const x = view.getFloat32(offset, true);
  const y = view.getFloat32(offset + 4, true);
  const z = view.getFloat32(offset + 8, true);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return null;
  return [x, y, z];
}

function readQuat(view: DataView, offset: number): [number, number, number, number] | null {
  if (offset + 16 > view.byteLength) return null;
  const x = view.getFloat32(offset, true);
  const y = view.getFloat32(offset + 4, true);
  const z = view.getFloat32(offset + 8, true);
  const w = view.getFloat32(offset + 12, true);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z) || !Number.isFinite(w)) return null;
  const norm = Math.hypot(x, y, z, w);
  if (!(norm > 1e-8)) return null;
  return [x / norm, y / norm, z / norm, w / norm];
}

function readName(packet: Uint8Array, offset: number): { text: string; next: number } | null {
  const end = packet.indexOf(0, offset);
  if (end < 0 || end - offset > 128) return null;
  return { text: new TextDecoder().decode(packet.subarray(offset, end)), next: end + 1 };
}
