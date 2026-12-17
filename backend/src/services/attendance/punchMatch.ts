// Whose punch is it? Pure, no DB.

export interface MatchPerson { id: string; biometricId: string; employeeNo: string; employmentStatus: string }
export type MatchResult = { personId: string } | { reason: 'UNKNOWN' | 'AMBIGUOUS' };

const exact = (s: string) => s.trim().toLowerCase();
// Readers and spreadsheets drop or add leading zeros: 7, 007 and 0007 are one ID.
export const looseId = (s: string) => {
  const id = exact(s);
  return /^\d+$/.test(id) ? id.replace(/^0+(?=\d)/, '') : id;
};
const hasLeft = (p: MatchPerson) => p.employmentStatus === 'RESIGNED' || p.employmentStatus === 'TERMINATED';

type Index = Map<string, MatchPerson[]>;
function indexBy(people: MatchPerson[], key: (p: MatchPerson) => string): Index {
  const out: Index = new Map();
  for (const p of people) {
    const k = key(p);
    if (k) out.set(k, [...(out.get(k) ?? []), p]);
  }
  return out;
}

// One person, or several with the same ID. IDs get reused, so someone still
// employed wins over those who left; otherwise it is never a guess.
function choose(found: MatchPerson[]): MatchResult {
  if (!found.length) return { reason: 'UNKNOWN' };
  const people = [...new Map(found.map(p => [p.id, p])).values()];
  if (people.length === 1) return { personId: people[0].id };
  const working = people.filter(p => !hasLeft(p));
  return working.length === 1 ? { personId: working[0].id } : { reason: 'AMBIGUOUS' };
}

export function buildMatcher(people: MatchPerson[]) {
  const bio = { exact: indexBy(people, p => exact(p.biometricId)), loose: indexBy(people, p => looseId(p.biometricId)) };
  const emp = { exact: indexBy(people, p => exact(p.employeeNo)), loose: indexBy(people, p => looseId(p.employeeNo)) };
  const find = (ix: typeof bio, id: string) => ix.exact.get(exact(id)) ?? ix.loose.get(looseId(id)) ?? [];

  return {
    // A user ID from a reader: the Biometric ID, else the employee code of
    // someone with no Biometric ID. (Someone with a different one is known to
    // the reader by that, so this ID belongs to another person.)
    forDevice(userId: string): MatchResult {
      const byBio = find(bio, userId);
      const byCode = find(emp, userId).filter(p => !exact(p.biometricId));
      if (byBio.length && byBio.every(hasLeft)) return choose([...byBio, ...byCode]);
      return choose(byBio.length ? byBio : byCode);
    },
    // A code in a CSV file may be either; if they point to different people it
    // is not a match.
    forImport(code: string): MatchResult {
      const same = [...(bio.exact.get(exact(code)) ?? []), ...(emp.exact.get(exact(code)) ?? [])];
      return choose(same.length ? same : [...(bio.loose.get(looseId(code)) ?? []), ...(emp.loose.get(looseId(code)) ?? [])]);
    },
  };
}
