// Punching from a phone: is the phone where the employee works, and is the
// photo one we will keep? No database access.

export interface Place { latitude: number; longitude: number }

const EARTH_METERS = 6371008.8;
const rad = (deg: number) => deg * Math.PI / 180;

// Distance over the ground between two points, in metres (haversine).
export function distanceMeters(a: Place, b: Place): number {
  const dLat = rad(b.latitude - a.latitude), dLng = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

export const isPlace = (latitude: unknown, longitude: unknown): boolean =>
  typeof latitude === 'number' && typeof longitude === 'number' && Number.isFinite(latitude) && Number.isFinite(longitude)
  && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180 && !(latitude === 0 && longitude === 0);

// A reading vaguer than this says nothing about which building the phone is in
export const MAX_ACCURACY_METERS = 250;
// How much of the phone's own uncertainty is given to the employee at the edge
const EDGE_ALLOWANCE_METERS = 50;
export const RADIUS_LIMITS = { min: 30, max: 5000, default: 200 };

export interface Fence extends Place { radiusMeters: number }
export type PlaceCheck =
  | { ok: true; distance: number }
  | { ok: false; reason: 'NO_FENCE' | 'BAD_READING' | 'VAGUE' | 'OUTSIDE'; distance?: number; message: string };

// A work location with no coordinates has not been opened for phone punches.
export function checkPlace(at: { latitude: unknown; longitude: unknown; accuracy: unknown }, fence: Fence | null, name = 'your work location'): PlaceCheck {
  if (!fence) return { ok: false, reason: 'NO_FENCE', message: 'Punching from a phone is not set up for your work location. Ask HR.' };
  const accuracy = at.accuracy;
  if (!isPlace(at.latitude, at.longitude) || typeof accuracy !== 'number' || !Number.isFinite(accuracy) || accuracy < 0) {
    return { ok: false, reason: 'BAD_READING', message: 'Your phone did not give its location. Allow location access and try again.' };
  }
  if (accuracy > MAX_ACCURACY_METERS) {
    return { ok: false, reason: 'VAGUE', message: `Your phone knows where it is only to within ${Math.round(accuracy)} m. Turn on GPS, step near a window and try again.` };
  }
  const distance = Math.round(distanceMeters(at as Place, fence));
  if (distance > fence.radiusMeters + Math.min(accuracy, EDGE_ALLOWANCE_METERS)) {
    return { ok: false, reason: 'OUTSIDE', distance, message: `You are ${distance} m from ${name}. Punches are taken within ${fence.radiusMeters} m.` };
  }
  return { ok: true, distance };
}

export const MAX_PHOTO_BYTES = 600 * 1024;
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

// The photo as sent: a data URI of a small image. Returns what is wrong, or its type and size.
export function checkPhoto(dataUri: unknown): { problem: string } | { mimeType: string; sizeBytes: number } {
  const m = typeof dataUri === 'string' ? /^data:([a-z]+\/[a-z0-9.+-]+);base64,([A-Za-z0-9+/]+=*)$/.exec(dataUri) : null;
  if (!m) return { problem: 'Take a photo of yourself to punch' };
  if (!PHOTO_TYPES.includes(m[1])) return { problem: 'The photo must be a JPEG, PNG or WebP image' };
  const sizeBytes = Math.floor(m[2].length * 3 / 4) - (m[2].endsWith('==') ? 2 : m[2].endsWith('=') ? 1 : 0);
  if (sizeBytes < 1000) return { problem: 'The photo is empty. Take it again.' };
  if (sizeBytes > MAX_PHOTO_BYTES) return { problem: 'The photo is too large. Take it again.' };
  return { mimeType: m[1], sizeBytes };
}

// Coordinates and radius as HR types them for a work location: both
// coordinates or neither. Returns what is wrong, or the values to store.
export function fenceInput(b: { latitude?: unknown; longitude?: unknown; punchRadiusMeters?: unknown }):
  { problem: string } | { latitude: number | null; longitude: number | null; punchRadiusMeters: number } {
  const blank = (v: unknown) => v === null || v === undefined || v === '';
  const radiusRaw = blank(b.punchRadiusMeters) ? RADIUS_LIMITS.default : Number(b.punchRadiusMeters);
  if (!Number.isFinite(radiusRaw) || radiusRaw < RADIUS_LIMITS.min || radiusRaw > RADIUS_LIMITS.max) {
    return { problem: `The punch distance must be between ${RADIUS_LIMITS.min} and ${RADIUS_LIMITS.max} metres` };
  }
  const punchRadiusMeters = Math.round(radiusRaw);
  if (blank(b.latitude) && blank(b.longitude)) return { latitude: null, longitude: null, punchRadiusMeters };
  const latitude = blank(b.latitude) ? NaN : Number(b.latitude), longitude = blank(b.longitude) ? NaN : Number(b.longitude);
  if (!isPlace(latitude, longitude)) return { problem: 'Enter both the latitude (-90 to 90) and the longitude (-180 to 180), or leave both blank' };
  return { latitude, longitude, punchRadiusMeters };
}
