// Small INI reader for repo-root config.ini. # and ; start comments. No interpolation.

export type IniSections = Record<string, Record<string, string>>;

export function parseIni(text: string): IniSections {
  const sections: IniSections = {};
  let current: Record<string, string> | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/[#;].*$/, "").trim();
    if (!line) continue;
    const section = line.match(/^\[([^\]]+)\]$/);
    if (section) {
      const name = section[1].trim();
      current = sections[name] ?? {};
      sections[name] = current;
      continue;
    }
    if (!current) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (key) current[key] = value;
  }
  return sections;
}

export function iniValue(sections: IniSections, section: string, key: string): string | undefined {
  const value = sections[section]?.[key];
  return value === undefined ? undefined : value;
}
