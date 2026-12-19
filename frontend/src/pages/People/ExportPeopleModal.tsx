import { useEffect, useMemo, useRef, useState } from 'react';
import { peopleAPI } from '../../api/people';
import { Modal, ErrorAlert, LoadingBlock } from '../../components/ui';
import { Button } from '../../components/Button';

type Format = 'xlsx' | 'csv';
interface FieldGroup { name: string; fields: { key: string; label: string }[] }

// The last choice is kept on this device, so a regular export is two clicks
const FIELDS_KEY = 'people.export.fields';
const FORMAT_KEY = 'people.export.format';

const readStored = (): string[] | null => {
  try {
    const v = JSON.parse(localStorage.getItem(FIELDS_KEY) || 'null');
    return Array.isArray(v) ? v.filter(x => typeof x === 'string') : null;
  } catch { return null; }
};

// With a file expected, a failure arrives as a blob too
const errorText = async (err: any) => {
  const body = err?.response?.data;
  if (body instanceof Blob) {
    try { return JSON.parse(await body.text()).error || ''; } catch { return ''; }
  }
  return body?.error || '';
};

// Ticks the box of a group that is partly picked as "some"
function GroupCheck({ checked, some, onChange, label }: {
  checked: boolean; some: boolean; onChange: (on: boolean) => void; label: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = some && !checked; }, [some, checked]);
  return (
    <label className="checkbox-field pd-export-group-title">
      <input ref={ref} type="checkbox" checked={checked} onChange={e => onChange(e.target.checked)} />
      {label}
    </label>
  );
}

export default function ExportPeopleModal({ open, onClose, ids }: {
  open: boolean;
  onClose: () => void;
  // The employees shown on the page, in the order they are shown
  ids: string[];
}) {
  const [groups, setGroups] = useState<FieldGroup[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [format, setFormat] = useState<Format>(() => (localStorage.getItem(FORMAT_KEY) === 'csv' ? 'csv' : 'xlsx'));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open || groups) return;
    let live = true;
    peopleAPI.getExportFields()
      .then(res => {
        if (!live) return;
        const all: FieldGroup[] = res.data.groups;
        const known = new Set(all.flatMap(g => g.fields.map(f => f.key)));
        const stored = (readStored() || []).filter(k => known.has(k));
        setGroups(all);
        setPicked(new Set(stored.length ? stored : res.data.defaults));
      })
      .catch(() => { if (live) setError('Could not load the list of fields'); });
    return () => { live = false; };
  }, [open, groups]);

  const allKeys = useMemo(() => (groups || []).flatMap(g => g.fields.map(f => f.key)), [groups]);

  const setMany = (keys: string[], on: boolean) => setPicked(prev => {
    const next = new Set(prev);
    keys.forEach(k => { if (on) next.add(k); else next.delete(k); });
    return next;
  });

  const download = async () => {
    // Columns follow the order of the list, whatever order they were ticked in
    const fields = allKeys.filter(k => picked.has(k));
    setBusy(true);
    setError('');
    try {
      const res = await peopleAPI.exportEmployees({ fields, ids, format });
      localStorage.setItem(FIELDS_KEY, JSON.stringify(fields));
      localStorage.setItem(FORMAT_KEY, format);
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `employees-${new Date().toISOString().slice(0, 10)}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      onClose();
    } catch (err: any) {
      setError(await errorText(err) || 'Could not export — please try again');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Export employees" open={open} onClose={onClose} size="lg">
      <ErrorAlert message={error} onDismiss={() => setError('')} />
      {!groups ? (!error && <LoadingBlock label="Loading fields…" />) : (
        <>
          <p className="text-muted pd-export-intro">
            {ids.length === 0
              ? 'No employees are shown on the page, so there is nothing to export.'
              : `Exporting the ${ids.length} employee${ids.length === 1 ? '' : 's'} shown on the page, in the same order. Pick the fields to include.`}
          </p>

          <div className="pd-export-bar">
            <span className="pd-export-count">{picked.size} of {allKeys.length} fields selected</span>
            <Button variant="ghost" size="sm" onClick={() => setMany(allKeys, true)}>Select all</Button>
            <Button variant="ghost" size="sm" onClick={() => setPicked(new Set())}>Clear</Button>
          </div>

          <div className="pd-export-groups">
            {groups.map(g => {
              const keys = g.fields.map(f => f.key);
              const count = keys.filter(k => picked.has(k)).length;
              return (
                <fieldset key={g.name} className="pd-export-group">
                  <GroupCheck label={g.name} checked={count === keys.length} some={count > 0}
                    onChange={on => setMany(keys, on)} />
                  <div className="pd-export-fields">
                    {g.fields.map(f => (
                      <label key={f.key} className="checkbox-field">
                        <input type="checkbox" checked={picked.has(f.key)}
                          onChange={e => setMany([f.key], e.target.checked)} />
                        {f.label}
                      </label>
                    ))}
                  </div>
                </fieldset>
              );
            })}
          </div>

          <div className="pd-export-format" role="radiogroup" aria-label="File format">
            <span className="pd-export-count">Format</span>
            <label className="checkbox-field">
              <input type="radio" name="export-format" checked={format === 'xlsx'} onChange={() => setFormat('xlsx')} />
              Excel (.xlsx)
            </label>
            <label className="checkbox-field">
              <input type="radio" name="export-format" checked={format === 'csv'} onChange={() => setFormat('csv')} />
              CSV
            </label>
          </div>

          <div className="form-actions">
            <Button variant="ghost" onClick={onClose}>Cancel</Button>
            <Button variant="accent" icon="download" onClick={download} loading={busy}
              disabled={picked.size === 0 || ids.length === 0}>
              Download
            </Button>
          </div>
        </>
      )}
    </Modal>
  );
}
