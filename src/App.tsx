import { useEffect, useState } from 'react';
import { AdminConsoleView } from './components/AdminConsoleView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { JoinPage, PartnerPage, QuoteLinkPage } from './components/market/SellerPages';
import { PooledPayWorkspace } from './components/PooledPayWorkspace';
import { SupplierLinkPage } from './components/SupplierLinkPage';

const useHash = () => {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const update = () => setHash(window.location.hash);
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, []);
  return hash;
};

function Page() {
  const hash = useHash();
  if (hash.startsWith('#/ops')) return <AdminConsoleView />;
  if (hash.startsWith('#/supplier/')) return <SupplierLinkPage token={hash.slice('#/supplier/'.length)} />;
  if (hash.startsWith('#/quote/')) return <QuoteLinkPage token={hash.slice('#/quote/'.length)} />;
  if (hash.startsWith('#/partner/')) return <PartnerPage token={hash.slice('#/partner/'.length)} />;
  if (hash.startsWith('#/join')) return <JoinPage />;
  return <PooledPayWorkspace />;
}

export default function App() {
  return (
    <ErrorBoundary>
      <Page />
    </ErrorBoundary>
  );
}
