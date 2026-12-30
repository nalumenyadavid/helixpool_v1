import React, { useState } from 'react';
import { Download, Trash2, Upload } from 'lucide-react';
import {
  canDesign, changeKind, checkSequence, facts, fasta, fieldsFor, isProtein, MAX_SEQS, nameFor, readSequences, repeats, SEQ_KINDS, SEQ_LABELS, sequenceCsv, takeSequences, withSequences,
  type Seq, type SeqDetails, type SeqField, type SeqKind, type SeqShown,
} from '../lib/sequence';
import { count } from '../lib/poolFormatting';
import { download, Field, inputClass, quietClass, secondaryClass } from './ui';

const mono = 'font-mono text-sm break-all';
const SHORT = 6;

/** Move a sequence typed or pasted into the product name to where it belongs. */
export function lifted<T extends { productName: string; seq?: SeqDetails | null }>(line: T): Partial<T> | null {
  const d = line.seq === null ? undefined : takeSequences(line.productName).found[0];
  return d ? ({ productName: nameFor(d.kind), seq: line.seq ? withSequences(line.seq, d.seqs) : d } as Partial<T>) : null;
}

/** Lets the lab correct our guess for any item, or say that an ordinary product is made to a sequence. */
export function KindPicker({ value, guessed, onChange }: { value: SeqDetails | null; guessed: boolean; onChange: (d: SeqDetails | null) => void }) {
  return (
    <Field label="Made to a sequence?" className="sm:max-w-sm" hint={guessed ? 'We worked this out from what you typed. Change it if it is wrong.' : undefined}>
      <select value={value?.kind ?? ''} className={inputClass} onChange={(e) => {
        const kind = e.target.value as SeqKind | '';
        onChange(kind ? changeKind(value, kind) : null);
      }}>
        <option value="">No, an ordinary product</option>
        {SEQ_KINDS.map((k) => <option key={k} value={k}>{SEQ_LABELS[k]}</option>)}
      </select>
    </Field>
  );
}

/** The questions a maker asks for this kind of item, and the sequences themselves. */
export function SequenceForm({ value: d, onChange, pool = false }: { value: SeqDetails; onChange: (d: SeqDetails) => void; pool?: boolean }) {
  const setField = (key: string, v: string) => onChange({ ...d, fields: { ...d.fields, [key]: v } });
  const question = (f: SeqField) => {
    const v = d.fields[f.key] ?? '';
    const look = `${inputClass} ${f.need && !v ? 'border-amber-500! bg-amber-50!' : ''}`;
    return (
      <Field key={f.key} label={f.need ? f.label : `${f.label}${f.label.endsWith('?') ? '' : ', optional'}`} hint={f.hint}>
        {f.options
          ? <select value={v} onChange={(e) => setField(f.key, e.target.value)} className={look}><option value="">{f.need ? 'Choose one' : 'Not set'}</option>{f.options.map((o) => <option key={o}>{o}</option>)}</select>
          : <input value={v} maxLength={500} onChange={(e) => setField(f.key, e.target.value)} className={look} />}
      </Field>
    );
  };
  const fields = fieldsFor(d);
  return (
    <div className="space-y-4 border-l-4 border-emerald-700 pl-4">
      <Sequences d={d} onChange={onChange} />
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">{fields.filter((f) => f.need).map(question)}</div>
      <details className="text-sm">
        <summary className="min-h-11 flex items-center cursor-pointer font-medium underline underline-offset-4">More options</summary>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 pt-2">{fields.filter((f) => !f.need).map(question)}</div>
      </details>
      {pool
        ? <p className="text-sm text-slate-700">Our team and the maker see these sequences. Other labs never do.</p>
        : d.seqs.length > 0 && (
          <label className="flex items-start gap-3 text-sm min-h-11"><input type="checkbox" checked={d.hidden} onChange={(e) => onChange({ ...d, hidden: e.target.checked })} className="size-6 shrink-0 accent-emerald-700" />
            <span className="pt-0.5">Keep my sequences hidden until I order. Sellers see only how many there are, their length and GC. Some may need the sequence for an exact price.</span></label>
        )}
      {['gene', 'plasmid', 'phage'].includes(d.kind) && <p className="text-sm text-slate-700">Makers screen sequences and buyers for biosecurity. They may ask for your institution, what it is for, and permits before they accept.</p>}
    </div>
  );
}

