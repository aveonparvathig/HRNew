// Attendance readers (Leave > Devices): the address typed into the device, and
// how a device is doing.

export interface Reader {
  id: string; name: string; serialNumber: string; active: boolean;
  directionMode: string; pushKey: string; requireKey: boolean; allowedIps: string[];
  utcOffsetMinutes: number; setClock: boolean; startDate: string;
  lastSeenAt: string | null; lastSeenIp: string; lastPunch: string;
  lastRefusedAt: string | null; lastRefusedReason: string;
}

// The API's own address without /api; a relative API address is on this site.
export function serverOf(apiUrl: string, siteOrigin: string): string {
  return new URL(apiUrl, siteOrigin).href.replace(/\/+$/, '').replace(/\/api$/, '');
}

export const deviceAddress = (server: string, d: Pick<Reader, 'requireKey' | 'pushKey'>) =>
  d.requireKey ? `${server}/d/${d.pushKey}` : server;

// Devices call every 30 seconds or so.
const ONLINE_MINUTES = 5;

export function readerStatus(d: Reader, now = Date.now()): { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral'; note: string } {
  if (!d.active) return { label: 'disabled', tone: 'neutral', note: '' };
  if (d.lastRefusedReason === 'KEY') return { label: 'refused', tone: 'danger', note: 'It called without the right secret in its server address.' };
  if (d.lastRefusedReason === 'IP') return { label: 'refused', tone: 'danger', note: 'It called from an address that is not on its list.' };
  if (!d.lastSeenAt) return { label: 'not connected yet', tone: 'neutral', note: '' };
  return now - Date.parse(d.lastSeenAt) < ONLINE_MINUTES * 60000
    ? { label: 'online', tone: 'success', note: '' }
    : { label: 'offline', tone: 'warning', note: '' };
}

export const offsetLabel = (minutes: number) => {
  const m = Math.abs(minutes);
  return `UTC${minutes < 0 ? '−' : '+'}${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
};
