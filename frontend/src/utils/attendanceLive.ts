// Words and tones for the live attendance board (GET /attendance/today).

export interface LiveRow {
  personId: string; name: string; employeeNo: string; department: string; workLocation: string;
  date: string; shiftCode: string; deviceName: string;
  status: string; late: boolean; lateByMinutes: number; firstIn: string | null; lastOut: string | null; source: string;
  proofOf: string; // the first punch's id, when it came from a phone with a position and photo
}

export const LIVE_STATUS: Record<string, { label: string; tone: string }> = {
  IN: { label: 'In', tone: 'success' },
  OUT: { label: 'Out', tone: 'info' },
  NOT_IN: { label: 'Not yet in', tone: 'warning' },
  ABSENT: { label: 'Absent', tone: 'danger' },
  LEAVE: { label: 'On leave', tone: 'info' },
  LOP: { label: 'Unpaid leave', tone: 'info' },
  HOLIDAY: { label: 'Holiday', tone: 'neutral' },
  WEEKOFF: { label: 'Week off', tone: 'neutral' },
};

// Where a punch came from, in the words HR uses
export function sourceLabel(source: string, deviceName = ''): string {
  if (source === 'DEVICE') return deviceName ? `Biometric · ${deviceName}` : 'Biometric';
  if (source === 'MOBILE') return 'Mobile app';
  if (source === 'IMPORT') return 'Imported file';
  if (source === 'MANUAL') return 'Entered by HR';
  return source || '';
}

export const SOURCE_SHORT: Record<string, string> = { DEVICE: 'Bio', MOBILE: 'App', IMPORT: 'File', MANUAL: 'HR' };

export function lateText(minutes: number): string {
  if (minutes < 60) return `${minutes} min late`;
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m late`;
}

export type LiveFilter = 'ALL' | 'PRESENT' | 'LATE' | 'ABSENT' | 'NOT_IN' | 'LEAVE' | 'OFF';

const isPresent = (r: { status: string }) => r.status === 'IN' || r.status === 'OUT';

export function matchesFilter(r: { status: string; late: boolean }, f: LiveFilter): boolean {
  switch (f) {
    case 'PRESENT': return isPresent(r);
    case 'LATE': return r.late;
    case 'ABSENT': return r.status === 'ABSENT';
    case 'NOT_IN': return r.status === 'NOT_IN';
    case 'LEAVE': return r.status === 'LEAVE' || r.status === 'LOP';
    case 'OFF': return r.status === 'HOLIDAY' || r.status === 'WEEKOFF';
    default: return true;
  }
}

// The same counts the API gives, for a list filtered in the browser
export function liveCounts(rows: { status: string; late: boolean; source: string }[]) {
  const n = (f: LiveFilter) => rows.filter(r => matchesFilter(r, f)).length;
  const present = rows.filter(isPresent);
  const device = present.filter(r => r.source === 'DEVICE').length;
  const mobile = present.filter(r => r.source === 'MOBILE').length;
  return {
    total: rows.length, present: present.length, late: n('LATE'), absent: n('ABSENT'), notIn: n('NOT_IN'),
    onLeave: n('LEAVE'), off: n('OFF'),
    bySource: { DEVICE: device, MOBILE: mobile, OTHER: present.length - device - mobile },
  };
}

// "12 biometric · 3 mobile app · 1 other", leaving out what is zero
export function sourceSplit(by: { DEVICE: number; MOBILE: number; OTHER: number }): string {
  return [
    by.DEVICE && `${by.DEVICE} biometric`,
    by.MOBILE && `${by.MOBILE} mobile app`,
    by.OTHER && `${by.OTHER} other`,
  ].filter(Boolean).join(' · ');
}
