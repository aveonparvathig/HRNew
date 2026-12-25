import { useState, useEffect, useCallback, useRef } from 'react';
import { attendanceAPI } from '../../api/attendance';
import { readFileAsDataUri } from '../../api/files';
import { PageHeader, EmptyState, LoadingBlock, ErrorAlert, Modal } from '../../components/ui';
import { Button } from '../../components/Button';
import { Icon } from '../../components/Layout/nav';
import { toast, confirmDialog } from '../../components/feedback';
import { formatDate } from '../../utils/format';
import { SOURCE_SHORT, sourceLabel } from '../../utils/attendanceLive';
import PunchProofModal from '../../components/PunchProofModal';

const thisMonth = new Date().toISOString().slice(0, 7);
const hhmm = (mins: number) => `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, '0')}m`;
const DIRECTION: Record<string, string> = { IN: 'IN', OUT: 'OUT', AUTO: 'IN/OUT not stated' };
const ARROW: Record<string, string> = { IN: '↓', OUT: '↑', AUTO: '↕' };

const MAX_WORKBOOK_BYTES = 5 * 1024 * 1024;

interface SheetResult {
  saved: boolean;
  columns: { id: string; when: string[]; direction: string };
  firstDate: string; lastDate: string;
  created: number; duplicates: number;
  unmatched: { id: string; reason: string; count: number }[];
  skipped: { reason: string; count: number; rows: number[] }[];
}

// What an Excel log holds, before and after it is imported
function SheetSummary({ result: r }: { result: SheetResult }) {
  const unmatched = r.unmatched.reduce((n, u) => n + u.count, 0);
  return (
    <div className="card la-import-result" role="status">
      <div>
        <strong className="num">{r.created}</strong> {r.saved ? 'swipe(s) imported' : 'new swipe(s) to import'}
        {r.duplicates > 0 && `, ${r.duplicates} already recorded or repeated`}.
      </div>
      {r.firstDate && <div>Dates: <strong>{formatDate(r.firstDate)}{r.lastDate !== r.firstDate && ` – ${formatDate(r.lastDate)}`}</strong>{!r.saved && '. Check these are right: dates typed as text are read day first.'}</div>}
      <div className="text-sm-muted">Columns read: {[r.columns.id, ...r.columns.when, r.columns.direction].filter(Boolean).join(', ')}</div>
      {unmatched > 0 && (
        <div className="la-import-gap">
          <strong>{unmatched} swipe(s) {r.saved ? 'left out' : 'will be left out'}: no single employee has the ID.</strong>
          {r.unmatched.slice(0, 8).map(u => <div key={u.id} className="text-sm-muted">ID {u.id}: {u.count} swipe(s){u.reason === 'AMBIGUOUS' && ', more than one employee has it'}</div>)}
          {r.unmatched.length > 8 && <div className="text-sm-muted">and {r.unmatched.length - 8} more ID(s)</div>}
          <div className="text-sm-muted">Set the Biometric ID on the employee's profile, then import this file again.</div>
        </div>
      )}
      {r.skipped.map(s => <div key={s.reason} className="text-sm-muted">{s.count} row(s) skipped: {s.reason} (row {s.rows.join(', ')}{s.count > s.rows.length && '…'})</div>)}
    </div>
  );
}

