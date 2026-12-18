// Punching from a phone: distance to the work location, and the photo made
// small enough to send. The server checks both again.

export interface Place { latitude: number; longitude: number }

const EARTH_METERS = 6371008.8;
const rad = (deg: number) => deg * Math.PI / 180;

export function distanceMeters(a: Place, b: Place): number {
  const dLat = rad(b.latitude - a.latitude), dLng = rad(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

export const MAX_ACCURACY_METERS = 250;

export interface Reading extends Place { accuracy: number }
export interface PunchPlace extends Place { name: string; radiusMeters: number }

// What to tell the employee about where they are standing
export function placeState(reading: Reading | null, place: PunchPlace): { ok: boolean; tone: string; text: string } {
  if (!reading) return { ok: false, tone: 'neutral', text: 'Finding where you are…' };
  if (reading.accuracy > MAX_ACCURACY_METERS) {
    return { ok: false, tone: 'warning', text: `Location is only accurate to ${Math.round(reading.accuracy)} m. Turn on GPS or step near a window.` };
  }
  const d = Math.round(distanceMeters(reading, place));
  // The same allowance the server gives at the edge
  if (d > place.radiusMeters + Math.min(reading.accuracy, 50)) {
    return { ok: false, tone: 'danger', text: `You are ${d} m from ${place.name}. Punches are taken within ${place.radiusMeters} m.` };
  }
  return { ok: true, tone: 'success', text: `${d} m from ${place.name}` };
}

// The size to draw a photo at so its longer side is at most `max`
export function fitWithin(width: number, height: number, max: number): { width: number; height: number } {
  const scale = Math.min(1, max / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

// A photo from the camera as a small JPEG data URI
export async function smallPhoto(file: Blob, max = 480, quality = 0.7): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const size = fitWithin(bitmap.width, bitmap.height, max);
  const canvas = document.createElement('canvas');
  canvas.width = size.width; canvas.height = size.height;
  canvas.getContext('2d')!.drawImage(bitmap, 0, 0, size.width, size.height);
  bitmap.close?.();
  return canvas.toDataURL('image/jpeg', quality);
}

export const mapLink = (p: Place) => `https://www.google.com/maps?q=${p.latitude},${p.longitude}`;
