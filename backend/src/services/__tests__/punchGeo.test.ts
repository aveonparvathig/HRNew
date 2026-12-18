import { describe, it, expect } from 'vitest';
import { checkPhoto, checkPlace, distanceMeters, fenceInput, isPlace, MAX_PHOTO_BYTES } from '../attendance/punchGeo';

const office = { latitude: 11.0168, longitude: 76.9558, radiusMeters: 200 }; // Coimbatore
// About 111 m per 0.001 degree of latitude
const north = (m: number) => ({ latitude: office.latitude + m / 111195, longitude: office.longitude });

describe('punchGeo.distanceMeters', () => {
  it('measures over the ground', () => {
    expect(distanceMeters(office, office)).toBe(0);
    expect(Math.round(distanceMeters(office, north(150)))).toBe(150);
    // Coimbatore to Chennai, about 425 km
    const chennai = { latitude: 13.0827, longitude: 80.2707 };
    expect(Math.round(distanceMeters(office, chennai) / 1000)).toBeGreaterThan(415);
    expect(Math.round(distanceMeters(office, chennai) / 1000)).toBeLessThan(435);
  });
});

describe('punchGeo.isPlace', () => {
  it('takes real coordinates only', () => {
    expect(isPlace(11.0, 76.9)).toBe(true);
    expect(isPlace(91, 76.9)).toBe(false);
    expect(isPlace(11, 181)).toBe(false);
    expect(isPlace('11', 76.9)).toBe(false);
    expect(isPlace(NaN, 76.9)).toBe(false);
    expect(isPlace(0, 0)).toBe(false); // what a phone with no fix reports
  });
});

describe('punchGeo.checkPlace', () => {
  const at = (m: number, accuracy = 10) => ({ ...north(m), accuracy });
  it('refuses when the location is not set up', () => {
    expect(checkPlace(at(0), null)).toMatchObject({ ok: false, reason: 'NO_FENCE' });
  });
  it('accepts inside the distance and gives how far', () => {
    expect(checkPlace(at(120), office)).toEqual({ ok: true, distance: 120 });
  });
  it('refuses outside it, naming the place', () => {
    const r = checkPlace(at(900), office, 'Coimbatore office');
    expect(r).toMatchObject({ ok: false, reason: 'OUTSIDE', distance: 900 });
    expect((r as any).message).toBe('You are 900 m from Coimbatore office. Punches are taken within 200 m.');
  });
  it('gives the edge the benefit of the phone\'s uncertainty, up to 50 m', () => {
    expect(checkPlace(at(230, 40), office).ok).toBe(true);
    expect(checkPlace(at(230, 10), office).ok).toBe(false);
    expect(checkPlace(at(260, 200), office).ok).toBe(false);
  });
  it('refuses a reading too vague to place the phone', () => {
    expect(checkPlace(at(0, 1500), office)).toMatchObject({ ok: false, reason: 'VAGUE' });
  });
  it('refuses a missing or made-up reading', () => {
    expect(checkPlace({ latitude: null, longitude: null, accuracy: 5 }, office)).toMatchObject({ reason: 'BAD_READING' });
    expect(checkPlace({ ...north(0), accuracy: -1 }, office)).toMatchObject({ reason: 'BAD_READING' });
    expect(checkPlace({ ...north(0), accuracy: undefined }, office)).toMatchObject({ reason: 'BAD_READING' });
  });
});

describe('punchGeo.checkPhoto', () => {
  const uri = (type: string, bytes: number) => `data:${type};base64,${Buffer.alloc(bytes, 1).toString('base64')}`;
  it('takes a small image', () => {
    expect(checkPhoto(uri('image/jpeg', 30000))).toEqual({ mimeType: 'image/jpeg', sizeBytes: 30000 });
  });
  it('refuses anything else', () => {
    expect(checkPhoto('')).toHaveProperty('problem');
    expect(checkPhoto(undefined)).toHaveProperty('problem');
    expect(checkPhoto(uri('application/pdf', 30000))).toHaveProperty('problem');
    expect(checkPhoto(uri('image/svg+xml', 30000))).toHaveProperty('problem');
    expect(checkPhoto(uri('image/jpeg', 10))).toHaveProperty('problem');
    expect(checkPhoto(uri('image/jpeg', MAX_PHOTO_BYTES + 1))).toHaveProperty('problem');
    expect(checkPhoto('data:image/jpeg;base64,<script>')).toHaveProperty('problem');
  });
});

describe('punchGeo.fenceInput', () => {
  it('takes both coordinates or neither', () => {
    expect(fenceInput({ latitude: '11.0168', longitude: '76.9558', punchRadiusMeters: '150' })).toEqual({ latitude: 11.0168, longitude: 76.9558, punchRadiusMeters: 150 });
    expect(fenceInput({ latitude: '', longitude: '' })).toEqual({ latitude: null, longitude: null, punchRadiusMeters: 200 });
    expect(fenceInput({ latitude: '11.0168', longitude: '' })).toHaveProperty('problem');
    expect(fenceInput({ latitude: '95', longitude: '76' })).toHaveProperty('problem');
  });
  it('keeps the distance within limits', () => {
    expect(fenceInput({ punchRadiusMeters: 10 })).toHaveProperty('problem');
    expect(fenceInput({ punchRadiusMeters: 9000 })).toHaveProperty('problem');
    expect(fenceInput({ punchRadiusMeters: 'far' })).toHaveProperty('problem');
  });
});
