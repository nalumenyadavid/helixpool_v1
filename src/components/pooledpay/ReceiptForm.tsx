import React, { useState } from 'react';
import { Upload } from 'lucide-react';
import { readFile, type ReceiptUpload } from '../../lib/receiptUpload';
import { Field, inputClass, primaryClass, secondaryClass, useAction } from '../ui';

/** Amount, reference and file. Used by labs, and by staff on a lab's behalf. */
export function ReceiptForm({ suggestedAmount, submitLabel, onSubmit }: {
  suggestedAmount: number; submitLabel: string; onSubmit: (receipt: ReceiptUpload) => Promise<void>;
}) {
  const [amount, setAmount] = useState(suggestedAmount.toFixed(2));
  const [reference, setReference] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const { busy, run, messages } = useAction();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void run(async () => {
      if (!file) throw new Error('Attach the receipt first.');
      await onSubmit({ amountUsd: amount, reference, ...(await readFile(file)) });
    });
  };
  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Amount paid (USD)"><input type="number" min="0.01" step="0.01" required inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} className={inputClass} /></Field>
        <Field label="Bank reference"><input required value={reference} onChange={(e) => setReference(e.target.value)} className={inputClass} /></Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <label className={`${secondaryClass} cursor-pointer max-w-full focus-within:ring-2 focus-within:ring-emerald-700`}>
          <Upload className="size-4 shrink-0" aria-hidden />
          <span className="truncate">{file ? file.name : 'Choose receipt'}</span>
          <input type="file" accept="application/pdf,image/png,image/jpeg,image/webp" className="sr-only" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </label>
        <button type="submit" disabled={busy} className={primaryClass}>{busy ? 'Sending...' : submitLabel}</button>
      </div>
      {messages}
    </form>
  );
}
