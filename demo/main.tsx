import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AdminConsoleView } from '../src/components/AdminConsoleView';
import { ErrorBoundary } from '../src/components/ErrorBoundary';
import { JoinPage, PartnerPage, QuoteLinkPage } from '../src/components/market/SellerPages';
import { PooledPayWorkspace } from '../src/components/PooledPayWorkspace';
import { SupplierLinkPage } from '../src/components/SupplierLinkPage';
import './demo.css';
import { LABS } from './sample';
import { install, partnerPages, signInAs, skipToClosing, startOver, supplierOrders, whenReady } from './server';

install();

const ADMIN = 'admin';
const VIEW_KEY = 'helixpool-demo-view';
const SUPPLIER = 'supplier:';
/** Each lab starts with its own empty basket. A visitor's basket stays, as it does when they join. */
const clearBasket = () => { try { localStorage.removeItem('helixpool-basket'); localStorage.removeItem('helixpool-quote-list'); } catch { /* nothing saved */ } };

const signIn = (view: string) => signInAs(Number(view) || null, view === ADMIN);

function firstView(): string {
  try {
    const saved = localStorage.getItem(VIEW_KEY);
    if (saved === ADMIN || LABS.some((l) => String(l.id) === saved)) return saved!;
  } catch { /* start with the first lab */ }
  return '1';
}

interface OpenFile { name: string; text: string; image?: string }

