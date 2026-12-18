import { useEffect, useState } from 'react';
import { attendanceAPI } from '../api/attendance';
import { Modal, LoadingBlock, ErrorAlert } from './ui';
import { formatDate } from '../utils/format';
import { mapLink } from '../utils/punch';

// Where a phone punch was made and the photo taken with it.
export default function PunchProofModal({ swipeId, onClose }: { swipeId: string | null; onClose: () => void }) {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!swipeId) return;
    let alive = true;
    setData(null); setError('');
    attendanceAPI.getProof(swipeId)
      .then(r => { if (alive) setData(r.data); })
      .catch(err => { if (alive) setError(err.response?.data?.error || err.response?.data?.message || 'Could not load this punch'); });
    return () => { alive = false; };
  }, [swipeId]);

  const p = data?.proof;
  return (
    <Modal title="Phone punch" open={Boolean(swipeId)} onClose={onClose}>
      {error && <ErrorAlert message={error} />}
      {!data && !error && <LoadingBlock />}
      {data && p && (
        <div className="la-proof">
          <img className="la-proof-photo" src={p.photo} alt={`Photo taken by ${data.name} when punching`} />
          <dl className="la-proof-facts">
            <div><dt>Employee</dt><dd>{data.name}</dd></div>
            <div><dt>Punch</dt><dd>{data.direction} at <span className="mono">{data.time}</span>, {formatDate(data.date)}</dd></div>
            <div><dt>Distance</dt><dd>{p.distanceMeters} m from {p.locationName || 'the work location'}</dd></div>
            <div><dt>Accuracy</dt><dd>within {p.accuracyMeters} m</dd></div>
            <div><dt>Position</dt><dd>
              <a href={mapLink(p)} target="_blank" rel="noreferrer">{p.latitude.toFixed(5)}, {p.longitude.toFixed(5)}</a>
            </dd></div>
          </dl>
        </div>
      )}
    </Modal>
  );
}
