import { useState, useEffect, useCallback, useMemo } from 'react';
import { attendanceAPI } from '../../api/attendance';
import { PageHeader, EmptyState, LoadingBlock, ErrorAlert, Modal } from '../../components/ui';
import { Button, ButtonLink } from '../../components/Button';
import { toast, confirmDialog } from '../../components/feedback';
import { commandState, COMMAND_KINDS, isOnline } from '../../utils/readers';

interface ReaderRow { id: string; name: string; active: boolean; syncUsers: boolean; usersReadAt: string | null; lastSeenAt: string | null }
interface OnReader { deviceId: string; pin: string; name: string; admin: boolean; hasPassword: boolean; nameDiffers: boolean }
interface UserRow {
  key: string; pin: string; shared: boolean; fitsReader: boolean; on: OnReader[];
  person: { id: string; name: string; employeeNo: string; left: boolean } | null;
}
interface Command {
  id: string; deviceId: string; kind: string; pin: string; name: string; status: string;
  returnCode: number | null; attempts: number; createdBy: string; createdAt: string; sentAt: string | null;
}
interface Data { devices: ReaderRow[]; users: UserRow[]; commands: Command[]; noId: number }
interface Skipped { who: string; device: string; reason: string }

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'missing', label: 'Missing on some readers' },
  { key: 'unlinked', label: 'Not linked to an employee' },
  { key: 'left', label: 'Left the company' },
  { key: 'name', label: 'Name differs' },
] as const;
type Filter = typeof FILTERS[number]['key'];

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const errorOf = (err: any, fallback: string) => err.response?.data?.error || fallback;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default function DeviceUsers() {
  const [data, setData] = useState<Data | null>(null);
  const [employees, setEmployees] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [action, setAction] = useState<'send' | 'remove' | null>(null);
  const [readers, setReaders] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [skipped, setSkipped] = useState<Skipped[]>([]);
  const [link, setLink] = useState<UserRow | null>(null);
  const [personId, setPersonId] = useState('');

  const load = useCallback(() => {
    attendanceAPI.getDeviceUsers().then(r => { setData(r.data); setError(''); })
      .catch(err => setError(errorOf(err, 'Failed to load the users')));
  }, []);
  useEffect(() => {
    load();
    attendanceAPI.getMeta().then(r => setEmployees(r.data.employees)).catch(() => {});
    const timer = setInterval(load, 15000);
    return () => clearInterval(timer);
  }, [load]);

  const managed = useMemo(() => (data?.devices ?? []).filter(d => d.syncUsers && d.active), [data]);
  const managedIds = useMemo(() => new Set(managed.map(d => d.id)), [managed]);
  const nameOf = useMemo(() => new Map((data?.devices ?? []).map(d => [d.id, d.name])), [data]);

  const is = useCallback((u: UserRow, f: Filter) => {
    if (f === 'missing') return !!u.person && !u.person.left && u.on.filter(o => managedIds.has(o.deviceId)).length < managed.length;
    if (f === 'unlinked') return !u.person && u.on.length > 0;
    if (f === 'left') return !!u.person?.left && u.on.length > 0;
    if (f === 'name') return u.on.some(o => o.nameDiffers);
    return true;
  }, [managed, managedIds]);

  const users = useMemo(() => data?.users ?? [], [data]);
  const counts = useMemo(() => Object.fromEntries(FILTERS.map(f => [f.key, users.filter(u => is(u, f.key)).length])), [users, is]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return users.filter(u => is(u, filter) && (!q || u.pin.toLowerCase().includes(q)
      || u.person?.name.toLowerCase().includes(q) || u.on.some(o => o.name.toLowerCase().includes(q))));
  }, [users, filter, search, is]);

  if (!data && !error) return <LoadingBlock label="Loading users…" />;

  const chosen = users.filter(u => picked.has(u.key));
  const sendable = chosen.filter(u => u.person && !u.person.left);
  const removable = chosen.filter(u => u.on.length > 0);
  const allShown = shown.length > 0 && shown.every(u => picked.has(u.key));
  const toggle = (key: string) => setPicked(p => { const n = new Set(p); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const toggleAll = () => setPicked(p => {
    const n = new Set(p);
    for (const u of shown) { if (allShown) n.delete(u.key); else n.add(u.key); }
    return n;
  });
  const open = (a: 'send' | 'remove') => { setReaders(new Set(managed.map(d => d.id))); setAction(a); };
  const flipReader = (id: string) => setReaders(r => { const n = new Set(r); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const run = async () => {
    const deviceIds = [...readers];
    if (action === 'remove' && !await confirmDialog({
      title: `Remove ${plural(removable.length, 'user')}?`,
      message: `They are deleted from ${plural(deviceIds.length, 'reader')}, with their fingerprints and faces there, and can no longer punch. To come back they must enrol again. Punches already in attendance stay.`,
      confirmLabel: 'Remove', danger: true,
    })) return;
    setBusy(true);
    try {
      const { data: r } = action === 'send'
        ? await attendanceAPI.sendDeviceUsers(sendable.map(u => u.person!.id), deviceIds)
        : await attendanceAPI.removeDeviceUsers(removable.map(u => u.pin), deviceIds);
      const already = r.same ? `, ${r.same} already there` : '';
      toast.success(r.queued ? `${plural(r.queued, 'change')} waiting for the readers${already}` : `Nothing to change${already}`);
      setSkipped(r.skipped || []);
      setAction(null); setPicked(new Set()); load();
    } catch (err: any) { toast.error(errorOf(err, 'Could not do that')); }
    finally { setBusy(false); }
  };

  const refresh = async () => {
    try {
      const { data: r } = await attendanceAPI.refreshDeviceUsers(managed.map(d => d.id));
      toast.success(r.queued ? `Asked ${plural(r.queued, 'reader')} for its users` : 'The readers have already been asked');
      load();
    } catch (err: any) { toast.error(errorOf(err, 'Could not ask the readers')); }
  };

  const saveLink = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await attendanceAPI.linkDeviceUser(link!.pin, personId);
      toast.success('Saved as their Biometric ID');
      setLink(null); load();
    } catch (err: any) { toast.error(errorOf(err, 'Could not set the employee')); }
  };

  const commandAction = async (fn: () => Promise<any>, fallback: string) => {
    try { await fn(); load(); } catch (err: any) { toast.error(errorOf(err, fallback)); }
  };

  const online = (d: ReaderRow) => isOnline(d.lastSeenAt);
  const commands = data?.commands ?? [];
  const failedIds = commands.filter(c => c.status === 'FAILED').map(c => c.id);

  return (
    <>
      <PageHeader title="Device users" subtitle="Who is stored on each fingerprint and face reader."
        actions={<>
          <ButtonLink to="/leave/devices">Devices</ButtonLink>
          {managed.length > 0 && <Button onClick={refresh}>Read users again</Button>}
        </>} />
      <ErrorAlert message={error} onDismiss={() => setError('')} />

      {managed.length === 0 ? (
        <div className="card">
          <EmptyState icon="◷" title="No reader has its users managed here"
            message="Under Devices, edit a reader and tick “Manage this reader's users from here”. Its users then appear on this page."
            action={<ButtonLink to="/leave/devices" variant="accent">Go to Devices</ButtonLink>} />
        </div>
      ) : (
        <>
          <div className="card mb-14">
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Reader</th><th>Status</th><th className="num">Users</th><th>Users last read</th></tr></thead>
                <tbody>
                  {managed.map(d => (
                    <tr key={d.id}>
                      <td className="la-strong">{d.name}</td>
                      <td><span className={`badge badge-${online(d) ? 'success' : 'warning'}`}>{online(d) ? 'online' : 'offline'}</span></td>
                      <td className="num">{users.filter(u => u.on.some(o => o.deviceId === d.id)).length}</td>
                      <td className="text-muted">{d.usersReadAt ? when(d.usersReadAt) : 'Not yet: waiting for the reader to answer'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {data!.noId > 0 && (
            <p className="text-sm-muted mb-14">{plural(data!.noId, 'employee has', 'employees have')} no Biometric ID or employee code, so they can't be put on a reader. Fill it in on their profile.</p>
          )}

          <div className="chip-row mb-14" role="group" aria-label="Show">
            {FILTERS.map(f => (
              <button type="button" key={f.key} className={`chip${filter === f.key ? ' active' : ''}`} aria-pressed={filter === f.key}
                onClick={() => setFilter(f.key)}>{f.label} ({counts[f.key]})</button>
            ))}
          </div>

          <div className="toolbar">
            <input className="input la-user-search" type="search" placeholder="Search ID or name" aria-label="Search ID or name"
              value={search} onChange={e => setSearch(e.target.value)} />
            <Button variant="accent" disabled={sendable.length === 0} onClick={() => open('send')}>Send to readers</Button>
            <Button variant="danger" disabled={removable.length === 0} onClick={() => open('remove')}>Remove from readers</Button>
            <span className="toolbar-count">{picked.size > 0 ? `${picked.size} selected` : plural(shown.length, 'user')}</span>
          </div>

          <div className="card">
            {shown.length === 0 ? <EmptyState icon="◷" title="No users to show" message={users.length ? 'Nothing matches this filter.' : 'The readers have not sent their users yet.'} /> : (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr>
                    <th className="la-check-col"><input type="checkbox" aria-label="Select all shown" checked={allShown} onChange={toggleAll} /></th>
                    <th>User ID</th><th>Employee</th><th>Name on reader</th><th>On readers</th><th>Notes</th><th><span className="sr-only">Actions</span></th>
                  </tr></thead>
                  <tbody>
                    {shown.map(u => {
                      const names = [...new Set(u.on.map(o => o.name).filter(Boolean))];
                      const missing = managed.filter(d => !u.on.some(o => o.deviceId === d.id));
                      return (
                        <tr key={u.key}>
                          <td className="la-check-col"><input type="checkbox" aria-label={`Select user ${u.pin}`} checked={picked.has(u.key)} onChange={() => toggle(u.key)} /></td>
                          <td className="mono la-strong">{u.pin}</td>
                          <td>{u.person ? <>{u.person.name}{u.person.employeeNo && <div className="text-sm-muted">{u.person.employeeNo}</div>}</> : <span className="text-muted">—</span>}</td>
                          <td className="text-muted">{names.length ? names.join(' / ') : '—'}</td>
                          <td>
                            {u.on.length} of {managed.length}
                            {u.on.length > 0 && missing.length > 0 && missing.length <= 3 && <div className="text-sm-muted">Not on {missing.map(d => d.name).join(', ')}</div>}
                          </td>
                          <td><div className="cluster la-notes">
                            {!u.person && u.on.length > 0 && <span className="badge badge-warning">{u.shared ? 'ID shared by two employees' : 'not linked'}</span>}
                            {u.person?.left && <span className="badge badge-danger">left the company</span>}
                            {u.on.some(o => o.nameDiffers) && <span className="badge badge-info">name differs</span>}
                            {u.on.some(o => o.admin) && <span className="badge badge-neutral">reader admin</span>}
                            {u.on.length === 0 && !u.fitsReader && <span className="badge badge-warning">ID needs to be digits</span>}
                          </div></td>
                          <td><div className="row-actions">
                            {!u.person && !u.shared && u.on.length > 0 && <Button size="sm" onClick={() => { setPersonId(''); setLink(u); }}>Choose employee</Button>}
                          </div></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {commands.length > 0 && (
        <>
          <h2 className="section-title">Waiting and failed</h2>
          <p className="text-sm-muted mb-14">A reader collects its changes when it next calls in, usually within a minute. One that is offline collects them when it is back.</p>
          {failedIds.length > 0 && (
            <div className="toolbar"><Button onClick={() => commandAction(() => attendanceAPI.retryDeviceCommands(failedIds), 'Could not try again')}>Try the failed ones again</Button></div>
          )}
          <div className="card">
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Reader</th><th>Change</th><th>User</th><th>State</th><th>Asked</th><th><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {commands.map(c => {
                    const s = commandState(c);
                    return (
                      <tr key={c.id}>
                        <td>{nameOf.get(c.deviceId) ?? ''}</td>
                        <td>{COMMAND_KINDS[c.kind] ?? c.kind}</td>
                        <td>{c.pin ? <><span className="mono">{c.pin}</span> {c.name}</> : <span className="text-muted">—</span>}</td>
                        <td><span className={`badge badge-${s.tone}`}>{s.label}</span></td>
                        <td className="text-muted">{when(c.createdAt)}{c.createdBy && <div className="text-sm-muted">{c.createdBy}</div>}</td>
                        <td><div className="row-actions">
                          {c.status === 'FAILED' && <Button size="sm" onClick={() => commandAction(() => attendanceAPI.retryDeviceCommands([c.id]), 'Could not try again')}>Try again</Button>}
                          <Button size="sm" variant="ghost" onClick={() => commandAction(() => attendanceAPI.cancelDeviceCommands([c.id]), 'Could not cancel')}>{c.status === 'FAILED' ? 'Dismiss' : 'Cancel'}</Button>
                        </div></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      <Modal title={action === 'send' ? `Send ${plural(sendable.length, 'employee')} to readers` : `Remove ${plural(removable.length, 'user')} from readers`}
        open={!!action} onClose={() => setAction(null)}>
        <p className="modal-lede">{action === 'send'
          ? 'Their ID and name are added to each reader, or the name is corrected. They then enrol their finger or face at the reader.'
          : 'They are deleted from each reader you tick, with their fingerprints and faces there.'}</p>
        {action === 'send' && chosen.length > sendable.length && (
          <p className="text-sm-muted mb-14">{plural(chosen.length - sendable.length, 'selected user is', 'selected users are')} left out: not linked to an employee, or they have left.</p>
        )}
        <fieldset className="la-reader-list">
          <legend>Readers</legend>
          {managed.map(d => (
            <label key={d.id} className="la-check-label">
              <input type="checkbox" checked={readers.has(d.id)} onChange={() => flipReader(d.id)} /> {d.name}
              {!d.usersReadAt && action === 'send' && <span className="text-sm-muted"> (users not read yet)</span>}
            </label>
          ))}
        </fieldset>
        <div className="form-actions">
          <Button variant="ghost" onClick={() => setAction(null)}>Cancel</Button>
          <Button variant={action === 'remove' ? 'danger' : 'accent'} loading={busy} disabled={readers.size === 0} onClick={run}>{action === 'send' ? 'Send' : 'Remove'}</Button>
        </div>
      </Modal>

      <Modal title="Left out" open={skipped.length > 0} onClose={() => setSkipped([])} size="lg">
        <p className="modal-lede">These were not changed:</p>
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Who</th><th>Reader</th><th>Why</th></tr></thead>
            <tbody>{skipped.map((s, i) => <tr key={i}><td>{s.who}</td><td>{s.device}</td><td className="text-muted">{s.reason}</td></tr>)}</tbody>
          </table>
        </div>
        <div className="form-actions"><Button variant="accent" onClick={() => setSkipped([])}>Close</Button></div>
      </Modal>

      <Modal title={`Who is user ID ${link?.pin ?? ''}?`} open={!!link} onClose={() => setLink(null)}>
        <p className="modal-lede">The ID is saved as this employee's Biometric ID, so their punches are counted as theirs.</p>
        <form onSubmit={saveLink}>
          <div className="field mb-14">
            <label htmlFor="la-user-person">Employee *</label>
            <select id="la-user-person" className="select" required value={personId} onChange={e => setPersonId(e.target.value)}>
              <option value="">Select an employee…</option>
              {employees.map(p => <option key={p.id} value={p.id}>{p.name}{p.employeeNo ? ` (${p.employeeNo})` : ''}</option>)}
            </select>
          </div>
          <div className="form-actions">
            <Button variant="ghost" onClick={() => setLink(null)}>Cancel</Button>
            <Button type="submit" variant="accent" disabled={!personId}>Save</Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