function Sequences({ d, onChange }: { d: SeqDetails; onChange: (d: SeqDetails) => void }) {
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [all, setAll] = useState(false);
  const long = !['primer', 'probe', 'rna'].includes(d.kind);
  const add = (raw: string) => {
    if (!raw.trim()) return;
    const found = readSequences(raw, long);
    if (found.length === 0) { setError(long ? 'We found no sequence in that. For a protein, or for several genes, put a line like >name above each one.' : 'We found no sequence in that. Use one line for each: the name, then the sequence.'); return; }
    if (d.seqs.length + found.length > MAX_SEQS) { setError(`Put up to ${MAX_SEQS} sequences in one item.`); return; }
    const from = d.seqs.length;
    onChange(withSequences(d, found.map((s, i) => ({ ...s, name: s.name || (long && found.length === 1 && from === 0 ? 'Insert' : `Sequence ${from + i + 1}`) }))));
    setText('');
    setError('');
  };
  const change = (i: number, patch: Partial<Seq>) => onChange({ ...d, seqs: d.seqs.map((s, n) => (n === i ? { ...s, ...patch } : s)) });
  const wrong = (s: Seq) => checkSequence(s, d).error !== '';
  const shown = d.seqs.map((s, i) => ({ s, i })).filter(({ s, i }) => all || i < SHORT || wrong(s));
  return (
    <section className="space-y-3" aria-label="Sequences">
      {d.seqs.length > 0 && (
        <ul className="space-y-3">
          {shown.map(({ s, i }) => {
            const { error: bad, warn } = checkSequence(s, d);
            const f = facts(s.seq, isProtein(d));
            const props = { value: s.seq, onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => change(i, { seq: e.target.value }), 'aria-label': `Sequence of ${s.name || i + 1}`, 'aria-invalid': bad !== '', spellCheck: false, autoComplete: 'off', className: `${inputClass} ${mono} ${bad ? 'border-red-600!' : ''}` };
            return (
              <li key={i} className="space-y-1">
                <div className="flex items-start gap-2">
                  <div className="flex-1 grid sm:grid-cols-[10rem_1fr] gap-2">
                    <input value={s.name} maxLength={80} onChange={(e) => change(i, { name: e.target.value })} aria-label={`Name of sequence ${i + 1}`} placeholder="Name" className={inputClass} />
                    {f.length > 60 ? <textarea rows={3} {...props} /> : <input {...props} />}
                  </div>
                  <button type="button" aria-label={`Remove ${s.name || `sequence ${i + 1}`}`} onClick={() => onChange({ ...d, seqs: d.seqs.filter((_, n) => n !== i) })} className="size-11 shrink-0 inline-flex items-center justify-center rounded-lg text-slate-600 hover:text-red-800 hover:bg-red-50"><Trash2 className="size-5" /></button>
                </div>
                <p className="text-sm text-slate-600 tabular-nums">{f.length.toLocaleString('en-GB')} {isProtein(d) ? 'amino acids' : 'bases'}{f.gc !== null && `, ${f.gc}% GC`}{bad ? <span className="text-red-800">. {bad}</span> : warn.length > 0 && <span className="text-amber-900">. {warn.join(' ')}</span>}</p>
              </li>
            );
          })}
        </ul>
      )}
      {shown.length < d.seqs.length && <button type="button" className={quietClass} onClick={() => setAll(true)}>Show all {d.seqs.length} sequences</button>}
      {repeats(d.seqs).map((t) => <p key={t} className="text-sm text-amber-900">{t}</p>)}
      <Field label={d.seqs.length ? 'Add more sequences' : canDesign(d.kind) ? 'Paste your sequences' : 'Paste the sequence or map, if you have it'}
        hint={long ? 'Plain letters, FASTA or GenBank.' : 'One per line: the name, then the sequence from 5′ to 3′. FASTA or cells copied from Excel also work.'}>
        <textarea rows={long ? 4 : 3} value={text} spellCheck={false} onChange={(e) => { setText(e.target.value); setError(''); }} onBlur={() => add(text)} placeholder={long ? '' : '27F  AGAGTTTGATCMTGGCTCAG'}
          className={`${inputClass} ${mono} ${canDesign(d.kind) && d.seqs.length === 0 && !d.fields.target ? 'border-amber-500! bg-amber-50!' : ''}`} />
      </Field>
      {error && <p role="alert" className="text-sm text-red-800">{error}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={secondaryClass} onClick={() => add(text)}>Add sequences</button>
        <label className={`${secondaryClass} cursor-pointer focus-within:ring-2 focus-within:ring-emerald-700`}><Upload className="size-4" aria-hidden />Upload sequences
          <input type="file" className="sr-only" accept=".fasta,.fa,.fas,.fna,.faa,.seq,.gb,.gbk,.genbank,.csv,.tsv,.txt" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void file.text().then(add, () => setError('We could not read that file.')); }} />
        </label>
        <span className="text-sm text-slate-600">FASTA, GenBank, CSV or text</span>
      </div>
    </section>
  );
}

