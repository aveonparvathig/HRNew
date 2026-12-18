import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { attendanceAPI } from '../api/attendance';
import { useAuthStore } from '../store/authStore';
import { StatCard } from './ui';
import { LIVE_STATUS, lateText, sourceLabel, sourceSplit, type LiveRow } from '../utils/attendanceLive';

const REFRESH_MS = 60000;
const SHOWN = 6;
const dayLabel = (date: string) =>
  new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

// The parts of the day's headcount, drawn to scale. Each part is named with
// its count beside the bar, so colour is never the only cue.
function SplitBar({ parts }: { parts: { key: string; label: string; count: number }[] }) {
  const shown = parts.filter(p => p.count > 0);
  const total = shown.reduce((s, p) => s + p.count, 0);
  if (!total) return null;
  return (
    <>
      <div className="la-split" role="img" aria-label={shown.map(p => `${p.label} ${p.count}`).join(', ')}>
        {shown.map(p => <span key={p.key} className={`la-split-part la-split-${p.key}`} style={{ flexGrow: p.count }} />)}
      </div>
      <ul className="la-split-legend">
        {shown.map(p => (
          <li key={p.key}><span className={`la-split-dot la-split-${p.key}`} aria-hidden="true" />{p.label} <span className="num">{p.count}</span></li>
        ))}
      </ul>
    </>
  );
}

function People({ title, rows, empty, right, more }: {
  title: string; rows: LiveRow[]; empty: string; right: (r: LiveRow) => string; more: string;
}) {
  return (
    <div className="card card-pad">
      <h3 className="pd-block-title">{title}{rows.length > 0 && <span className="pd-block-count"> (<span className="num">{rows.length}</span>)</span>}</h3>
      {rows.length === 0 ? <p className="pd-block-empty">{empty}</p> : (
        <>
          {rows.slice(0, SHOWN).map(r => (
            <div key={r.personId} className="list-row pd-list-row">
              <span className="pd-min0">
                <span className="pd-strong">{r.name}</span>
                {r.department && <span className="pd-meta"> · {r.department}</span>}
              </span>
              <span className="text-sm-muted pd-nowrap">{right(r)}</span>
            </div>
          ))}
          {rows.length > SHOWN && <Link to={more} className="la-more">{rows.length - SHOWN} more →</Link>}
        </>
      )}
    </div>
  );
}

// The caller's own day: for anyone whose login is linked to an employee record.
function MyDay({ mine }: { mine: any }) {
  const t = mine.today;
  const status = t ? LIVE_STATUS[t.status] : null;
  return (
    <div className="card card-pad mb-24 la-myday">
      <div className="la-myday-main">
        <h3 className="pd-block-title">My attendance today</h3>
        {t && status ? (
          <p className="la-myday-line">
            <span className={`badge badge-${status.tone}`}><span className="dot" />{status.label}</span>
            {t.late && <span className="badge badge-warning">{lateText(t.lateByMinutes)}</span>}
            {t.firstIn && <span>In <strong className="mono">{t.firstIn}</strong></span>}
            {t.lastOut && <span>Out <strong className="mono">{t.lastOut}</strong></span>}
            {t.source && <span className="text-sm-muted">{sourceLabel(t.source, t.deviceName)}</span>}
          </p>
        ) : <p className="pd-block-empty">Nothing recorded for today.</p>}
        {mine.place && <Link to="/leave/punch" className="btn btn-primary btn-sm la-myday-punch">Punch {t?.status === 'IN' ? 'out' : 'in'}</Link>}
      </div>
      <dl className="la-myday-month" aria-label="This month so far">
        <div className="la-myday-cap">This month</div>
        <div><dt>Present</dt><dd className="num">{mine.month.present}</dd></div>
        <div><dt>Late</dt><dd className="num">{mine.month.late}</dd></div>
        <div><dt>Absent</dt><dd className="num">{mine.month.absent}</dd></div>
        <div><dt>Leave</dt><dd className="num">{mine.month.onLeave}</dd></div>
      </dl>
    </div>
  );
}

// Who is in today, from the readers' punches (and the mobile app's, once it
// sends them). HR sees everyone, a manager their team, an employee their own day.
export default function AttendancePanel() {
  const personId = useAuthStore(state => state.user?.personId);
  const [board, setBoard] = useState<any>(null);
  const [mine, setMine] = useState<any>(null);

  useEffect(() => {
    let alive = true;
    let noBoard = false; // refused once: this login has no team, so stop asking
    const load = () => {
      if (!noBoard) {
        attendanceAPI.getToday().then(r => { if (alive) setBoard(r.data); })
          .catch(err => { if (err.response?.status === 403) noBoard = true; if (alive) setBoard(null); });
      }
      if (personId) attendanceAPI.getMine().then(r => { if (alive) setMine(r.data); }).catch(() => { if (alive) setMine(null); });
    };
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [personId]);

  if (!board && !mine) return null;
  const t = board?.totals;
  const rows: LiveRow[] = board?.rows || [];
  const absent = rows.filter(r => r.status === 'ABSENT');
  const late = rows.filter(r => r.late).sort((a, b) => b.lateByMinutes - a.lateByMinutes);

  return (
    <>
      {mine && <MyDay mine={mine} />}
      {board && (
        <>
          <div className="la-panel-head">
            <h2 className="section-title flush">{board.scope === 'TEAM' ? 'My team today' : 'Attendance today'}</h2>
            <span className="text-sm-muted">
              {dayLabel(board.date)}
              {board.readers.total > 0 && <> · {board.readers.online} of {board.readers.total} reader{board.readers.total === 1 ? '' : 's'} online</>}
              {' · '}<Link to="/leave/today">View all</Link>
            </span>
          </div>
          <div className="stat-grid">
            <StatCard label="Present" value={t.present} icon="checkCircle" tone="green"
              sub={sourceSplit(t.bySource) || `of ${t.total} employees`} />
            <StatCard label="Late" value={t.late} icon="clock" tone="amber" sub="In after the grace time" />
            <StatCard label="Absent" value={t.absent} icon="users" tone="rose" sub="No punch, no leave" />
            <StatCard label="Not yet in" value={t.notIn} icon="history" tone="cyan" sub="Shift start not passed" />
            <StatCard label="On leave" value={t.onLeave} icon="calendar" tone="violet"
              sub={t.off ? `${t.off} on week off or holiday` : 'Approved leave'} />
          </div>
          <div className="card card-pad mb-24">
            <h3 className="pd-chart-title">How people came in</h3>
            <span className="text-sm-muted">Everyone on the rolls today, by where their first punch came from.</span>
            <SplitBar parts={[
              { key: 'device', label: 'Biometric reader', count: t.bySource.DEVICE },
              { key: 'mobile', label: 'Mobile app', count: t.bySource.MOBILE },
              { key: 'other', label: 'Entered or imported', count: t.bySource.OTHER },
              { key: 'notin', label: 'Not yet in', count: t.notIn },
              { key: 'absent', label: 'Absent', count: t.absent },
              { key: 'leave', label: 'On leave', count: t.onLeave },
              { key: 'off', label: 'Week off or holiday', count: t.off },
            ]} />
          </div>
          <div className="grid-2 mb-24">
            <People title="Absent" rows={absent} empty="Nobody is absent." more="/leave/today?show=ABSENT"
              right={r => r.shiftCode ? `${r.shiftCode} shift` : 'No shift set'} />
            <People title="Late" rows={late} empty="Nobody came in late." more="/leave/today?show=LATE"
              right={r => `${r.firstIn} · ${lateText(r.lateByMinutes)}`} />
          </div>
        </>
      )}
    </>
  );
}
