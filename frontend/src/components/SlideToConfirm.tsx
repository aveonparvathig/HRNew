import { useRef, useState } from 'react';

const DONE_AT = 0.9;

// Slide the handle across to confirm, so a punch is never a stray tap. The
// handle is a button: Enter or Space confirms for keyboard and screen readers.
export default function SlideToConfirm({ label, onConfirm, disabled, busy, tone = 'in' }: {
  label: string; onConfirm: () => void; disabled?: boolean; busy?: boolean; tone?: 'in' | 'out';
}) {
  const track = useRef<HTMLDivElement>(null);
  const startX = useRef(0);
  const [room, setRoom] = useState(1);   // how far the handle can travel, px
  const [at, setAt] = useState(0);       // 0..1 along the track
  const [dragging, setDragging] = useState(false);
  const off = disabled || busy;

  const down = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (off) return;
    const t = track.current!.getBoundingClientRect(), h = e.currentTarget.getBoundingClientRect();
    startX.current = e.clientX;
    setRoom(Math.max(1, t.width - h.width - 8));
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
  };
  const move = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (dragging) setAt(Math.min(1, Math.max(0, (e.clientX - startX.current) / room)));
  };
  const up = () => {
    if (!dragging) return;
    setDragging(false);
    const done = at >= DONE_AT;
    setAt(0);
    if (done) onConfirm();
  };

  return (
    <div ref={track} className={`slide-confirm slide-${tone}${off ? ' is-off' : ''}${dragging ? ' is-dragging' : ''}`}>
      <span className="slide-fill" style={{ width: at ? at * room + 56 : 0 }} aria-hidden="true" />
      <span className="slide-label" style={{ opacity: 1 - at }} aria-hidden="true">{busy ? 'Recording…' : label}</span>
      <button type="button" className="slide-handle" disabled={off} aria-label={`${label}: slide across, or press Enter`}
        style={{ transform: `translateX(${at * room}px)` }}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
        onKeyDown={e => { if ((e.key === 'Enter' || e.key === ' ') && !off) { e.preventDefault(); onConfirm(); } }}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M5 12h14" /><path d="m13 6 6 6-6 6" />
        </svg>
      </button>
    </div>
  );
}
