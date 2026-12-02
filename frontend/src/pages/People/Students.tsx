import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import { peopleAPI } from '../../api/people';
import { readFileAsDataUri } from '../../api/files';
import { PageHeader, LoadingBlock, ErrorAlert, SuccessAlert, EmptyState } from '../../components/ui';
import { Button, ButtonLink } from '../../components/Button';
import DownloadButton from '../../components/DownloadButton';
import PersonFormModal from '../../components/PersonFormModal';
import { formatDate } from '../../utils/format';

const RESULT_BADGE: Record<string, [string, string]> = {
  NEW: ['badge-success', 'New'], UPDATE: ['badge-info', 'Will update'], ERROR: ['badge-danger', 'Not taken'],
  ADDED: ['badge-success', 'Added'], UPDATED: ['badge-success', 'Updated'],
};

// Students on internship, for placement: search, the sheet to fill in, the
// export, and a checked bulk import.
export default function Students() {
  const [data, setData] = useState<any>(null);
  const [meta, setMeta] = useState<any>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const [file, setFile] = useState<{ name: string; data: string } | null>(null);
  const [check, setCheck] = useState<any>(null);
  const [done, setDone] = useState('');
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const [p, m] = await Promise.all([peopleAPI.getPeople(), peopleAPI.getMeta()]);
      setData(p.data); setMeta(m.data); setError('');
    } catch (e: any) { setError(e.response?.data?.error || 'Failed to load students'); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const students: any[] = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (data?.interns || []).filter((p: any) => !needle
      || ['name', 'rollNumber', 'collegeName', 'course', 'technologies', 'placementCoordinator']
        .some(f => String(p[f] || '').toLowerCase().includes(needle)));
  }, [data, q]);

  const pick = async (f?: File) => {
    setCheck(null); setDone(''); setFile(null);
    if (!f) return;
    try {
      const uri = await readFileAsDataUri(f);
      setFile({ name: f.name, data: uri });
      await run(uri, f.name, true);
    } catch (e: any) { setError(e.message || 'Could not read the file'); }
  };

  const run = async (fileBase64: string, fileName: string, dryRun: boolean) => {
    setBusy(true); setError('');
    try {
      const res = await peopleAPI.importStudents({ fileBase64, fileName, dryRun });
      if (dryRun) setCheck(res.data);
      else {
        setCheck(res.data);
        setDone(`Import finished: ${Object.entries(res.data.counts).map(([k, n]) => `${n} ${k.toLowerCase()}`).join(', ') || 'nothing saved'}.`);
        setFile(null); if (fileRef.current) fileRef.current.value = '';
        load();
      }
    } catch (e: any) { setError(e.response?.data?.error || 'The import failed'); }
    finally { setBusy(false); }
  };

  const takeable = check?.dryRun && !check.problem
    ? (check.results || []).filter((r: any) => r.result !== 'ERROR').length : 0;

  if (!data) return error ? <ErrorAlert message={error} /> : <LoadingBlock />;

  return (
    <>
      <PageHeader title="Students" badge={<span className="count-pill">{students.length} shown</span>}
        subtitle={<>Internship students for placement. <Link to="/people">Back to People</Link></>}
        actions={(
          <>
            <DownloadButton path="/people/students/template.xlsx">Sheet to fill in</DownloadButton>
            <DownloadButton path="/people/students/export.xlsx">Export Excel</DownloadButton>
            <Button variant="accent" icon="plus" onClick={() => setAdding(true)}>Add student</Button>
          </>
        )} />

      <ErrorAlert message={error} onDismiss={() => setError('')} />
      {done && <SuccessAlert message={done} onDismiss={() => setDone('')} />}

      <div className="card card-pad mb-24">
        <h3 className="pp-card-title">Import students</h3>
        <p className="text-muted">Download the sheet, fill one row per student, then choose it here. It is checked first and nothing is saved until you press Import. A roll number already on record updates that student.</p>
        <div className="cluster">
          <input ref={fileRef} type="file" accept=".xlsx" aria-label="Students workbook" onChange={e => pick(e.target.files?.[0])} />
          {file && check && !check.problem && (
            <Button variant="accent" loading={busy} disabled={takeable === 0} onClick={() => run(file.data, file.name, false)}>
              Import {takeable} {takeable === 1 ? 'student' : 'students'}
            </Button>
          )}
        </div>
        {check?.problem && <ErrorAlert message={check.problem} />}
        {check && !check.problem && check.results?.length > 0 && (
          <div className="table-wrap pd-scroll">
            <table className="table">
              <thead><tr><th className="num">Row</th><th>Student</th><th>Result</th><th>Notes</th></tr></thead>
              <tbody>{check.results.map((r: any, i: number) => {
                const [tone, label] = RESULT_BADGE[r.result] || ['badge-neutral', r.result];
                return (
                  <tr key={`${r.row}-${i}`}>
                    <td className="text-muted num">{r.row}</td>
                    <td><span className="pd-strong">{r.name || '—'}</span><div className="pd-sub">{r.rollNumber}</div></td>
                    <td><span className={`badge ${tone}`}>{label}</span></td>
                    <td className="text-muted">{(r.messages || []).join('; ')}</td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        )}
      </div>

      <div className="card card-pad mb-24">
        <div className="field">
          <label htmlFor="students-q">Search</label>
          <input id="students-q" className="input" value={q} placeholder="Name, roll number, college, technology…" onChange={e => setQ(e.target.value)} />
        </div>
      </div>

      {students.length === 0 ? (
        <EmptyState icon="☺" title="No students found" message="Add a student or import a sheet." />
      ) : (
        <div className="card">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr><th>Name</th><th>Roll no.</th><th>College</th><th>Technology</th><th>Coordinator</th><th>Joined</th><th /></tr>
              </thead>
              <tbody>{students.map((p: any) => (
                <tr key={p.id}>
                  <td><Link to={`/people/${p.id}`} className="pd-strong">{p.name}</Link></td>
                  <td className="text-muted">{p.rollNumber || '—'}</td>
                  <td className="text-muted">{p.collegeName || '—'}</td>
                  <td className="text-muted">{p.technologies || '—'}</td>
                  <td className="text-muted">{p.placementCoordinator || '—'}</td>
                  <td className="text-muted pd-date">{p.startDate ? formatDate(p.startDate) : '—'}</td>
                  <td><ButtonLink to={`/people/${p.id}`} size="sm">Open</ButtonLink></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </div>
      )}

      {meta && (
        <PersonFormModal open={adding} meta={meta} defaultKind="INTERN" person={null}
          onClose={() => setAdding(false)} onSaved={() => { setAdding(false); load(); }} />
      )}
    </>
  );
}
