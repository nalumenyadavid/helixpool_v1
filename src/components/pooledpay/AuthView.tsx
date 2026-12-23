import React, { useState } from 'react';
import { ArrowRight, ShieldCheck } from 'lucide-react';
import { apiService, type AuthUserDto } from '../../services/apiService';

interface AuthViewProps {
  initialMode?: 'login' | 'register';
  onAuthenticated: (token: string, user: AuthUserDto) => void;
  onCancel?: () => void;
}

export function AuthView({
  initialMode = 'login',
  onAuthenticated,
  onCancel,
}: AuthViewProps) {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [institutionType, setInstitutionType] = useState('research_lab');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<'merchant' | 'buyer'>('merchant');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setSubmitting(true);

    try {
      if (mode === 'login') {
        const res = await apiService.auth.login({ email, password });
        onAuthenticated(res.token, res.user);
      } else {
        const res = await apiService.auth.register({
          email,
          password,
          fullName,
          businessName,
          institutionType,
          phone,
          role,
        });
        onAuthenticated(res.token, res.user);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to authenticate right now.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-md mx-auto py-8 px-4">
      <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-7 space-y-6">
        <div className="space-y-1.5">
          <div className="inline-flex items-center gap-2 text-xs font-mono text-emerald-800">
            <ShieldCheck className="w-4 h-4" />
            JWT-Protected Account
          </div>
          <h1 className="font-display text-2xl font-bold text-slate-900">
            {mode === 'login' ? 'Sign in to HelixPool' : 'Create your merchant account'}
          </h1>
          <p className="text-sm text-slate-600">
            {mode === 'login'
              ? 'Access cashflow risk scoring, join bulk buying pools, and manage suppliers.'
              : 'Join group buying pools and run instant cashflow risk checks for your lab or business.'}
          </p>
        </div>

        <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl text-xs font-semibold">
          <button
            type="button"
            onClick={() => {
              setMode('login');
              setErrorMsg('');
            }}
            className={`py-2 rounded-lg transition-colors ${
              mode === 'login'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('register');
              setErrorMsg('');
            }}
            className={`py-2 rounded-lg transition-colors ${
              mode === 'register'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Create account
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 text-sm">
          {mode === 'register' && (
            <>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Full name *</label>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Dr. David Mukasa"
                  className="w-full min-h-[42px] px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Lab or business name *
                </label>
                <input
                  type="text"
                  required
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  placeholder="Makerere Molecular Diagnostics"
                  className="w-full min-h-[42px] px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Account type
                  </label>
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value as 'merchant' | 'buyer')}
                    className="w-full min-h-[42px] px-2.5 py-2 border border-slate-300 rounded-lg bg-white text-xs"
                  >
                    <option value="merchant">Merchant / Supplier</option>
                    <option value="buyer">Lab / Group Buyer</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Organization
                  </label>
                  <select
                    value={institutionType}
                    onChange={(e) => setInstitutionType(e.target.value)}
                    className="w-full min-h-[42px] px-2.5 py-2 border border-slate-300 rounded-lg bg-white text-xs"
                  >
                    <option value="research_lab">Research Lab</option>
                    <option value="diagnostic_clinic">Diagnostic Clinic</option>
                    <option value="university">University</option>
                    <option value="distributor">Distributor / SME</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  WhatsApp / phone
                </label>
                <input
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+256 772 123 456"
                  className="w-full min-h-[42px] px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
                />
              </div>
            </>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Email address *</label>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@organization.org"
              className="w-full min-h-[42px] px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">
              Password * {mode === 'register' && <span className="text-slate-500">(min 8 chars)</span>}
            </label>
            <input
              type="password"
              required
              minLength={mode === 'register' ? 8 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === 'register' ? 'Create a strong password' : 'Enter password'}
              className="w-full min-h-[42px] px-3 py-2 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
            />
          </div>

          {errorMsg && (
            <p className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg p-2.5">
              {errorMsg}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[44px] px-4 py-2.5 inline-flex items-center justify-center gap-2 text-sm font-semibold text-white bg-slate-900 rounded-xl hover:bg-slate-800 disabled:opacity-50 transition-colors"
          >
            {submitting
              ? mode === 'login'
                ? 'Signing in...'
                : 'Creating account...'
              : mode === 'login'
              ? 'Sign in'
              : 'Create account & continue'}
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>

        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="w-full text-xs font-medium text-slate-600 hover:text-slate-900 underline underline-offset-4"
          >
            Continue browsing pools and catalog
          </button>
        )}
      </div>
    </div>
  );
}
