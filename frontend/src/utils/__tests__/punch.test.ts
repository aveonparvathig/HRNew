import { describe, it, expect } from 'vitest';
import { distanceMeters, fitWithin, placeState } from '../punch';

const office = { name: 'Coimbatore office', latitude: 11.0168, longitude: 76.9558, radiusMeters: 150 };
const north = (m: number, accuracy = 10) => ({ latitude: office.latitude + m / 111195, longitude: office.longitude, accuracy });

describe('punch', () => {
  it('measures distance over the ground', () => {
    expect(Math.round(distanceMeters(office, north(120)))).toBe(120);
  });
  it('says where the employee stands', () => {
    expect(placeState(null, office)).toMatchObject({ ok: false, tone: 'neutral' });
    expect(placeState(north(80), office)).toEqual({ ok: true, tone: 'success', text: '80 m from Coimbatore office' });
    expect(placeState(north(900), office)).toEqual({ ok: false, tone: 'danger', text: 'You are 900 m from Coimbatore office. Punches are taken within 150 m.' });
    expect(placeState(north(0, 1200), office)).toMatchObject({ ok: false, tone: 'warning' });
  });
  it('gives the edge the same allowance as the server', () => {
    expect(placeState(north(180, 40), office).ok).toBe(true);
    expect(placeState(north(180, 10), office).ok).toBe(false);
  });
  it('shrinks a photo to fit, never enlarging it', () => {
    expect(fitWithin(4000, 3000, 480)).toEqual({ width: 480, height: 360 });
    expect(fitWithin(3000, 4000, 480)).toEqual({ width: 360, height: 480 });
    expect(fitWithin(200, 100, 480)).toEqual({ width: 200, height: 100 });
  });
});
