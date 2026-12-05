export type CaptureCommand = "photo" | "record";

export type CaptureNote = {
  status?: string;
  recording?: boolean;
  date?: number;
  takeId?: string;
};

export type TextRoute =
  | { kind: "join"; role: "phone" | "desktop" }
  | { kind: "command"; command: CaptureCommand }
  | { kind: "note"; note: CaptureNote }
  | { kind: "drop" };

export function textRoute(role: "phone" | "desktop" | null, text: string): TextRoute {
  const joined = parseRole(text);
  if (joined) return { kind: "join", role: joined };
  if (role === "desktop") {
    const command = parseCommand(text);
    if (command) return { kind: "command", command };
  }
  if (role === "phone") {
    const note = parseNote(text);
    if (note) return { kind: "note", note };
  }
  return { kind: "drop" };
}

export function parseCommand(text: string): CaptureCommand | null {
  const value = readObject(text);
  if (!value) return null;
  if (value.command === "photo" || value.command === "record") return value.command;
  return null;
}

export function parseNote(text: string): CaptureNote | null {
  const value = readObject(text);
  if (!value) return null;
  const note: CaptureNote = {};
  if (typeof value.status === "string") note.status = value.status;
  if (typeof value.recording === "boolean") note.recording = value.recording;
  if (typeof value.date === "number" && Number.isFinite(value.date)) note.date = value.date;
  if (typeof value.takeId === "string" && value.takeId.length > 0 && value.takeId.length < 80) note.takeId = value.takeId;
  if (note.status === undefined && note.recording === undefined) return null;
  return note;
}

function parseRole(text: string): "phone" | "desktop" | null {
  const value = readObject(text);
  if (!value) return null;
  if (value.role === "phone" || value.role === "desktop") return value.role;
  return null;
}

function readObject(text: string): Record<string, unknown> | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}