function Demo() {
  const [view, setView] = useState(() => {
    const first = firstView();
    signIn(first);
    return first;
  });
  const [round, setRound] = useState(0);
  const [notice, setNotice] = useState('');
  const [file, setFile] = useState<OpenFile | null>(null);

  // A page like this cannot download files, so show them instead
  useEffect(() => {
    const blobs = new Map<string, Blob>();
    const create = URL.createObjectURL.bind(URL);
    const click = HTMLAnchorElement.prototype.click;
    URL.createObjectURL = (object: Blob | MediaSource) => {
      const url = create(object);
      if (object instanceof Blob) blobs.set(url, object);
      return url;
    };
    HTMLAnchorElement.prototype.click = function open(this: HTMLAnchorElement) {
      const blob = this.download ? blobs.get(this.href) : undefined;
      if (!blob) { click.call(this); return; }
      const name = this.download;
      if (blob.type.startsWith('image/')) setFile({ name, text: '', image: create(blob) });
      else if (blob.type.startsWith('text/')) void blob.text().then((text) => setFile({ name, text: text.replace('\uFEFF', '') }));
      else setFile({ name, text: 'The real app downloads the receipt here.' });
    };
    return () => {
      URL.createObjectURL = create;
      HTMLAnchorElement.prototype.click = click;
    };
  }, []);

  const show = (next: string) => {
    if (view !== 'visitor') clearBasket();
    signIn(next);
    try { localStorage.setItem(VIEW_KEY, next); } catch { /* not remembered */ }
    setView(next);
    setRound((r) => r + 1);
    setNotice('');
  };

  // The supplier's private link opens here instead of in a new tab
  const openSupplierLink = (e: React.MouseEvent) => {
    const hash = (e.target as HTMLElement).closest('a')?.getAttribute('href')?.match(/#\/.*$/)?.[0];
    if (hash === undefined) return;
    e.preventDefault();
    const token = hash.split('#/supplier/')[1];
    show(token ? SUPPLIER + token : hash === '#/' ? 'visitor' : hash);
    window.scrollTo({ top: 0 });
  };

  const partners = partnerPages();
  useEffect(() => { void whenReady().then(() => setRound((r) => r + 1)); }, []);

  const barButton = 'min-h-11 px-3.5 text-sm font-semibold rounded-lg border border-slate-500 hover:bg-slate-700';

  return (
    <>
      <section aria-label="Demo controls" className="bg-slate-900 text-white px-4 sm:px-6 py-3">
        <div className="max-w-7xl mx-auto space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 text-sm min-w-0 max-w-full max-sm:w-full">
              <span className="shrink-0">View as</span>
              <select
                id="demo-view"
                value={view}
                onChange={(e) => show(e.target.value)}
                className="min-h-11 min-w-0 w-full flex-1 px-3 text-base font-semibold text-slate-900 bg-white rounded-lg"
              >
                {LABS.map((l) => (
                  <option key={l.id} value={l.id}>{l.businessName} ({l.orders})</option>
                ))}
                <option value="visitor">Visitor without an account</option>
                {partners.map((p) => <option key={p.view} value={p.view}>Distributor: {p.label}</option>)}
                {view.startsWith('#/') && !partners.some((p) => p.view === view) && <option value={view}>{view === '#/join' ? 'New distributor signing up' : 'Seller, through a private link'}</option>}
                {supplierOrders().map((o) => <option key={o.token} value={SUPPLIER + o.token}>Weekly pool supplier: {o.label}</option>)}
                <option value={ADMIN}>HelixPool staff</option>
              </select>
            </label>
            <button
              type="button"
              className={barButton}
              onClick={() => {
                const closed = skipToClosing();
                setRound((r) => r + 1);
                setNotice(closed === 0
                  ? 'The week ended with no orders, so every supplier starts a new week.'
                  : `The week ended. ${closed} supplier ${closed === 1 ? 'order' : 'orders'} closed and went to the staff. A new week has opened.`);
              }}
            >
              Close the weekly pools
            </button>
            <button
              type="button"
              className={barButton}
              onClick={() => { startOver(); clearBasket(); void whenReady().then(() => show('1')); }}
            >
              Start over
            </button>
            <p className="text-sm text-slate-300 sm:ml-auto">Demo. Labs, prices and orders are made up.</p>
          </div>
          {notice && <p role="status" className="text-sm font-medium text-emerald-200">{notice}</p>}
          <details className="text-sm">
            <summary className="min-h-8 flex items-center cursor-pointer font-medium underline underline-offset-4">What to try, and what is simulated</summary>
            <div className="grid md:grid-cols-2 gap-x-10 gap-y-4 py-2 text-slate-200">
              <ol className="list-decimal pl-5 space-y-1">
                <li>In the marketplace, add a few items, such as Taq and agarose, then press Get quotes. Search for gloves to see list prices.</li>
                <li>In My list you can also paste "2 x Taq polymerase 500 U (M0273S) from NEB", then choose what it is for, read the message and send it.</li>
                <li>Open My requests. The first list has two quotes side by side. Order from one, or print the comparison sheet.</li>
                <li>Under Routine items, order the DNA ladder again with one press.</li>
                <li>View as a distributor. Prices from its own list are filled in when it answers. Accept an order, then dispatch it with batch numbers and the cold record.</li>
                <li>View as HelixPool staff. Requests shows only what needs a person. Distributors shows proof, end dates, promises and plans. The $20 fee is only an example.</li>
                <li>Open Weekly pool for the shared import orders, which work as before.</li>
              </ol>
              <ul className="list-disc pl-5 space-y-1">
                <li>The screens, prices, taxes, permit checks and packing rules are the same code as the new app.</li>
                <li>The server is simulated. Your changes stay in this browser only.</li>
                <li>No messages, orders or payments are sent.</li>
                <li>Transport costs before the supplier's quote are rough estimates.</li>
                <li>Every live distributor, authorisation, bank account and price is a sample. The two companies marked Not contacted are real, and nobody has spoken to them. Signing in and reading files with AI are left out.</li>
              </ul>
            </div>
          </details>
        </div>
      </section>

      <div key={round} onClickCapture={openSupplierLink}>
        <ErrorBoundary>{view === ADMIN ? <AdminConsoleView /> : view.startsWith('#/quote/') ? <QuoteLinkPage token={view.slice(8)} /> : view.startsWith('#/partner/') ? <PartnerPage token={view.slice(10)} /> : view === '#/join' ? <JoinPage /> : view.startsWith(SUPPLIER) ? <SupplierLinkPage token={view.slice(SUPPLIER.length)} /> : <PooledPayWorkspace />}</ErrorBoundary>
      </div>

      {file && <FileDialog file={file} onClose={() => setFile(null)} />}
    </>
  );
}

function FileDialog({ file, onClose }: { file: OpenFile; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const rows = file.name.endsWith('.csv') ? readCsv(file.text) : null;
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={file.name} className="bg-white rounded-xl w-full max-w-5xl max-h-[85vh] flex flex-col" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between gap-4 p-4 border-b border-slate-200">
          <h2 className="font-bold break-all">{file.name}</h2>
          <button type="button" autoFocus onClick={onClose} className="min-h-11 px-4 text-sm font-semibold border border-slate-300 rounded-lg hover:bg-slate-100">Close</button>
        </div>
        <div className="p-4 overflow-auto text-sm">
          {file.image && <img src={file.image} alt="Receipt" className="max-w-full" />}
          {rows ? (
            <table className="text-left whitespace-nowrap">
              <thead><tr>{rows[0].map((c, i) => <th key={i} className="py-2 pr-5 border-b border-slate-300">{c}</th>)}</tr></thead>
              <tbody>{rows.slice(1).map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className="py-2 pr-5 border-b border-slate-100">{c}</td>)}</tr>)}</tbody>
            </table>
          ) : <p className="whitespace-pre-wrap">{file.text}</p>}
        </div>
      </div>
    </div>
  );
}

function readCsv(text: string): string[][] {
  return text.split('\r\n').map((line) =>
    [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map((m) => (m[1] ?? m[2] ?? '').replaceAll('""', '"')));
}

createRoot(document.getElementById('root')!).render(<Demo />);
