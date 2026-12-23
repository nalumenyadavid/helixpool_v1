import React, { useEffect, useState } from 'react';
import { LogOut, Network, UserCircle2, X } from 'lucide-react';
import {
  apiService,
  setAuthToken,
  setUnauthorizedHandler,
  type AuthUserDto,
} from '../services/apiService';
import { AuthView } from './pooledpay/AuthView';
import { GroupPurchasingView } from './pooledpay/GroupPurchasingView';
import { RiskDashboardView } from './pooledpay/RiskDashboardView';

type WorkspaceTab = 'dashboard' | 'pools' | 'catalog' | 'suppliers' | 'auth';

const NAV_ITEMS: Array<[Exclude<WorkspaceTab, 'auth'>, string]> = [
  ['dashboard', 'Risk Dashboard'],
  ['pools', 'Buying Pools'],
  ['catalog', 'Product Catalog'],
  ['suppliers', 'Suppliers'],
];

export function PooledPayWorkspace() {
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('dashboard');
  const [user, setUser] = useState<AuthUserDto | null>(null);
  const [showArchitecture, setShowArchitecture] = useState(false);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setAuthToken(null);
      setUser(null);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  const handleAuthenticated = (token: string, nextUser: AuthUserDto) => {
    setAuthToken(token);
    setUser(nextUser);
    setActiveTab('dashboard');
  };

  const handleSignOut = async () => {
    await apiService.auth.logout();
    setAuthToken(null);
    setUser(null);
    setActiveTab('dashboard');
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      <header className="bg-white border-b border-slate-200 px-4 sm:px-6">
        <div className="max-w-7xl mx-auto min-h-[60px] flex flex-wrap items-center justify-between gap-4 py-2">
          <div className="flex items-center gap-6">
            <button
              type="button"
              onClick={() => setActiveTab('dashboard')}
              className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap"
            >
              HelixPool
            </button>

            <nav className="flex flex-wrap items-center gap-1">
              {NAV_ITEMS.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                    activeTab === id
                      ? 'bg-slate-900 text-white'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </nav>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowArchitecture(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg"
            >
              <Network className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Architecture</span>
            </button>

            <a
              href="#/track"
              className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg whitespace-nowrap"
            >
              Track Order
            </a>

            {user ? (
              <div className="flex items-center gap-2 pl-2 border-l border-slate-200">
                <span className="hidden md:inline text-xs font-medium text-slate-800 max-w-[160px] truncate">
                  {user.fullName}
                </span>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 border border-slate-200 rounded-lg hover:bg-slate-200"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Sign out
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setActiveTab('auth')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
              >
                <UserCircle2 className="w-3.5 h-3.5" />
                Sign in
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8">
        {activeTab === 'auth' && (
          <AuthView
            onAuthenticated={handleAuthenticated}
            onCancel={() => setActiveTab('pools')}
          />
        )}

        {activeTab === 'dashboard' && (
          <RiskDashboardView
            user={user}
            onRequireAuth={() => setActiveTab('auth')}
          />
        )}

        {(activeTab === 'pools' || activeTab === 'catalog' || activeTab === 'suppliers') && (
          <GroupPurchasingView
            section={activeTab}
            user={user}
            onRequireAuth={() => setActiveTab('auth')}
          />
        )}
      </main>

      {/* Architecture Reference Modal showing the user's attached diagram */}
      {showArchitecture && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4"
          onClick={() => setShowArchitecture(false)}
        >
          <div
            className="bg-white border border-slate-200 rounded-2xl max-w-4xl w-full max-h-[90vh] overflow-y-auto p-5 sm:p-6 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="font-display text-lg font-bold text-slate-900">
                  System Architecture
                </h2>
                <p className="text-xs text-slate-600">
                  Adapted to React + TypeScript + Express + PostgreSQL (Cloud SQL) with JWT auth,
                  server-side logistic risk scoring, and group purchasing APIs.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowArchitecture(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
                aria-label="Close architecture view"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="space-y-2.5">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="font-bold text-slate-900">User Interface</div>
                  <p className="text-slate-600 mt-1">
                    App router → Sign-in forms (AuthView), Risk &amp; Cashflow Dashboard
                    (RiskDashboardView), and Group Purchasing (Pools, Catalog, Suppliers) calling
                    the centralized <code>apiService.ts</code> client.
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                  <div className="font-bold text-emerald-950">Risk Assessment Engine</div>
                  <p className="text-emerald-900/90 mt-1">
                    <code>POST /api/risk/assess</code> invokes the server-side calibrated logistic
                    classifier (<code>riskEngine.ts</code>), scores 7 financial &amp; channel
                    features, returns probability + recommendations, and saves history to PostgreSQL.
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <div className="font-bold text-slate-900">Group Purchasing APIs</div>
                  <p className="text-slate-600 mt-1">
                    Dedicated REST routes for <code>/api/pools</code>, <code>/api/products</code>,
                    and <code>/api/suppliers</code> backed by Drizzle ORM and relational tables.
                  </p>
                </div>
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
                  <div className="font-bold text-amber-950">Security &amp; Persistence</div>
                  <p className="text-amber-900/90 mt-1">
                    HS256 JWT tokens kept strictly in memory, <code>scrypt</code> password hashing,
                    PostgreSQL user lookup on every protected request, and Cloud SQL storage.
                  </p>
                </div>
              </div>

              <div className="border border-slate-200 rounded-xl overflow-hidden bg-slate-50">
                <img
                  src="/assets/aistudio/ushasipaul20-codeflow2026-quadcore-pooledpay-diagram_425d3b7c.png"
                  alt="PooledPay architecture diagram"
                  className="w-full h-auto object-contain"
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
