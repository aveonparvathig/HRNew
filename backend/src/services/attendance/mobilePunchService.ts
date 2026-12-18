// A punch made by the employee on their own phone: taken only near their work
// location, and kept with where the phone was and the photo taken then.
import { prisma } from '../../config/database';
import { AppError } from '../../middleware/errorHandler';
import { loadFile, removeStored, saveFile } from '../fileStore';
import { addSwipe } from './attendanceService';
import { checkPhoto, checkPlace, type Fence } from './punchGeo';
import { nowIST } from './todayService';

const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

// The place a person may punch from: their work location, once HR has
// given it coordinates.
export async function punchPlaceFor(person: { workLocationId: string | null }) {
  if (!person.workLocationId) return null;
  const l = await prisma.workLocation.findUnique({
    where: { id: person.workLocationId },
    select: { name: true, latitude: true, longitude: true, punchRadiusMeters: true, isActive: true },
  });
  if (!l || !l.isActive || l.latitude === null || l.longitude === null) return null;
  return { name: l.name, latitude: l.latitude, longitude: l.longitude, radiusMeters: l.punchRadiusMeters };
}

export interface PunchInput { direction: unknown; latitude: unknown; longitude: unknown; accuracy: unknown; photo: unknown }

// Record the punch at the server's time, never the phone's.
export async function mobilePunch(
  organizationId: string, person: { id: string; workLocationId: string | null; isEmployee: boolean; employmentStatus: string },
  input: PunchInput, at = Date.now(),
) {
  if (!person.isEmployee || ['RESIGNED', 'TERMINATED'].includes(person.employmentStatus)) {
    throw new AppError(403, 'Only current employees can punch');
  }
  const direction = String(input.direction ?? '').toUpperCase();
  if (direction !== 'IN' && direction !== 'OUT') throw new AppError(400, 'Say whether you are punching in or out');
  const place = await punchPlaceFor(person);
  const where = checkPlace(input, place as Fence | null, place?.name);
  if (!where.ok) throw new AppError(where.reason === 'NO_FENCE' ? 403 : 400, where.message);
  const photo = checkPhoto(input.photo);
  if ('problem' in photo) throw new AppError(400, photo.problem);

  const now = nowIST(at);
  const stored = await saveFile(organizationId, person.id, photo.mimeType, input.photo as string);
  try {
    const swipe = await prisma.$transaction(async tx => {
      const s = await addSwipe(organizationId, person.id, now.date, hhmm(now.minutes), direction, 'MOBILE', '', tx);
      await tx.punchProof.create({
        data: {
          organizationId, swipeId: s.id,
          latitude: input.latitude as number, longitude: input.longitude as number, accuracyMeters: input.accuracy as number,
          distanceMeters: where.distance, locationName: place!.name,
          mimeType: photo.mimeType, sizeBytes: photo.sizeBytes, ...stored,
        },
      });
      return s;
    });
    return { id: swipe.id, date: swipe.date, time: swipe.time, direction: swipe.direction, distanceMeters: where.distance, locationName: place!.name };
  } catch (err) {
    await removeStored(organizationId, [stored]); // the punch was not kept, so neither is its photo
    throw err;
  }
}

// What a phone punch came with, for HR, the person's manager and the person.
export async function punchProof(organizationId: string, swipeId: string) {
  const swipe = await prisma.swipe.findFirst({
    where: { id: swipeId, organizationId },
    select: { id: true, personId: true, date: true, time: true, direction: true, source: true, person: { select: { name: true } }, proof: true },
  });
  if (!swipe) return null;
  const p = swipe.proof;
  return {
    swipeId: swipe.id, personId: swipe.personId, name: swipe.person.name, date: swipe.date, time: swipe.time, direction: swipe.direction, source: swipe.source,
    proof: p && {
      latitude: p.latitude, longitude: p.longitude, accuracyMeters: Math.round(p.accuracyMeters), distanceMeters: p.distanceMeters,
      locationName: p.locationName, photo: await loadFile(organizationId, p),
    },
  };
}