/** Answers and sequences, to read or download. Shows sizes only when the lab keeps the sequences hidden. */
export function SequenceView({ d, name, hiddenNote = 'The lab shows the sequences when it orders from you.' }: { d: SeqShown; name: string; hiddenNote?: string }) {
  const rows = d.facts ? d.facts.map((f, i) => ({ name: `Sequence ${i + 1}`, seq: '', ...f })) : d.seqs.map((s) => ({ ...s, ...facts(s.seq, isProtein(d)) }));
  const answers = fieldsFor(d).filter((f) => d.fields[f.key]);
  return (
    <div className="text-sm space-y-2">
      <p className="font-medium">{SEQ_LABELS[d.kind]}{rows.length > 0 && `, ${count(rows.length, 'sequence')}`}</p>
      {answers.length > 0 && <dl className="grid sm:grid-cols-2 gap-x-6 gap-y-1">{answers.map((f) => <div key={f.key}><dt className="inline text-slate-600">{f.label.replace(/\?$/, '')}: </dt><dd className="inline break-words">{d.fields[f.key]}</dd></div>)}</dl>}
      {rows.length > 0 && (
        <details open={rows.length <= 4 || undefined}>
          <summary className="min-h-11 flex items-center cursor-pointer font-medium underline underline-offset-4">{d.facts ? 'Length of each sequence' : 'The sequences'}</summary>
          <ul>{rows.map((r, i) => (
            <li key={i} className="py-1.5 border-t border-slate-200"><p><strong className="break-words">{r.name}</strong> <span className="text-slate-600 tabular-nums">{r.length.toLocaleString('en-GB')} {isProtein(d) ? 'amino acids' : 'bases'}{r.gc !== null && `, ${r.gc}% GC`}</span></p>{r.seq && <p className={`${mono} max-h-32 overflow-y-auto`}>{r.seq}</p>}</li>
          ))}</ul>
        </details>
      )}
      {d.facts && d.facts.length > 0 ? <p className="text-slate-700">{hiddenNote}</p> : rows.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <button type="button" className={secondaryClass} onClick={() => download(`${name}.fasta`, new Blob([fasta(d)], { type: 'text/plain' }))}><Download className="size-4" aria-hidden />FASTA</button>
          <button type="button" className={secondaryClass} onClick={() => download(`${name}.csv`, new Blob(['\uFEFF', sequenceCsv(d)], { type: 'text/csv' }))}><Download className="size-4" aria-hidden />Excel (CSV)</button>
        </div>
      )}
    </div>
  );
}

/** The same details as kept with a weekly pool item: a line of answers, then FASTA. */
export function PoolDetails({ text, name }: { text: string; name: string }) {
  const [answers, ...rest] = text.split('\n');
  const sequences = rest.join('\n');
  return (
    <div className="text-sm space-y-2">
      <p className="break-words">{answers}</p>
      {sequences && <>
        <details><summary className="min-h-11 flex items-center cursor-pointer font-medium underline underline-offset-4">The sequences</summary><pre className={`${mono} whitespace-pre-wrap max-h-64 overflow-y-auto`}>{sequences}</pre></details>
        <button type="button" className={secondaryClass} onClick={() => download(`${name}.fasta`, new Blob([sequences], { type: 'text/plain' }))}><Download className="size-4" aria-hidden />FASTA</button>
      </>}
    </div>
  );
}
