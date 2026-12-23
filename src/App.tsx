import { useEffect, useState } from 'react';
import { AdminConsoleView } from './components/AdminConsoleView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ParticipantTrackingView } from './components/ParticipantTrackingView';
import { PooledPayWorkspace } from './components/PooledPayWorkspace';

type RouteMode = 'workspace' | 'track' | 'ops';

function resolveRoute(): RouteMode {
  if (typeof window === 'undefined') return 'workspace';
  const hash = window.location.hash || '';
  if (hash === '#/ops' || hash.startsWith('#/ops/') || hash.startsWith('#/ops?')) {
    return 'ops';
  }
  const params = new URLSearchParams(window.location.search);
  const hasTrackParams = Boolean(params.get('batch') && params.get('token'));
  if (hasTrackParams || hash === '#/track' || hash.startsWith('#/track/')) {
    return 'track';
  }
  return 'workspace';
}

function HelixPoolApp() {
  const [route, setRoute] = useState<RouteMode>(resolveRoute);

  useEffect(() => {
    const onHashChange = () => setRoute(resolveRoute());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  if (route === 'ops') return <AdminConsoleView />;
  if (route === 'track') return <ParticipantTrackingView />;
  return <PooledPayWorkspace />;
}

export default function App() {
  return (
    <ErrorBoundary>
      <HelixPoolApp />
    </ErrorBoundary>
  );
}
