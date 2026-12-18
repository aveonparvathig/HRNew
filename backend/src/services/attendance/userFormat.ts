// What eSSL / ZKTeco readers say about their users, and what we tell them.
// Pure, no DB.
//
// A reader uploads user records as lines of tab-separated name=value pairs:
//   USER PIN=7\tName=Asha\tPri=0\tPasswd=\tCard=\tGrp=1
// We answer its poll with numbered commands, one a line:
//   C:12:DATA UPDATE USERINFO PIN=7\tName=Asha\tPri=0
// and it reports each back as ID=12&Return=0&CMD=DATA.

export interface RawUser { pin: string; name: string; privilege: number; card: string; hasPassword: boolean }

const USER_KINDS = new Set(['USER', 'USERINFO']);
const PIN = /^[A-Za-z0-9_.-]{1,32}$/;

function fieldsOf(rest: string): Map<string, string> {
  const out = new Map<string, string>();
  // Tabs separate fields; a few firmwares use spaces, where a name may hold some.
  for (const part of rest.includes('\t') ? rest.split('\t') : rest.split(/\s+(?=[A-Za-z]+=)/)) {
    const at = part.indexOf('=');
    if (at > 0) out.set(part.slice(0, at).trim().toLowerCase(), part.slice(at + 1).trim());
  }
  return out;
}

// A card number of zeros, bare or as [0000000000], means no card.
const cardOf = (v: string) => (/^\[?0*\]?$/.test(v) ? '' : v.slice(0, 32));

// The user records in an upload. Fingerprints, faces, photos and the reader's
// own log lines are passed over.
export function parseUsers(body: string): { users: RawUser[]; otherLines: number } {
  const byPin = new Map<string, RawUser>();
  let otherLines = 0;
  for (const line of body.split(/\r\n|\r|\n/)) {
    if (!line.trim()) continue;
    const m = /^\s*([A-Za-z]+)[ \t]+(.*)$/.exec(line);
    if (!m || !USER_KINDS.has(m[1].toUpperCase())) { otherLines++; continue; }
    const f = fieldsOf(m[2]);
    const pin = f.get('pin') ?? '';
    if (!PIN.test(pin) || Number(pin) === 0) { otherLines++; continue; }
    const pri = f.get('pri') ?? f.get('privilege') ?? '0';
    byPin.set(pin, {
      pin,
      name: cleanName(f.get('name') ?? '', 64),
      // One we can't read is treated as an administrator, so it is left alone.
      privilege: /^\d{1,3}$/.test(pri) ? Number(pri) : 14,
      card: cardOf(f.get('card') ?? f.get('cardno') ?? ''),
      hasPassword: (f.get('passwd') ?? f.get('password') ?? '') !== '',
    });
  }
  return { users: [...byPin.values()], otherLines };
}

// A reader shows 24 characters of a name.
export const NAME_LENGTH = 24;
export const cleanName = (name: string, length = NAME_LENGTH) =>
  // eslint-disable-next-line no-control-regex
  name.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, length).trim();
export const sameName = (a: string, b: string) => cleanName(a).toLowerCase() === cleanName(b).toLowerCase();

// Most readers take digits only, nine at most.
export const pinFitsReader = (pin: string) => /^\d{1,9}$/.test(pin) && Number(pin) > 0;

// Only the fields named are sent; an ordinary user's level is all we ever set.
export const userLine = (u: { pin: string; name: string; card?: string }) =>
  `DATA UPDATE USERINFO PIN=${u.pin}\tName=${cleanName(u.name)}\tPri=0${u.card ? `\tCard=${u.card}` : ''}`;
export const deleteLine = (pin: string) => `DATA DELETE USERINFO PIN=${pin}`;
export const QUERY_USERS = 'DATA QUERY USERINFO';

export const commandReply = (commands: { seq: number; line: string }[]) =>
  commands.map(c => `C:${c.seq}:${c.line}`).join('\n') + '\n';

// What a reader says of the commands it ran: below zero is a failure.
export function parseResults(body: string): { seq: number; code: number }[] {
  const out: { seq: number; code: number }[] = [];
  for (const line of body.split(/\r\n|\r|\n/)) {
    const q = new URLSearchParams(line.trim());
    const id = q.get('ID') ?? '', code = q.get('Return') ?? '';
    if (/^\d{1,9}$/.test(id) && /^-?\d{1,9}$/.test(code)) out.push({ seq: Number(id), code: Number(code) });
  }
  return out;
}

// --- Recording what a reader says -----------------------------------------

const TRACE_LINES = 40, TRACE_WIDTH = 300;

// Lines fit to keep: passwords are starred and anything long enough to be a
// fingerprint, face or photo is cut to a few characters.
export function traceLines(text: string): string[] {
  const lines = text.split(/\r\n|\r|\n/).filter(l => l.trim());
  const out = lines.slice(0, TRACE_LINES).map(l => l
    .replace(/\b(passwd|password)=([^\t&\s]+)/gi, '$1=***')
    .replace(/[^\s=&]{48,}/g, long => `${long.slice(0, 12)}...(${long.length} characters)`)
    .slice(0, TRACE_WIDTH));
  if (lines.length > TRACE_LINES) out.push(`(${lines.length - TRACE_LINES} more lines)`);
  return out;
}
