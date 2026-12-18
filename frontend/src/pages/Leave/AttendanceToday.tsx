import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { attendanceAPI } from '../../api/attendance';
import { PageHeader, LoadingBlock, ErrorAlert } from '../../components/ui';
import { DataTable, UserCell, type Column } from '../../components/DataTable';
import { KpiGrid, KpiTile, Segmented } from '../../components/report';
import PunchProofModal from '../../components/PunchProofModal';
import {
  LIVE_STATUS, lateText, liveCounts, matchesFilter, sourceLabel, sourceSplit, type LiveFilter, type LiveRow,
} from '../../utils/attendanceLive';

const FILTERS: LiveFilter[] = ['ALL', 'PRESENT', 'LATE', 'ABSENT', 'NOT_IN', 'LEAVE', 'OFF'];
const FILTER_LABEL: Record<LiveFilter, string> = {
  ALL: 'All', PRESENT: 'Present', LATE: 'Late', ABSENT: 'Absent', NOT_IN: 'Not yet in', LEAVE: 'On leave', OFF: 'Off',
};
const REFRESH_MS = 60000;
const uniq = (list: string[]) => [...new Set(list.filter(Boolean))].sort();

// Everyone's status for one day, with where each person's punch came from.
// HR sees the organisation; a manager sees the people who report to them.
export default function AttendanceToday() {
  const [params] = useSearchParams();
  const asked = params.get('show') as LiveFilter | null;
  const [date, setDate] = useState('');
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [show, setShow] = useState<LiveFilter>(asked && FILTERS.includes(asked) ? asked : 'ALL');
  const [department, setDepartment] = useState('');
  const [location, setLocation] = useState('');
  const [proof, setProof] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () => attendanceAPI.getToday(date ? { date } : {})
      .then(r => { if (alive) { setData(r.data); setError(''); } })
      .catch(err => { if (alive) setError(err.response?.data?.error || err.response?.data?.message || 'Could not load attendance'); });
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => { alive = false; clearInterval(timer); };
  }, [date]);

  const all: LiveRow[] = data?.rows || [];
  const scoped = all.filter(r => (!department || r.department === department) && (!location || r.workLocation === location));
  const counts = liveCounts(scoped);
  const rows = scoped.filter(r => matchesFilter(r, show));
  const isToday = data && data.date === data.today;

  const columns: Column<LiveRow>[] = [
    { key: 'name', header: 'Employee', render: r => <UserCell name={r.name} sub={[r.employeeNo, r.department].filter(Boolean).join(' · ')} /> },
    {
      key: 'status', header: 'Status', render: r => {
        const s = LIVE_STATUS[r.status] || { label: r.status, tone: 'neutral' };
        return (
          <span className="cluster la-gap-4">
            <span className={`badge badge-${s.tone}`}><span className="dot" />{s.label}</span>
            {r.late && <span className="badge badge-warning">{lateText(r.lateByMinutes)}</span>}
          </span>
        );
      },
    },
    { key: 'in', header: 'First in', render: r => <span className="mono">{r.firstIn || '—'}</span> },
    { key: 'out', header: 'Last out', render: r => <span className="mono">{r.lastOut || '—'}</span> },
    {
      key: 'source', header: 'Punched on', render: r => r.source
        ? (
          <span className="cluster la-gap-4">
            <span className={`badge ${r.source === 'DEVICE' ? 'badge-info' : r.source === 'MOBILE' ? 'badge-success' : 'badge-neutral'}`}>{sourceLabel(r.source, r.deviceName)}</span>
            {r.proofOf && <button type="button" className="la-proof-btn" onClick={() => setProof(r.proofOf)}>Photo and place<span className="sr-only"> for {r.name}</span></button>}
          </span>
        )
        : <span className="text-muted">—</span>,
    },
    { key: 'shift', header: 'Shift', render: r => r.shiftCode || <span className="text-muted">—</span> },
    { key: 'location', header: 'Location', render: r => r.workLocation || <span className="text-muted">—</span> },
  ];

  return (
    <>
      <PageHeader title={data?.scope === 'TEAM' ? 'My team\'s attendance' : 'Attendance today'}
        subtitle={data && (
          <>
            Worked out from the punches as they stand{isToday ? ', refreshed every minute' : ''}.
            {data.readers.total > 0 && <> {data.readers.online} of {data.readers.total} reader{data.readers.total === 1 ? '' : 's'} online.</>}
          </>
        )}
        actions={(
          <>
            <label className="sr-only" htmlFor="la-today-date">Date</label>
            <input id="la-today-date" className="input la-today-date" type="date" value={date || data?.date || ''}
              max={data?.today} onChange={e => setDate(e.target.value)} />
          </>
        )} />

      {error && <ErrorAlert message={error} />}
      {!data && !error && <LoadingBlock />}
      {data && (
        <>
          <KpiGrid>
            <KpiTile label="Present" value={counts.present} sub={sourceSplit(counts.bySource) || `of ${counts.total}`} tone="primary" />
            <KpiTile label="Late" value={counts.late} />
            <KpiTile label="Absent" value={counts.absent} />
            <KpiTile label="Not yet in" value={counts.notIn} />
            <KpiTile label="On leave" value={counts.onLeave} sub={counts.off ? `${counts.off} off` : undefined} />
          </KpiGrid>

          <div className="la-today-filters">
            <Segmented label="Show" value={show} onChange={setShow}
              options={FILTERS.map(f => ({ value: f, label: FILTER_LABEL[f] }))} />
            <label className="sr-only" htmlFor="la-today-dept">Department</label>
            <select id="la-today-dept" className="select" value={department} onChange={e => setDepartment(e.target.value)}>
              <option value="">All departments</option>
              {uniq(all.map(r => r.department)).map(d => <option key={d} value={d}>{d}</option>)}
            </select>
            <label className="sr-only" htmlFor="la-today-loc">Work location</label>
            <select id="la-today-loc" className="select" value={location} onChange={e => setLocation(e.target.value)}>
              <option value="">All locations</option>
              {uniq(all.map(r => r.workLocation)).map(l => <option key={l} value={l}>{l}</option>)}
            </select>
          </div>

          <DataTable columns={columns} rows={rows} rowKey={r => r.personId} pageSize={25} searchable
            searchText={r => `${r.name} ${r.employeeNo} ${r.department}`} searchPlaceholder="Search employees…"
            emptyTitle="Nobody in this group" emptyMessage="Try another filter or date." />
          <PunchProofModal swipeId={proof} onClose={() => setProof(null)} />
        </>
      )}
    </>
  );
}
