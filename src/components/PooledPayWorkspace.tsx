import { useCallback, useEffect, useState } from 'react';
import { apiService, type AuthUserDto, type DraftLine, type PoolListing } from '../services/apiService';
import { newDraft, type QuoteDraft } from '../services/marketApi';
import { GetQuotes } from './market/GetQuotes';
import { Marketplace } from './market/Marketplace';
import { MyRequests } from './market/MyRequests';
import { AccountView } from './pooledpay/AccountView';
import { AuthView } from './pooledpay/AuthView';
import { HelpView } from './pooledpay/HelpView';
import { MyOrdersView } from './pooledpay/MyOrdersView';
import { OrderView, SAVED as BASKET } from './pooledpay/OrderView';
import { Notice, primaryClass, secondaryClass } from './ui';

type Tab = 'market' | 'quotes' | 'requests' | 'order' | 'orders' | 'help' | 'account' | 'signin';
const NAV: Array<[Tab, string]> = [['market', 'Marketplace'], ['quotes', 'My list'], ['requests', 'My requests'], ['order', 'Weekly pool'], ['help', 'Help']];

// The list survives a refresh or a lost connection. It holds products only, no personal details.
// Sequences are taken out at sign-out, because lab computers are often shared.
const SAVED = 'helixpool-quote-list';
function savedList(): QuoteDraft[] {
  try {
    const saved = JSON.parse(localStorage.getItem(SAVED) ?? '[]') as QuoteDraft[];
    return Array.isArray(saved) ? saved.filter((l) => typeof l?.productName === 'string').map((l) => newDraft(l)) : [];
  } catch {
    return [];
  }
}

