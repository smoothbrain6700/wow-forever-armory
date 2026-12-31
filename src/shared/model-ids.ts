export interface ArmoryIdentity {
  race: string;
  raceId: number | null;
  gender: string;
  genderId: number | null;
}

function namedId(value: unknown): { name: string; id: number | null } {
  if (!value || typeof value !== "object") return { name: "", id: null };
  const record = value as { name?: unknown; id?: unknown };
  const id = typeof record.id === "number" && Number.isInteger(record.id) ? record.id : null;
  return { name: typeof record.name === "string" ? record.name : "", id };
}

export function extractArmoryIdentity(character: unknown): ArmoryIdentity {
  const record = character && typeof character === "object" ? character as { race?: unknown; gender?: unknown } : {};
  const race = namedId(record.race);
  const gender = namedId(record.gender);
  return { race: race.name, raceId: race.id, gender: gender.name, genderId: gender.id };
}

export function parseItemDisplayId(xml: string): number | null {
  const jsonId = xml.match(/"displayid"\s*:\s*(\d+)/i);
  if (jsonId) {
    const value = Number(jsonId[1]);
    return value > 0 ? value : null;
  }
  const iconId = xml.match(/<icon\s+displayId="(\d+)"/i);
  if (!iconId) return null;
  const value = Number(iconId[1]);
  return value > 0 ? value : null;
}

export function zamGender(genderId: number | null, genderName: string): 0 | 1 | null {
  if (genderId === 1 || /^female$/i.test(genderName)) return 0;
  if (genderId === 0 || genderId === 2 || /^male$/i.test(genderName)) return 1;
  return null;
}
