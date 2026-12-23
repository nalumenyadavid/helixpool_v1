import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Plus, Search, Users } from 'lucide-react';
import {
  apiService,
  type AuthUserDto,
  type BuyingPoolDto,
  type CatalogProductDto,
  type PoolMemberDto,
  type SupplierDto,
} from '../../services/apiService';

export type GroupSection = 'pools' | 'catalog' | 'suppliers';

interface GroupPurchasingViewProps {
  section: GroupSection;
  user: AuthUserDto | null;
  onRequireAuth: () => void;
}

const TEMP_LABELS: Record<string, string> = {
  ambient: 'Ambient',
  '4C': '4°C Chilled',
  minus20: '−20°C Frozen',
  minus80: '−80°C Ultra-cold',
  dry_ice: 'Dry Ice',
  unknown: 'Verify Temp',
};

export function GroupPurchasingView({
  section,
  user,
  onRequireAuth,
}: GroupPurchasingViewProps) {
  const [pools, setPools] = useState<BuyingPoolDto[]>([]);
  const [products, setProducts] = useState<CatalogProductDto[]>([]);
  const [suppliers, setSuppliers] = useState<SupplierDto[]>([]);
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState('');
  const [errMsg, setErrMsg] = useState('');

  // Join pool inline state
  const [joinPoolId, setJoinPoolId] = useState<number | null>(null);
  const [joinQty, setJoinQty] = useState('2');
  const [joining, setJoining] = useState(false);
  const [expandedMembersPoolId, setExpandedMembersPoolId] = useState<number | null>(null);
  const [membersByPool, setMembersByPool] = useState<Record<number, PoolMemberDto[]>>({});

  // Create pool form
  const [showCreatePool, setShowCreatePool] = useState(false);
  const [poolProductId, setPoolProductId] = useState('');
  const [poolTitle, setPoolTitle] = useState('');
  const [poolTargetQty, setPoolTargetQty] = useState('10');
  const [poolInitQty, setPoolInitQty] = useState('1');
  const [poolDeadline, setPoolDeadline] = useState(
    new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)
  );
  const [poolNotes, setPoolNotes] = useState('');

  // Product search + create form
  const [productQuery, setProductQuery] = useState('');
  const [showAddProduct, setShowAddProduct] = useState(false);
  const [prodSupplierId, setProdSupplierId] = useState('');
  const [prodSku, setProdSku] = useState('');
  const [prodName, setProdName] = useState('');
  const [prodCategory, setProdCategory] = useState('Oligos & Gene Fragments');
  const [prodTemp, setProdTemp] = useState('ambient');
  const [prodUnitPrice, setProdUnitPrice] = useState('100');
  const [prodBulkPrice, setProdBulkPrice] = useState('78');
  const [prodMinQty, setProdMinQty] = useState('10');
  const [prodUnitLabel, setProdUnitLabel] = useState('kit');
  const [prodDesc, setProdDesc] = useState('');

  // Supplier create form
  const [showAddSupplier, setShowAddSupplier] = useState(false);
  const [supName, setSupName] = useState('');
  const [supRegion, setSupRegion] = useState('US');
  const [supCategory, setSupCategory] = useState('Reagents');
  const [supLeadTime, setSupLeadTime] = useState('7');
  const [supReliability, setSupReliability] = useState('94');
  const [supMinOrder, setSupMinOrder] = useState('250');
  const [supEmail, setSupEmail] = useState('');
  const [supPhone, setSupPhone] = useState('');
  const [supDesc, setSupDesc] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrMsg('');
    try {
      const [poolRes, prodRes, supRes] = await Promise.all([
        apiService.pools.list(),
        apiService.products.list({ q: productQuery }),
        apiService.suppliers.list(),
      ]);
      setPools(poolRes.pools);
      setProducts(prodRes.products);
      setSuppliers(supRes.suppliers);
      if (!poolProductId && prodRes.products[0]) setPoolProductId(String(prodRes.products[0].id));
      if (!prodSupplierId && supRes.suppliers[0]) setProdSupplierId(String(supRes.suppliers[0].id));
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to load group purchasing data.');
    } finally {
      setLoading(false);
    }
  }, [productQuery, poolProductId, prodSupplierId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleJoinPool = async (pool: BuyingPoolDto) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    setErrMsg('');
    setMsg('');
    const qty = Math.max(1, Math.round(Number(joinQty) || 1));
    setJoining(true);
    try {
      const res = await apiService.pools.join(pool.id, qty);
      setMsg(
        `Joined ${pool.poolCode} for ${qty} ${pool.unitLabel}${qty > 1 ? 's' : ''} ($${res.commitment.amountCommittedUsd.toFixed(
          2
        )}). Estimated bulk savings: $${res.savingsUsd.toFixed(2)}.`
      );
      setJoinPoolId(null);
      setJoinQty('2');
      await loadAll();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Could not join pool.');
    } finally {
      setJoining(false);
    }
  };

  const handleToggleMembers = async (poolId: number) => {
    if (!user) {
      onRequireAuth();
      return;
    }
    if (expandedMembersPoolId === poolId) {
      setExpandedMembersPoolId(null);
      return;
    }
    try {
      const res = await apiService.pools.members(poolId);
      setMembersByPool((prev) => ({ ...prev, [poolId]: res.members }));
      setExpandedMembersPoolId(poolId);
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Unable to load pool participants.');
    }
  };

  const handleCreatePool = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    setErrMsg('');
    setMsg('');
    try {
      await apiService.pools.create({
        productId: Number(poolProductId),
        title: poolTitle.trim(),
        targetQty: Number(poolTargetQty) || 10,
        initialCommitQty: Number(poolInitQty) || 0,
        deadlineDate: poolDeadline,
        notes: poolNotes.trim(),
      });
      setShowCreatePool(false);
      setPoolTitle('');
      setPoolNotes('');
      setMsg('New buying pool launched and saved.');
      await loadAll();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Could not create buying pool.');
    }
  };

  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    setErrMsg('');
    setMsg('');
    try {
      await apiService.products.create({
        supplierId: Number(prodSupplierId),
        sku: prodSku.trim(),
        name: prodName.trim(),
        category: prodCategory.trim(),
        description: prodDesc.trim(),
        temperatureRegime: prodTemp,
        unitPriceUsd: Number(prodUnitPrice),
        bulkPriceUsd: Number(prodBulkPrice),
        minPoolQty: Number(prodMinQty) || 10,
        unitLabel: prodUnitLabel.trim() || 'unit',
      });
      setShowAddProduct(false);
      setProdSku('');
      setProdName('');
      setProdDesc('');
      setMsg('Product added to catalog.');
      await loadAll();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Could not add product.');
    }
  };

  const handleCreateSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    setErrMsg('');
    setMsg('');
    try {
      await apiService.suppliers.create({
        name: supName.trim(),
        region: supRegion,
        category: supCategory.trim(),
        leadTimeDays: Number(supLeadTime) || 7,
        reliabilityScore: Number(supReliability) || 94,
        minOrderUsd: Number(supMinOrder) || 200,
        contactEmail: supEmail.trim(),
        contactPhone: supPhone.trim(),
        description: supDesc.trim(),
      });
      setShowAddSupplier(false);
      setSupName('');
      setSupEmail('');
      setSupPhone('');
      setSupDesc('');
      setMsg('Supplier profile added.');
      await loadAll();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Could not add supplier.');
    }
  };

  return (
    <div className="space-y-5">
      {errMsg && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs font-medium text-red-900">
          {errMsg}
        </div>
      )}
      {msg && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-medium text-emerald-900">
          {msg}
        </div>
      )}

      {/* ==================== 1. BUYING POOLS ==================== */}
      {section === 'pools' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1">
              <h1 className="font-display text-2xl font-bold text-slate-900">Buying Pools</h1>
              <p className="text-sm text-slate-600">
                Combine order volume across labs and merchants to unlock supplier bulk tiers and
                share international shipping costs.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                if (!user) return onRequireAuth();
                setShowCreatePool((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800"
            >
              <Plus className="w-4 h-4" />
              Start a Pool
            </button>
          </div>

          {showCreatePool && (
            <form
              onSubmit={handleCreatePool}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs"
            >
              <h2 className="font-display text-sm font-bold text-slate-900">Launch New Pool</h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Catalog product *</label>
                  <select
                    value={poolProductId}
                    onChange={(e) => {
                      setPoolProductId(e.target.value);
                      const matched = products.find((p) => String(p.id) === e.target.value);
                      if (matched) setPoolTargetQty(String(matched.minPoolQty));
                    }}
                    required
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} (${p.bulkPriceUsd} bulk)
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Pool title *</label>
                  <input
                    type="text"
                    required
                    value={poolTitle}
                    onChange={(e) => setPoolTitle(e.target.value)}
                    placeholder="Kampala March Reagent Pool"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Target deadline</label>
                  <input
                    type="date"
                    required
                    value={poolDeadline}
                    onChange={(e) => setPoolDeadline(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Target qty</label>
                  <input
                    type="number"
                    min={2}
                    value={poolTargetQty}
                    onChange={(e) => setPoolTargetQty(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    Your opening qty
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={poolInitQty}
                    onChange={(e) => setPoolInitQty(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Notes</label>
                  <input
                    type="text"
                    value={poolNotes}
                    onChange={(e) => setPoolNotes(e.target.value)}
                    placeholder="Dispatch / cold-chain note..."
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowCreatePool(false)}
                  className="px-3 py-1.5 font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800"
                >
                  Create Pool
                </button>
              </div>
            </form>
          )}

          {loading && pools.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-6 text-sm text-slate-500">
              Loading pools...
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {pools.map((pool) => {
                const isJoinOpen = joinPoolId === pool.id;
                const isFunded = pool.status === 'funded' || pool.status === 'fulfilled';
                const members = membersByPool[pool.id] || [];
                const canJoin = pool.status === 'open' || pool.status === 'funded';

                return (
                  <article
                    key={pool.id}
                    className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-0.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-500">
                            <span>{pool.poolCode}</span>
                            {pool.isDemo && <span className="text-amber-800 font-semibold">DEMO</span>}
                            <span>·</span>
                            <span>{TEMP_LABELS[pool.temperatureRegime] || pool.temperatureRegime}</span>
                          </div>
                          <h2 className="font-display text-base font-bold text-slate-900">
                            {pool.title}
                          </h2>
                          <p className="text-xs text-slate-600">{pool.supplierName}</p>
                        </div>
                        <span
                          className={`text-xs font-semibold shrink-0 ${
                            isFunded ? 'text-emerald-800' : 'text-slate-700'
                          }`}
                        >
                          {pool.status.toUpperCase()}
                        </span>
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                          <span className="text-slate-700">
                            {pool.currentQty} / {pool.targetQty} {pool.unitLabel}s committed
                          </span>
                          <span className="font-semibold text-slate-900">{pool.progressPct}%</span>
                        </div>
                        <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              isFunded ? 'bg-emerald-600' : 'bg-slate-900'
                            }`}
                            style={{ width: `${pool.progressPct}%` }}
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2 text-xs pt-1 tabular-nums">
                        <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                          <div className="text-slate-500">Bulk rate</div>
                          <div className="font-mono font-bold text-slate-900">
                            ${pool.bulkPriceUsd.toFixed(2)}
                          </div>
                        </div>
                        <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                          <div className="text-slate-500">Savings</div>
                          <div className="font-mono font-bold text-emerald-800">
                            −{pool.savingsPct.toFixed(0)}%
                          </div>
                        </div>
                        <div className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                          <div className="text-slate-500">Deadline</div>
                          <div className="font-mono font-semibold text-slate-800">
                            {pool.deadlineDate}
                          </div>
                        </div>
                      </div>

                      {pool.notes && <p className="text-xs text-slate-600">{pool.notes}</p>}

                      {pool.joinedByMe && (
                        <p className="text-xs font-medium text-emerald-800">
                          You have committed {pool.myCommittedQty} {pool.unitLabel}
                          {pool.myCommittedQty > 1 ? 's' : ''} in this pool.
                        </p>
                      )}
                    </div>

                    <div className="space-y-2.5 pt-3 border-t border-slate-100">
                      {isJoinOpen ? (
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <input
                            type="number"
                            min={1}
                            value={joinQty}
                            onChange={(e) => setJoinQty(e.target.value)}
                            className="w-20 px-2.5 py-1.5 border border-slate-300 rounded-lg font-mono"
                            aria-label="Quantity to commit"
                          />
                          <span className="font-mono text-slate-600 tabular-nums">
                            = ${(Math.max(1, Number(joinQty) || 1) * pool.bulkPriceUsd).toFixed(2)}
                          </span>
                          <div className="ml-auto flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setJoinPoolId(null)}
                              className="px-2.5 py-1.5 text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              disabled={joining}
                              onClick={() => void handleJoinPool(pool)}
                              className="px-3 py-1.5 font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-50"
                            >
                              {joining ? 'Joining...' : 'Confirm'}
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => void handleToggleMembers(pool.id)}
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
                          >
                            <Users className="w-3.5 h-3.5" />
                            Members ({pool.memberCount})
                          </button>

                          {canJoin && (
                            <button
                              type="button"
                              onClick={() => {
                                if (!user) return onRequireAuth();
                                setJoinPoolId(pool.id);
                              }}
                              className="px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800"
                            >
                              Join Pool
                            </button>
                          )}
                        </div>
                      )}

                      {expandedMembersPoolId === pool.id && (
                        <div className="pt-2 border-t border-slate-100 space-y-1 text-xs">
                          {members.length === 0 ? (
                            <div className="text-slate-500">
                              No member pledges recorded yet (demo baseline shown).
                            </div>
                          ) : (
                            members.map((m) => (
                              <div
                                key={m.id}
                                className="flex items-center justify-between text-slate-700 font-mono tabular-nums"
                              >
                                <span className="font-sans">
                                  {m.businessName}
                                  {m.isMe ? ' (you)' : ''}
                                </span>
                                <span>
                                  {m.qtyCommitted} × · ${m.amountCommittedUsd.toFixed(2)}
                                </span>
                              </div>
                            ))
                          )}
                        </div>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ==================== 2. PRODUCT CATALOG ==================== */}
      {section === 'catalog' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1">
              <h1 className="font-display text-2xl font-bold text-slate-900">Product Catalog</h1>
              <p className="text-sm text-slate-600">
                Compare solo unit prices against bulk pool rates and launch a buying pool directly.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                if (!user) return onRequireAuth();
                setShowAddProduct((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800"
            >
              <Plus className="w-4 h-4" />
              Add Product
            </button>
          </div>

          {showAddProduct && (
            <form
              onSubmit={handleCreateProduct}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs"
            >
              <h2 className="font-display text-sm font-bold text-slate-900">New Catalog Product</h2>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Supplier *</label>
                  <select
                    value={prodSupplierId}
                    onChange={(e) => setProdSupplierId(e.target.value)}
                    required
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">SKU *</label>
                  <input
                    type="text"
                    required
                    value={prodSku}
                    onChange={(e) => setProdSku(e.target.value)}
                    placeholder="IDT-MOD-01"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">Product name *</label>
                  <input
                    type="text"
                    required
                    value={prodName}
                    onChange={(e) => setProdName(e.target.value)}
                    placeholder="Dual-HPLC Primer Set"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Unit price ($)</label>
                  <input
                    type="number"
                    min={1}
                    step="0.01"
                    required
                    value={prodUnitPrice}
                    onChange={(e) => setProdUnitPrice(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Bulk price ($)</label>
                  <input
                    type="number"
                    min={1}
                    step="0.01"
                    required
                    value={prodBulkPrice}
                    onChange={(e) => setProdBulkPrice(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Min pool qty</label>
                  <input
                    type="number"
                    min={2}
                    value={prodMinQty}
                    onChange={(e) => setProdMinQty(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Temperature</label>
                  <select
                    value={prodTemp}
                    onChange={(e) => setProdTemp(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="ambient">Ambient</option>
                    <option value="4C">4°C Chilled</option>
                    <option value="minus20">−20°C Frozen</option>
                    <option value="minus80">−80°C Ultra-cold</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Unit label</label>
                  <input
                    type="text"
                    value={prodUnitLabel}
                    onChange={(e) => setProdUnitLabel(e.target.value)}
                    placeholder="kit / pair / tube"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Category</label>
                  <input
                    type="text"
                    value={prodCategory}
                    onChange={(e) => setProdCategory(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 mb-1">Description</label>
                  <input
                    type="text"
                    value={prodDesc}
                    onChange={(e) => setProdDesc(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddProduct(false)}
                  className="px-3 py-1.5 font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800"
                >
                  Save Product
                </button>
              </div>
            </form>
          )}

          <div className="bg-white border border-slate-200 rounded-xl p-3 flex items-center gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={productQuery}
                onChange={(e) => setProductQuery(e.target.value)}
                placeholder="Search SKU, product, supplier..."
                className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
            </div>
            <span className="text-xs text-slate-500 font-mono tabular-nums">
              {products.length} items
            </span>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <th className="py-2.5 px-4 font-semibold">Product</th>
                    <th className="py-2.5 px-4 font-semibold">Supplier</th>
                    <th className="py-2.5 px-4 font-semibold">Temp</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Solo Price</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Bulk Price</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Savings</th>
                    <th className="py-2.5 px-4 font-semibold text-right">Min Pool</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 tabular-nums">
                  {products.map((p) => (
                    <tr key={p.id} className="hover:bg-slate-50">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">
                          {p.name}
                          {p.isDemo && (
                            <span className="ml-1.5 text-[10px] font-bold text-amber-800">DEMO</span>
                          )}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">{p.sku}</div>
                      </td>
                      <td className="py-3 px-4 text-slate-700">{p.supplierName}</td>
                      <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                        {TEMP_LABELS[p.temperatureRegime] || p.temperatureRegime}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-slate-500 line-through">
                        ${p.unitPriceUsd.toFixed(2)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold text-slate-900">
                        ${p.bulkPriceUsd.toFixed(2)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-semibold text-emerald-800">
                        −{p.savingsPct.toFixed(0)}%
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-slate-700">
                        {p.minPoolQty} {p.unitLabel}s
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ==================== 3. SUPPLIERS ==================== */}
      {section === 'suppliers' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="space-y-1">
              <h1 className="font-display text-2xl font-bold text-slate-900">Suppliers</h1>
              <p className="text-sm text-slate-600">
                Vetted reagent and consumable vendors feeding group purchasing pools.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                if (!user) return onRequireAuth();
                setShowAddSupplier((v) => !v);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800"
            >
              <Plus className="w-4 h-4" />
              Add Supplier
            </button>
          </div>

          {showAddSupplier && (
            <form
              onSubmit={handleCreateSupplier}
              className="bg-white border border-slate-200 rounded-xl p-5 space-y-3 text-xs"
            >
              <h2 className="font-display text-sm font-bold text-slate-900">
                New Supplier Profile
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Supplier name *</label>
                  <input
                    type="text"
                    required
                    value={supName}
                    onChange={(e) => setSupName(e.target.value)}
                    placeholder="Qiagen GmbH"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Region</label>
                  <select
                    value={supRegion}
                    onChange={(e) => setSupRegion(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="US">US</option>
                    <option value="EU">EU</option>
                    <option value="UK">UK</option>
                    <option value="Asia">Asia</option>
                    <option value="East Africa">East Africa</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Category</label>
                  <input
                    type="text"
                    value={supCategory}
                    onChange={(e) => setSupCategory(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Lead time (days)</label>
                  <input
                    type="number"
                    min={1}
                    value={supLeadTime}
                    onChange={(e) => setSupLeadTime(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Reliability (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="0.1"
                    value={supReliability}
                    onChange={(e) => setSupReliability(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Min order (USD)</label>
                  <input
                    type="number"
                    min={0}
                    value={supMinOrder}
                    onChange={(e) => setSupMinOrder(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Contact email</label>
                  <input
                    type="email"
                    value={supEmail}
                    onChange={(e) => setSupEmail(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Phone</label>
                  <input
                    type="text"
                    value={supPhone}
                    onChange={(e) => setSupPhone(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">Notes</label>
                  <input
                    type="text"
                    value={supDesc}
                    onChange={(e) => setSupDesc(e.target.value)}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowAddSupplier(false)}
                  className="px-3 py-1.5 font-medium text-slate-700 bg-slate-100 rounded-lg hover:bg-slate-200"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800"
                >
                  Save Supplier
                </button>
              </div>
            </form>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {suppliers.map((sup) => (
              <article
                key={sup.id}
                className="bg-white border border-slate-200 rounded-xl p-5 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="font-display text-sm font-bold text-slate-900">{sup.name}</h2>
                    <div className="text-xs text-slate-500">
                      {sup.region} · {sup.category}
                      {sup.isDemo ? ' · DEMO' : ''}
                    </div>
                  </div>
                  {sup.verified && (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-800 shrink-0">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Verified
                    </span>
                  )}
                </div>
                {sup.description && <p className="text-xs text-slate-600">{sup.description}</p>}
                <dl className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100 text-xs tabular-nums">
                  <div>
                    <dt className="text-slate-500">Lead time</dt>
                    <dd className="font-mono font-semibold text-slate-900">{sup.leadTimeDays}d</dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Reliability</dt>
                    <dd className="font-mono font-semibold text-emerald-800">
                      {sup.reliabilityScore.toFixed(1)}%
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Catalog</dt>
                    <dd className="font-mono font-semibold text-slate-900">
                      {sup.productCount} SKUs
                    </dd>
                  </div>
                </dl>
              </article>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
