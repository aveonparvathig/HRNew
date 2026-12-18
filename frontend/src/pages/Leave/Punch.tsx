import { useCallback, useEffect, useRef, useState } from 'react';
import { attendanceAPI } from '../../api/attendance';
import { PageHeader, LoadingBlock, ErrorAlert } from '../../components/ui';
import { Notice, Segmented } from '../../components/report';
import { Button } from '../../components/Button';
import { toast } from '../../components/feedback';
import SlideToConfirm from '../../components/SlideToConfirm';
import { LIVE_STATUS, lateText, sourceLabel } from '../../utils/attendanceLive';
import { placeState, smallPhoto, type PunchPlace, type Reading } from '../../utils/punch';
import { formatDate } from '../../utils/format';

type Direction = 'IN' | 'OUT';
const GEO_ERRORS: Record<number, string> = {
  1: 'Location access is blocked. Allow it for this site in your browser settings, then reload.',
  2: 'Your phone could not work out where it is. Turn on location and try again.',
  3: 'Finding your location took too long. Try again near a window.',
};

// Punch in or out from your own phone: near your work location, with a photo.
export default function Punch() {
  const [mine, setMine] = useState<any>(null);
  const [error, setError] = useState('');
  const [direction, setDirection] = useState<Direction>('IN');
  const [reading, setReading] = useState<Reading | null>(null);
  const [geoError, setGeoError] = useState('');
  const [photo, setPhoto] = useState('');
  const [saving, setSaving] = useState(false);
  const camera = useRef<HTMLInputElement>(null);

  const load = useCallback(() => attendanceAPI.getMine()
    .then(r => {
      setMine(r.data); setError('');
      setDirection(r.data.today?.status === 'IN' ? 'OUT' : 'IN');
    })
    .catch(err => setError(err.response?.data?.error || err.response?.data?.message || 'Could not load your attendance')), []);

  useEffect(() => { load(); }, [load]);

  const place: PunchPlace | null = mine?.place || null;

  // Keep the position fresh while the page is open
  useEffect(() => {
    if (!place) return;
    if (!('geolocation' in navigator)) { setGeoError('This browser cannot give its location.'); return; }
    const id = navigator.geolocation.watchPosition(
      pos => {
        setGeoError('');
        setReading({ latitude: pos.coords.latitude, longitude: pos.coords.longitude, accuracy: pos.coords.accuracy });
      },
      err => setGeoError(GEO_ERRORS[err.code] || 'Could not get your location.'),
      { enableHighAccuracy: true, maximumAge: 15000, timeout: 20000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [place]);

  const takePhoto = async (file?: File) => {
    if (!file) return;
    try { setPhoto(await smallPhoto(file)); } catch { toast.error('That photo could not be read. Take it again.'); }
  };

  const where = place ? placeState(reading, place) : null;
  const ready = Boolean(where?.ok && photo);

  const punch = async () => {
    if (!ready || !reading) return;
    setSaving(true);
    try {
      const res = await attendanceAPI.punch({ direction, photo, ...reading });
      toast.success(`Punched ${direction === 'IN' ? 'in' : 'out'} at ${res.data.time}`);
      setPhoto('');
      if (camera.current) camera.current.value = '';
      await load();
    } catch (err: any) {
      toast.error(err.response?.data?.error || err.response?.data?.message || 'The punch was not recorded');
    } finally {
      setSaving(false);
    }
  };

  const t = mine?.today;
  const status = t ? LIVE_STATUS[t.status] : null;

  return (
    <>
      <PageHeader title="Punch in / out" subtitle="From your own phone, at your work location." />
      {error && <ErrorAlert message={error} />}
      {!mine && !error && <LoadingBlock />}
      {mine && (
        <div className="punch-wrap">
          <div className="card card-pad">
            <h3 className="pd-block-title">Today</h3>
            {t && status ? (
              <p className="la-myday-line">
                <span className={`badge badge-${status.tone}`}><span className="dot" />{status.label}</span>
                {t.late && <span className="badge badge-warning">{lateText(t.lateByMinutes)}</span>}
                {t.firstIn && <span>In <strong className="mono">{t.firstIn}</strong></span>}
                {t.lastOut && <span>Out <strong className="mono">{t.lastOut}</strong></span>}
                {t.source && <span className="text-sm-muted">{sourceLabel(t.source, t.deviceName)}</span>}
              </p>
            ) : <p className="pd-block-empty">Nothing recorded for today.</p>}
          </div>

          {!place ? (
            <Notice tone="info">
              Punching from a phone is not set up for your work location. Use the reader at the door, or ask HR to switch it on.
            </Notice>
          ) : (
            <div className="card card-pad punch-card">
              <Segmented label="Punch" value={direction} onChange={setDirection}
                options={[{ value: 'IN', label: 'Punch in' }, { value: 'OUT', label: 'Punch out' }]} />

              <ol className="punch-steps">
                <li className={where?.ok ? 'is-done' : ''}>
                  <span className="punch-step-title">Where you are</span>
                  <span className={`badge badge-${geoError ? 'danger' : where!.tone}`} role="status">
                    {geoError || where!.text}
                  </span>
                  {reading && !geoError && <span className="text-sm-muted">Accurate to {Math.round(reading.accuracy)} m</span>}
                </li>
                <li className={photo ? 'is-done' : ''}>
                  <span className="punch-step-title">Your photo</span>
                  {photo && <img className="punch-photo" src={photo} alt="The photo you took" />}
                  <input ref={camera} id="punch-camera" className="sr-only" type="file" accept="image/*" capture="user"
                    onChange={e => takePhoto(e.target.files?.[0])} />
                  <Button variant={photo ? 'secondary' : 'accent'} onClick={() => camera.current?.click()}>
                    {photo ? 'Take it again' : 'Take a photo'}
                  </Button>
                </li>
              </ol>

              <SlideToConfirm tone={direction === 'IN' ? 'in' : 'out'} disabled={!ready} busy={saving} onConfirm={punch}
                label={ready ? `Slide to punch ${direction === 'IN' ? 'in' : 'out'}` : !where?.ok ? 'Waiting for your location' : 'Take a photo first'} />
              <p className="text-sm-muted punch-note">
                The time is taken from the server. Your position and photo are kept with the punch for HR and your manager.
              </p>
            </div>
          )}

          {mine.recent?.length > 0 && (
            <div className="card card-pad">
              <h3 className="pd-block-title">Recent days</h3>
              {mine.recent.map((d: any) => (
                <div key={d.date} className="list-row pd-list-row">
                  <span>{formatDate(d.date)}{d.late && <span className="badge badge-warning la-badge-gap">late</span>}</span>
                  <span className="text-sm-muted pd-nowrap mono">{d.firstIn || '—'} – {d.lastOut || '—'}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </>
  );
}