export function PooledPayWorkspace() {
  const [tab, setTab] = useState<Tab>('market');
  const [returnTo, setReturnTo] = useState<Tab>('market');
  const [list, setList] = useState<QuoteDraft[]>(savedList);
  const [incoming, setIncoming] = useState<DraftLine[]>([]);
  const [note, setNote] = useState('');
  useEffect(() => { try { localStorage.setItem(SAVED, JSON.stringify(list)); } catch { /* still works, just not remembered */ } }, [list]);
  // Undefined until we know whether someone is still signed in from last time.
  const [user, setUser] = useState<AuthUserDto | null | undefined>(undefined);
  const [listing, setListing] = useState<PoolListing | null>(null);
  const [error, setError] = useState('');

  const loadListing = useCallback(async () => {
    try {
      setListing(await apiService.pools.list());
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We could not load this page.');
    }
  }, []);
  useEffect(() => {
    void loadListing();
    apiService.auth.me().then((r) => setUser(r.user), () => setUser(null));
    const timer = setInterval(() => void loadListing(), 60_000);
    return () => clearInterval(timer);
  }, [loadListing]);

  const go = (next: Tab) => {
    setTab(next);
    setNote('');
    window.scrollTo({ top: 0 });
  };
  const signIn = () => {
    setReturnTo(tab === 'signin' ? 'market' : tab);
    go('signin');
  };
  const signOut = async () => {
    await apiService.auth.logout().catch(() => undefined);
    setUser(null);
    setList((old) => old.filter((l) => !l.seq?.seqs.length));
    try {
      const basket = JSON.parse(localStorage.getItem(BASKET) ?? '[]') as DraftLine[];
      localStorage.setItem(BASKET, JSON.stringify(basket.filter((l) => !l.seq?.seqs.length)));
    } catch { /* nothing was saved */ }
    setIncoming([]);
    go('market');
  };

  const filled = list.filter((l) => l.productName.trim()).length;
  const toPool = (lines: DraftLine[]) => { setIncoming(lines); go('order'); };
  const at = tab === 'orders' ? 'order' : tab;
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <header className="bg-white border-b border-slate-200 px-4 sm:px-6">
        <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-x-4">
          <button type="button" onClick={() => go('market')} className="min-h-14 font-display text-lg font-bold tracking-tight">HelixPool</button>
          <nav aria-label="Main" className="flex order-3 sm:order-none w-full sm:w-auto sm:mr-auto max-sm:border-t border-slate-100">
            {NAV.map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-current={at === id ? 'page' : undefined}
                onClick={() => go(id)}
                className={`flex-1 sm:flex-none min-h-12 px-1 sm:px-3 whitespace-nowrap text-[13px] sm:text-sm ${id === 'help' ? 'max-sm:hidden' : ''} font-semibold border-b-2 ${at === id ? 'border-emerald-700 text-slate-950' : 'border-transparent text-slate-600 hover:text-slate-950'}`}
              >
                {label}{id === 'quotes' && filled > 0 && ` (${filled})`}
              </button>
            ))}
          </nav>
          {user ? (
            <button type="button" onClick={() => go('account')} className="min-h-11 px-2 text-sm font-medium underline underline-offset-4 max-w-[45vw] truncate">{user.fullName}</button>
          ) : user === null && (
            <button type="button" onClick={signIn} className={primaryClass}>Sign in</button>
          )}
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-5">
        {error && <Notice kind="error">{error} <button type="button" className="min-h-11 px-2 font-semibold underline" onClick={() => void loadListing()}>Try again</button></Notice>}
        {user && !user.contactVerified && tab !== 'account' && tab !== 'signin' && (
          <Notice kind="warn">
            Confirm your email or phone so we can send your requests and quotes.{' '}
            <button type="button" className="min-h-11 px-1 font-semibold underline underline-offset-4" onClick={() => go('account')}>Confirm now</button>
          </Notice>
        )}
        <div hidden={tab !== 'market'}><Marketplace list={list} setList={setList} onList={() => go('quotes')} /></div>
        <div hidden={tab !== 'quotes'}>
          <GetQuotes listing={listing} list={list} setList={setList} user={user ?? null} onPool={toPool} onSignIn={signIn} onSent={(message) => { go('requests'); setNote(message); }} onAccount={() => go('account')} />
        </div>
        {tab === 'requests' && <MyRequests user={user ?? null} note={note} onSignIn={signIn} onStart={() => go('market')} onAgain={(again) => { setList(again); go('quotes'); }} onPool={toPool} />}
        {at === 'order' && (
          <div className="flex gap-2" role="group" aria-label="Weekly pool">
            {([['order', 'This week'], ['orders', 'My pool orders']] as const).map(([id, label]) => <button key={id} type="button" aria-pressed={tab === id} onClick={() => go(id)} className={tab === id ? `${secondaryClass} border-emerald-700 ring-1 ring-emerald-700` : secondaryClass}>{label}</button>)}
          </div>
        )}
        {/* The basket stays open behind the sign-in form, so nothing typed is lost. */}
        <div hidden={tab !== 'order'}>
          {listing ? <OrderView incoming={incoming} listing={listing} user={user ?? null} onSignIn={signIn} onOrdered={() => { void loadListing(); go('orders'); }} onUser={setUser} /> : !error && <p className="text-sm text-slate-600">Loading...</p>}
        </div>
        {tab === 'orders' && <MyOrdersView user={user ?? null} config={listing?.config ?? null} onSignIn={signIn} onStart={() => go('order')} />}
        {tab === 'help' && <HelpView listing={listing} />}
        {tab === 'account' && user && <AccountView user={user} onUser={setUser} onSignOut={() => void signOut()} />}
        {tab === 'signin' && <AuthView onHelp={() => go('help')} onAuthenticated={(next) => { setUser(next); go(returnTo); }} />}
      </main>

      <footer className="border-t border-slate-200 bg-white px-4 sm:px-6 py-4 text-sm text-slate-600">
        <div className="max-w-5xl mx-auto flex flex-wrap items-center gap-x-6 gap-y-1">
          <span>{listing?.config.company.name || 'HelixPool'}</span>
          {listing?.config.company.phone && <span>{listing.config.company.contactName ? `${listing.config.company.contactName}, ` : ''}{listing.config.company.phone}</span>}
          {listing?.config.company.email && <span>{listing.config.company.email}</span>}
          <button type="button" onClick={() => go('help')} className="min-h-11 underline underline-offset-4">Help, terms and privacy</button>
        </div>
      </footer>
    </div>
  );
}