export default function Swipes() {
  const [meta, setMeta] = useState<any>({ employees: [] });
  const [personId, setPersonId] = useState('');
  const [month, setMonth] = useState(thisMonth);
  const [data, setData] = useState<any>(null);
  const [exceptions, setExceptions] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState<any>({ date: '', time: '', direction: 'AUTO' });
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [useKeys, setUseKeys] = useState(false);
  const [importResult, setImportResult] = useState<any>(null);
  const [sheet, setSheet] = useState<{ name: string; data: string } | null>(null);
  const [sheetResult, setSheetResult] = useState<SheetResult | null>(null);
  const [sheetError, setSheetError] = useState('');
  const [busy, setBusy] = useState(false);
  const picked = useRef(0); // the latest file or setting; older replies are dropped
  const [proof, setProof] = useState<string | null>(null);

  useEffect(() => { attendanceAPI.getMeta().then(r => setMeta(r.data)).catch(() => {}); }, []);

  const loadExceptions = useCallback(() => {
    attendanceAPI.getExceptions(month).then(r => setExceptions(r.data.exceptions)).catch(() => setExceptions([]));
  }, [month]);

  const load = useCallback(() => {
    loadExceptions();
    if (!personId) { setData(null); return; }
    setLoading(true);
    attendanceAPI.getSwipes(personId, month)
      .then(r => { setData(r.data); setError(''); })
      .catch(err => setError(err.response?.data?.error || 'Failed to load swipes'))
      .finally(() => setLoading(false));
  }, [personId, month, loadExceptions]);

  useEffect(() => { load(); }, [load]);

  const addSwipe = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await attendanceAPI.addSwipe({ personId, ...form, direction: form.direction });
      setAddOpen(false); setForm({ date: '', time: '', direction: 'AUTO' }); load();
    } catch (err: any) { toast.error(err.response?.data?.error || 'Could not add swipe'); }
  };

  const removeSwipe = async (id: string) => {
    if (!await confirmDialog('Remove this swipe?')) return;
    try { await attendanceAPI.deleteSwipe(id); load(); }
    catch (err: any) { toast.error(err.response?.data?.error || 'Could not remove'); }
  };

  const sendSheet = async (data: string, keys: boolean, commit: boolean) => {
    const mine = ++picked.current;
    setBusy(true); setSheetError('');
    if (!commit) setSheetResult(null);
    try {
      const res = await attendanceAPI.importSwipeSheet(data, keys, commit);
      if (commit) load();
      if (mine === picked.current) setSheetResult(res.data);
    } catch (err: any) {
      const message = err.response?.data?.error || (commit ? 'Import failed' : 'Could not check the workbook');
      if (mine === picked.current) setSheetError(message);
    } finally { if (mine === picked.current) setBusy(false); }
  };

  const clearSheet = () => { picked.current++; setSheet(null); setSheetResult(null); setSheetError(''); setBusy(false); };

  const openImport = () => { clearSheet(); setImportResult(null); setImportText(''); setUseKeys(false); setImportOpen(true); };

  const pickFile = async (file?: File) => {
    clearSheet();
    setImportResult(null); setImportText('');
    if (!file) return;
    const mine = picked.current;
    try {
      if (!/\.xlsx?$/i.test(file.name)) {
        const text = await file.text();
        if (mine === picked.current) setImportText(text);
        return;
      }
      if (file.size > MAX_WORKBOOK_BYTES) { setSheet({ name: file.name, data: '' }); setSheetError('The workbook is too large. Keep it under 5 MB.'); return; }
      const data = await readFileAsDataUri(file);
      if (mine !== picked.current) return;
      setSheet({ name: file.name, data });
      await sendSheet(data, useKeys, false);
    } catch { toast.error('Could not read the file'); }
  };

  const changeKeys = (on: boolean) => {
    setUseKeys(on);
    if (sheet?.data) sendSheet(sheet.data, on, false);
  };

  const runImport = async () => {
    if (sheet) { await sendSheet(sheet.data, useKeys, true); return; }
    try {
      const res = await attendanceAPI.importSwipes(importText, useKeys);
      setImportResult(res.data);
      load();
    } catch (err: any) { toast.error(err.response?.data?.error || 'Import failed'); }
  };

  return (
    <>
      <PageHeader title="Swipes" subtitle="Clock-in / clock-out punches. Add manually or import from a device file."
        actions={
          <>
            <Button onClick={openImport}>Import</Button>
            {personId && <Button variant="accent" icon="plus" onClick={() => { setForm({ date: `${month}-01`, time: '', direction: 'AUTO' }); setAddOpen(true); }}>Add swipe</Button>}
          </>
        } />
      <ErrorAlert message={error} onDismiss={() => setError('')} />

      <div className="toolbar">
        <select className="select la-select-person" aria-label="Employee" value={personId} onChange={e => setPersonId(e.target.value)}>
          <option value="">Select an employee…</option>
          {meta.employees.map((e2: any) => <option key={e2.id} value={e2.id}>{e2.name}{e2.employeeNo ? ` (${e2.employeeNo})` : ''}</option>)}
        </select>
        <input className="input la-input-month" type="month" aria-label="Month" value={month} onChange={e => setMonth(e.target.value)} />
      </div>

      {exceptions.length > 0 && (
        <div className="alert alert-warning mb-16">
          <Icon name="alert" size={16} className="la-alert-icon" />
          <span><strong>{exceptions.length} attendance exception(s)</strong> this month — days with unpaired punches: {exceptions.slice(0, 5).map(x => `${x.name.split(' ')[0]} ${x.date.slice(8)}`).join(', ')}{exceptions.length > 5 ? '…' : ''}</span>
        </div>
      )}

      <div className="card">
        {!personId ? (
          <EmptyState icon="◷" title="Pick an employee" message="Select an employee to see their punches." />
        ) : loading ? <LoadingBlock label="Loading swipes…" /> : (data?.days || []).length === 0 ? (
          <EmptyState icon="◷" title="No swipes" message="No punches for this employee in this month." />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Date</th><th>Punches</th><th>First in</th><th>Last out</th><th className="num">Worked</th><th>Status</th></tr></thead>
              <tbody>
                {data.days.map((d: any) => (
                  <tr key={d.date}>
                    <td className="la-strong">{formatDate(d.date)}</td>
                    <td>
                      <div className="cluster la-gap-4">
                        {d.swipes.map((s: any) => (
                          <button type="button" key={s.id} className={`badge la-swipe-chip ${s.direction === 'IN' ? 'badge-success' : 'badge-neutral'}`}
                            title={`${DIRECTION[s.direction] || s.direction}${s.nextDay ? ' · next day' : ''} · ${sourceLabel(s.source)} — click to remove`}
                            aria-label={`${s.time}${s.nextDay ? ' next day' : ''} ${DIRECTION[s.direction] || s.direction}, ${sourceLabel(s.source)}, remove`}
                            onClick={() => removeSwipe(s.id)}>
                            {s.time}{s.nextDay && ' +1'} <span aria-hidden="true">{ARROW[s.direction] || ''}</span>
                            <span className="la-swipe-src">{SOURCE_SHORT[s.source] || s.source}</span>
                          </button>
                        ))}
                        {d.swipes.filter((s: any) => s.hasProof).map((s: any) => (
                          <button type="button" key={`proof-${s.id}`} className="la-proof-btn" onClick={() => setProof(s.id)}>
                            {s.time} photo and place
                          </button>
                        ))}
                      </div>
                    </td>
                    <td className="text-muted mono">{d.summary.firstIn || '—'}</td>
                    <td className="text-muted mono">{d.summary.lastOut || '—'}</td>
                    <td className="num la-strong">{d.summary.workedMinutes ? hhmm(d.summary.workedMinutes) : '—'}</td>
                    <td>{d.summary.complete ? <span className="badge badge-success">complete</span> : <span className="badge badge-warning">exception</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal title="Add swipe" open={addOpen} onClose={() => setAddOpen(false)}>
        <p className="modal-lede">Use the actual date of the punch. A night shift's morning OUT, or a late finish before 4 am, is counted on the day the work started.</p>
        <form onSubmit={addSwipe}>
          <div className="form-grid mb-14">
            <div className="field"><label htmlFor="la-swipe-date">Date *</label><input id="la-swipe-date" className="input" type="date" required value={form.date} onChange={e => setForm({ ...form, date: e.target.value })} /></div>
            <div className="field"><label htmlFor="la-swipe-time">Time *</label><input id="la-swipe-time" className="input" type="time" required value={form.time} onChange={e => setForm({ ...form, time: e.target.value })} /></div>
            <div className="field"><label htmlFor="la-swipe-dir">Direction</label><select id="la-swipe-dir" className="select" value={form.direction} onChange={e => setForm({ ...form, direction: e.target.value })}><option value="AUTO">Work it out: first is IN, last is OUT</option><option value="IN">IN</option><option value="OUT">OUT</option></select></div>
          </div>
          <div className="form-actions">
            <Button variant="ghost" onClick={() => setAddOpen(false)}>Cancel</Button>
            <Button type="submit" variant="accent">Add</Button>
          </div>
        </form>
      </Modal>

      <Modal title="Import swipes" open={importOpen} onClose={() => { clearSheet(); setImportOpen(false); }}>
        <p className="modal-lede">
          Pick an Excel log with one row per punch (headings such as User ID and Date/Time), or the <code>attlog.dat</code> file a device saves to USB. Or paste CSV rows: <code>ID, date (YYYY-MM-DD), time (HH:MM), direction (IN/OUT)</code>.
          The ID is the Biometric ID or employee code. A header row is skipped.
          Leave the direction blank to use each day's first punch as IN and its last as OUT.
        </p>
        <div className="field mb-14">
          <label htmlFor="la-swipe-file">File from the device</label>
          <input id="la-swipe-file" className="input" type="file" accept=".xlsx,.xls,.dat,.txt,.csv"
            onChange={e => pickFile(e.target.files?.[0])} />
        </div>
        {!sheet && <textarea className="input la-code-input" rows={7} aria-label="Swipe CSV rows" value={importText}
          onChange={e => setImportText(e.target.value)} placeholder={'EMP001,2026-10-05,09:02,IN\nEMP001,2026-10-05,18:10,OUT'} />}
        <div className="cluster la-checks">
          <label className="la-check-label"><input type="checkbox" checked={useKeys} disabled={busy} onChange={e => changeKeys(e.target.checked)} /> Staff press IN or OUT on the device (Excel and attlog.dat)</label>
        </div>
        {sheet && busy && <p className="text-sm-muted" role="status">{sheetResult ? 'Importing' : 'Checking'} {sheet.name}…</p>}
        {sheet && useKeys && sheetResult && !sheetResult.columns.direction && <p className="text-sm-muted">This file has no IN/OUT column, so it is worked out from each day's punches.</p>}
        {sheetError && <div className="alert alert-error mb-14" role="alert"><span>{sheetError}</span></div>}
        {sheetResult && <SheetSummary result={sheetResult} />}
        {importResult && (
          <div className="card la-import-result">
            <strong className="num">{importResult.created}</strong> swipe(s) imported{importResult.duplicates ? `, ${importResult.duplicates} already recorded` : ''}{importResult.skipped.length ? `, ${importResult.skipped.length} skipped` : ''}.
            {importResult.skipped.slice(0, 4).map((s: any, i: number) => <div key={i} className="text-sm-muted">Line {s.line}: {s.reason}</div>)}
          </div>
        )}
        <div className="form-actions">
          <Button variant="ghost" onClick={() => { clearSheet(); setImportOpen(false); }}>Close</Button>
          <Button variant="accent" onClick={runImport} loading={busy} disabled={busy || (sheet ? !sheetResult || sheetResult.saved || !sheetResult.created : !importText.trim())}>Import</Button>
        </div>
      </Modal>
      <PunchProofModal swipeId={proof} onClose={() => setProof(null)} />
    </>
  );
}
