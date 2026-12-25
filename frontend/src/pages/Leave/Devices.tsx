import { useState, useEffect, useCallback } from 'react';
import { attendanceAPI } from '../../api/attendance';
import { PageHeader, EmptyState, LoadingBlock, ErrorAlert, Modal } from '../../components/ui';
import { Button, ButtonLink } from '../../components/Button';
import { toast, confirmDialog } from '../../components/feedback';
import { formatDate } from '../../utils/format';
import { deviceAddress, offsetLabel, readerStatus, serverOf, type Reader } from '../../utils/readers';

const SERVER = serverOf(import.meta.env.VITE_API_URL || 'http://localhost:3000/api', window.location.origin);
const monthStart = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`; };
const EMPTY = {
  id: '', name: '', serialNumber: '', directionMode: 'AUTO', utcOffsetMinutes: 330, setClock: true,
  startDate: '', requireKey: true, allowedIps: '', active: true, syncUsers: false,
};
const DIRECTIONS: Record<string, string> = {
  AUTO: "Day's first punch is IN, last is OUT",
  KEYS: 'Use the IN/OUT key pressed on the device',
  IN: 'Entry only: every punch is IN',
  OUT: 'Exit only: every punch is OUT',
};
const DIRECTION_SHORT: Record<string, string> = { AUTO: 'Worked out', KEYS: 'Key pressed', IN: 'Always IN', OUT: 'Always OUT' };
const OFFSETS = [-480, -420, -360, -300, -240, -210, -180, 0, 60, 120, 180, 210, 240, 300, 330, 345, 360, 390, 420, 480, 540, 570, 600, 720];
const REASONS: Record<string, string> = {
  UNKNOWN: 'No employee has this ID',
  AMBIGUOUS: 'More than one employee has this ID',
  LOCKED: 'Attendance for the month is finalised',
  CLOCK: 'The device clock was wrong',
};
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const errorOf = (err: any, fallback: string) => err.response?.data?.error || fallback;

interface Held { userId: string; deviceId: string; deviceName: string; reason: string; count: number; firstDate: string; lastDate: string }

export default function Devices() {
  const [data, setData] = useState<{ devices: Reader[]; held: Held[] } | null>(null);
  const [employees, setEmployees] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [form, setForm] = useState<any>(null);
  const [saving, setSaving] = useState(false);
  const [setupId, setSetupId] = useState('');
  const [assign, setAssign] = useState<Held | null>(null);
  const [personId, setPersonId] = useState('');
  const [logId, setLogId] = useState('');
  const [log, setLog] = useState<{ recordingUntil: string | null; lines: { way: string; text: string }[] } | null>(null);

  // What a reader says, while its log is open.
  useEffect(() => {
    if (!logId) return;
    const read = () => attendanceAPI.getDeviceTrace(logId).then(r => setLog(r.data)).catch(() => {});
    read();
    const timer = setInterval(read, 5000);
    return () => { clearInterval(timer); setLog(null); };
  }, [logId]);
  const record = async (on: boolean) => {
    try { setLog((await attendanceAPI.setDeviceTrace(logId, on)).data); }
    catch (err: any) { toast.error(errorOf(err, 'Could not change recording')); }
  };
  const copyLog = () => navigator.clipboard.writeText((log?.lines ?? []).map(l => `${l.way === 'OUT' ? '<' : '>'} ${l.text}`).join('\n'))
    .then(() => toast.success('Copied'), () => toast.error('Could not copy'));

  const load = useCallback(() => {
    attendanceAPI.getDevices().then(r => { setData(r.data); setError(''); })
      .catch(err => setError(errorOf(err, 'Failed to load devices')));
  }, []);
  useEffect(() => {
    load();
    attendanceAPI.getMeta().then(r => setEmployees(r.data.employees)).catch(() => {});
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  }, [load]);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const { data: saved } = await attendanceAPI.saveDevice({ ...form, utcOffsetMinutes: Number(form.utcOffsetMinutes) });
      if (!form.id) setSetupId(saved.id);
      setForm(null); load();
    } catch (err: any) { toast.error(errorOf(err, 'Could not save the device')); }
    finally { setSaving(false); }
  };

  const toggle = async (d: Reader) => {
    if (d.active && !await confirmDialog(`Disable ${d.name}? Its punches are refused until you enable it again. It keeps them and sends them then.`)) return;
    try { await attendanceAPI.saveDevice({ ...d, active: !d.active }); load(); }
    catch (err: any) { toast.error(errorOf(err, 'Could not change the device')); }
  };

  const newSecret = async (d: Reader) => {
    if (!await confirmDialog(`Make a new secret for ${d.name}? The device is refused until you type the new address into it.`)) return;
    try { await attendanceAPI.renewDeviceKey(d.id); load(); }
    catch (err: any) { toast.error(errorOf(err, 'Could not make a new secret')); }
  };

  const tellResult = (r: { saved: number; waiting: number }) =>
    toast.success(`${r.saved} punch(es) added, ${r.waiting} still waiting`);

  const retry = async () => {
    try { tellResult((await attendanceAPI.retryHeld()).data); load(); }
    catch (err: any) { toast.error(errorOf(err, 'Could not match the punches')); }
  };

  const saveAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      tellResult((await attendanceAPI.assignHeld(assign!.userId, personId)).data);
      setAssign(null); load();
    } catch (err: any) { toast.error(errorOf(err, 'Could not set the employee')); }
  };

  const dismiss = async (h: Held) => {
    if (!await confirmDialog(`Delete ${h.count} waiting punch(es) of user ID ${h.userId}? This cannot be undone.`)) return;
    try { await attendanceAPI.dismissHeld(h); load(); }
    catch (err: any) { toast.error(errorOf(err, 'Could not delete')); }
  };

  if (!data && !error) return <LoadingBlock label="Loading devices…" />;
  const devices = data?.devices ?? [], held = data?.held ?? [];
  const setup = devices.find(d => d.id === setupId);
  const openAdd = () => setForm({ ...EMPTY, startDate: monthStart() });
  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }));
  const offsets = form && !OFFSETS.includes(Number(form.utcOffsetMinutes)) ? [...OFFSETS, Number(form.utcOffsetMinutes)].sort((a, b) => a - b) : OFFSETS;

  return (
    <>
      <PageHeader title="Devices" subtitle="Fingerprint and face readers that send their punches here by themselves."
        actions={devices.length > 0 && <>
          {devices.some(d => d.syncUsers) && <ButtonLink to="/leave/devices/users">Users on readers</ButtonLink>}
          <Button variant="accent" icon="plus" onClick={openAdd}>Add device</Button>
        </>} />
      <ErrorAlert message={error} onDismiss={() => setError('')} />

      <div className="card">
        {devices.length === 0 ? (
          <EmptyState icon="◷" title="No devices yet"
            message="Add an eSSL or ZKTeco reader that has a Cloud Server (ADMS) menu. For others, import the file they save to USB, or an Excel log from their software, under Swipes."
            action={<Button variant="accent" icon="plus" onClick={openAdd}>Add device</Button>} />
        ) : (
          <div className="table-wrap">
            <table className="table">
              <thead><tr><th>Device</th><th>Status</th><th>Last seen</th><th>Last punch</th><th>IN / OUT</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {devices.map(d => {
                  const s = readerStatus(d);
                  return (
                    <tr key={d.id}>
                      <td><span className="la-strong">{d.name}</span><div className="text-sm-muted mono">{d.serialNumber}</div></td>
                      <td><span className={`badge badge-${s.tone}`}>{s.label}</span>{s.note && <div className="text-sm-muted">{s.note}</div>}</td>
                      <td className="text-muted">{d.lastSeenAt ? when(d.lastSeenAt) : '—'}{d.lastSeenIp && <div className="text-sm-muted mono">{d.lastSeenIp}</div>}</td>
                      <td className="text-muted">{d.lastPunch ? `${formatDate(d.lastPunch.slice(0, 10))}, ${d.lastPunch.slice(11)}` : '—'}</td>
                      <td className="text-muted">{DIRECTION_SHORT[d.directionMode]}</td>
                      <td><div className="row-actions">
                        <Button size="sm" onClick={() => setSetupId(d.id)}>Set up</Button>
                        <Button size="sm" icon="pen" onClick={() => setForm({ ...d, allowedIps: d.allowedIps.join(', ') })}>Edit</Button>
                        <Button size="sm" variant="ghost" onClick={() => setLogId(d.id)}>Log</Button>
                        <Button size="sm" variant="ghost" onClick={() => toggle(d)}>{d.active ? 'Disable' : 'Enable'}</Button>
                      </div></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {held.length > 0 && (
        <>
          <h2 className="section-title">Punches waiting for you</h2>
          <p className="text-sm-muted mb-14">These arrived but are not in attendance yet. Fill in the Biometric ID on the employee's profile, or reopen the month, then match again.</p>
          <div className="toolbar"><Button onClick={retry}>Match again</Button></div>
          <div className="card">
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>User ID</th><th>Device</th><th className="num">Punches</th><th>Dates</th><th>Why</th><th><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {held.map(h => (
                    <tr key={`${h.deviceId}|${h.userId}|${h.reason}`}>
                      <td className="mono la-strong">{h.userId}</td>
                      <td>{h.deviceName}</td>
                      <td className="num">{h.count}</td>
                      <td className="text-muted">{formatDate(h.firstDate)}{h.lastDate !== h.firstDate && ` – ${formatDate(h.lastDate)}`}</td>
                      <td className="text-muted">{REASONS[h.reason] || h.reason}</td>
                      <td><div className="row-actions">
                        {h.reason === 'UNKNOWN' && <Button size="sm" onClick={() => { setPersonId(''); setAssign(h); }}>Choose employee</Button>}
                        <Button size="sm" variant="ghost" onClick={() => dismiss(h)}>Delete</Button>
                      </div></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      <Modal title={form?.id ? `Edit ${form.name}` : 'Add device'} open={!!form} onClose={() => setForm(null)} size="lg">
        {form && (
          <form onSubmit={save}>
            <div className="form-grid mb-14">
              <div className="field"><label htmlFor="la-dev-name">Name *</label><input id="la-dev-name" className="input" required value={form.name} onChange={e => set('name', e.target.value)} placeholder="e.g. Main gate" /></div>
              <div className="field"><label htmlFor="la-dev-sn">Serial number *</label><input id="la-dev-sn" className="input mono" required value={form.serialNumber} onChange={e => set('serialNumber', e.target.value.toUpperCase())} /><span className="text-sm-muted">On the device: System Info, Device Info.</span></div>
            </div>
            <div className="form-grid mb-14">
              <div className="field"><label htmlFor="la-dev-dir">IN / OUT</label><select id="la-dev-dir" className="select" value={form.directionMode} onChange={e => set('directionMode', e.target.value)}>{Object.entries(DIRECTIONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
              <div className="field"><label htmlFor="la-dev-start">Take punches from</label><input id="la-dev-start" className="input" type="date" value={form.startDate} onChange={e => set('startDate', e.target.value)} /><span className="text-sm-muted">Older ones stored on the device are left out.</span></div>
              <div className="field"><label htmlFor="la-dev-tz">Device time zone</label><select id="la-dev-tz" className="select" value={form.utcOffsetMinutes} onChange={e => set('utcOffsetMinutes', e.target.value)}>{offsets.map(o => <option key={o} value={o}>{offsetLabel(o)}{o === 330 ? ' (India)' : ''}</option>)}</select></div>
            </div>
            <div className="field mb-14">
              <label htmlFor="la-dev-ips">Only accept from these internet addresses</label>
              <input id="la-dev-ips" className="input mono" value={form.allowedIps} onChange={e => set('allowedIps', e.target.value)} placeholder="Any address" />
              <span className="text-sm-muted">Use this if your office has a fixed address. Separate several with commas; ranges like 203.0.113.0/24 work too.</span>
            </div>
            <div className="cluster la-checks">
              <label className="la-check-label"><input type="checkbox" checked={form.requireKey} onChange={e => set('requireKey', e.target.checked)} /> Need the secret in the server address</label>
              <label className="la-check-label"><input type="checkbox" checked={form.setClock} onChange={e => set('setClock', e.target.checked)} /> Send the time zone to the device</label>
              <label className="la-check-label"><input type="checkbox" checked={form.syncUsers} onChange={e => set('syncUsers', e.target.checked)} /> Manage this reader's users from here</label>
            </div>
            {form.syncUsers && (
              <p className="text-sm-muted mb-14">The reader sends its list of users (IDs and names, not fingerprints or faces), and you can add, rename and remove users under Users on readers.</p>
            )}
            {!form.requireKey && (
              <div className="alert alert-warning mb-14"><span>Without the secret, anyone who learns or guesses the serial number can send false punches. Turn it off only if the device can't take the full address, and list your office address above.</span></div>
            )}
            <div className="form-actions">
              <Button variant="ghost" onClick={() => setForm(null)}>Cancel</Button>
              <Button type="submit" variant="accent" loading={saving}>{saving ? 'Saving…' : 'Save device'}</Button>
            </div>
          </form>
        )}
      </Modal>

      <Modal title={`Set up ${setup?.name ?? ''}`} open={!!setup} onClose={() => setSetupId('')} size="lg">
        {setup && (
          <>
            <p className="modal-lede">On the device, open <strong>Menu, Comm., Cloud Server Setting</strong> (called ADMS on some models) and enter:</p>
            <dl className="la-setup">
              <dt>Server mode</dt><dd>ADMS</dd>
              <dt>Enable domain name</dt><dd>On</dd>
              <dt>Server address</dt><dd className="mono">{deviceAddress(SERVER, setup)}</dd>
              <dt>HTTPS</dt><dd>{SERVER.startsWith('https:') ? 'On, if the menu has it' : 'Off'}</dd>
              <dt>Proxy server</dt><dd>Off</dd>
            </dl>
            <ul className="la-setup-notes">
              <li>If the menu asks for the server and port separately, the port is {new URL(SERVER).port || (SERVER.startsWith('https:') ? '443' : '80')}.</li>
              <li>Restart the device. This page should show it online within a minute or two.</li>
              <li>Each person's user ID on the device must be their Biometric ID here, or their employee code if they have no Biometric ID. Use the same ID on every device.</li>
              <li>Make a test punch and check that the time shown under Last punch is right.</li>
              {setup.requireKey && <li>If the device can't take an address this long, edit it here and turn off the secret.</li>}
              {SERVER.startsWith('https:') && <li>Older devices can't use HTTPS and won't connect to this address directly. Ask whoever runs your server, or import the device's USB file or an Excel log under Swipes.</li>}
            </ul>
            <div className="form-actions">
              {setup.requireKey && <Button variant="ghost" onClick={() => newSecret(setup)}>New secret</Button>}
              <Button variant="accent" onClick={() => setSetupId('')}>Done</Button>
            </div>
          </>
        )}
      </Modal>

      <Modal title={`What ${devices.find(d => d.id === logId)?.name ?? 'the reader'} says`} open={!!logId} onClose={() => setLogId('')} size="lg">
        <p className="modal-lede">Record what this reader sends and is sent for 30 minutes, to check how this model works. Punches are not recorded; passwords, fingerprints and faces are cut out.</p>
        {log && (log.lines.length > 0
          ? <pre className="la-trace" tabIndex={0}>{log.lines.map((l, i) => <div key={i} className={l.way === 'OUT' ? 'out' : undefined}>{l.way === 'OUT' ? '<' : '>'} {l.text}</div>)}</pre>
          : <p className="text-sm-muted mb-14">{log.recordingUntil ? 'Recording. Nothing has arrived yet; it can take a minute.' : 'Nothing recorded.'}</p>)}
        <p className="text-sm-muted">Lines with &gt; came from the reader; lines with &lt; were sent to it.</p>
        <div className="form-actions">
          {log && log.lines.length > 0 && <Button variant="ghost" onClick={copyLog}>Copy</Button>}
          {log?.recordingUntil
            ? <Button onClick={() => record(false)}>Stop recording</Button>
            : <Button variant="accent" onClick={() => record(true)}>{log?.lines.length ? 'Record again' : 'Start recording'}</Button>}
        </div>
      </Modal>

      <Modal title={`Who is user ID ${assign?.userId ?? ''}?`} open={!!assign} onClose={() => setAssign(null)}>
        <p className="modal-lede">The ID is saved as this employee's Biometric ID, and the waiting punches are added to their attendance.</p>
        <form onSubmit={saveAssign}>
          <div className="field mb-14">
            <label htmlFor="la-held-person">Employee *</label>
            <select id="la-held-person" className="select" required value={personId} onChange={e => setPersonId(e.target.value)}>
              <option value="">Select an employee…</option>
              {employees.map(p => <option key={p.id} value={p.id}>{p.name}{p.employeeNo ? ` (${p.employeeNo})` : ''}</option>)}
            </select>
          </div>
          <div className="form-actions">
            <Button variant="ghost" onClick={() => setAssign(null)}>Cancel</Button>
            <Button type="submit" variant="accent" disabled={!personId}>Save</Button>
          </div>
        </form>
      </Modal>
    </>
  );
}
