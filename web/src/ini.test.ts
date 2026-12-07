import { describe, expect, it } from "vitest";
import { iniValue, parseIni } from "./ini";

describe("parseIni", () => {
  it("reads sections, keys, and comments", () => {
    const sections = parseIni(`
# top
[natnet]
group = 239.255.42.99 ; Motive default
port = 1511
[vrpn]
host =
port = 3883
`);
    expect(iniValue(sections, "natnet", "group")).toBe("239.255.42.99");
    expect(iniValue(sections, "natnet", "port")).toBe("1511");
    expect(iniValue(sections, "vrpn", "host")).toBe("");
    expect(iniValue(sections, "vrpn", "port")).toBe("3883");
  });

  it("ignores keys before a section", () => {
    expect(parseIni("orphan = 1\n[ok]\na = 2")).toEqual({ ok: { a: "2" } });
  });
});
