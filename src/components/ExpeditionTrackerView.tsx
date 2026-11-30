import { useEffect, useState, type FormEvent } from 'react';
import {
  Calculator,
  CheckCircle2,
  ExternalLink,
  Loader2,
  MapPin,
  Package,
  Search,
  Truck,
} from 'lucide-react';
import type { OrderRecord, TrackingResult } from '../types';
import { CekOngkirCalculator } from './CekOngkirCalculator';

interface ExpeditionTrackerViewProps {
  orders: OrderRecord[];
  sessionToken: string | null;
  initialCourier?: string;
  initialAwb?: string;
}

export function ExpeditionTrackerView({
  orders,
  sessionToken,
  initialCourier,
  initialAwb,
}: ExpeditionTrackerViewProps) {
  const [subMode, setSubMode] = useState<'tracking' | 'ongkir'>('tracking');
  const [courier, setCourier] = useState(initialCourier || 'JNE');
  const [waybill, setWaybill] = useState(initialAwb || 'JNE01288491022');
  const [result, setResult] = useState<TrackingResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const runLookup = async (targetCourier: string, targetAwb: string) => {
    const cleanAwb = targetAwb.trim();
    if (!cleanAwb) {
      setError('Enter a valid waybill / resi code.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await fetch(
        `/api/tracking/${encodeURIComponent(targetCourier)}/${encodeURIComponent(cleanAwb)}`,
        {
          headers: sessionToken ? { Authorization: `Bearer ${sessionToken}` } : {},
        }
      );
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not locate shipment.');
      }
      setResult(data as TrackingResult);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tracking lookup failed.');
      setResult(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!sessionToken) return;
    if (initialAwb) {
      setSubMode('tracking');
      setCourier(initialCourier || 'JNE');
      setWaybill(initialAwb);
      void runLookup(initialCourier || 'JNE', initialAwb);
    } else {
      void runLookup('JNE', 'JNE01288491022');
    }
  }, [initialCourier, initialAwb, sessionToken]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runLookup(courier, waybill);
  };

  const physicalOrders = orders.filter((o) => o.requiresShipping && o.waybillNumber);

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900">
            Expedition Tracker &amp; Cek Ongkir
          </h1>
          <p className="mt-1 text-sm text-slate-600 max-w-2xl">
            Check live package locations (Cek Resi) or compare multi-courier delivery rates across Indonesia by origin/destination kecamatan, weight, and package dimensions.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Expedition tool mode"
          className="inline-flex items-center gap-1 p-1 bg-slate-100 border border-slate-200 rounded-lg self-start shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={subMode === 'tracking'}
            onClick={() => setSubMode('tracking')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subMode === 'tracking'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Truck className="w-3.5 h-3.5" aria-hidden="true" />
            Package Tracker (Cek Resi)
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={subMode === 'ongkir'}
            data-testid="tab-cek-ongkir"
            onClick={() => setSubMode('ongkir')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              subMode === 'ongkir'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Calculator className="w-3.5 h-3.5" aria-hidden="true" />
            Cek Ongkir Calculator
          </button>
        </div>
      </div>

      {subMode === 'ongkir' ? (
        <CekOngkirCalculator />
      ) : (
        <>
          {/* Lookup Form */}
          <section className="bg-white border border-slate-200 rounded-xl p-6">
            <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-3">
                <label htmlFor="track-courier" className="block text-xs font-medium text-slate-700 mb-1">
                  Expedition Service
                </label>
                <select
                  id="track-courier"
                  value={courier}
                  onChange={(e) => setCourier(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                >
                  <option value="JNE">JNE Express</option>
                  <option value="JNT">J&amp;T Express</option>
                  <option value="SICEPAT">SiCepat Ekspres</option>
                  <option value="ANTERAJA">AnterAja</option>
                </select>
              </div>
              <div className="sm:col-span-6">
                <label htmlFor="track-awb" className="block text-xs font-medium text-slate-700 mb-1">
                  Waybill / Resi Code
                </label>
                <input
                  id="track-awb"
                  type="text"
                  value={waybill}
                  onChange={(e) => setWaybill(e.target.value)}
                  placeholder="e.g., JNE01288491022"
                  className="w-full px-3.5 py-2.5 text-sm font-mono uppercase border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
                />
              </div>
              <div className="sm:col-span-3">
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  {loading ? (
                    <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Search className="w-4 h-4" aria-hidden="true" />
                  )}
                  Check Location
                </button>
              </div>
            </form>

            {/* Quick-select shipped orders */}
            <div className="mt-4 pt-4 border-t border-slate-200 flex flex-wrap items-center gap-2 text-xs">
              <span className="text-slate-500">Recent shipped waybills:</span>
              {physicalOrders.map((ord) => (
                <button
                  key={`${ord.orderId}-${ord.purchaseCode}`}
                  type="button"
                  onClick={() => {
                    const c = ord.courierCode || 'JNE';
                    const awb = ord.waybillNumber || '';
                    setCourier(c);
                    setWaybill(awb);
                    void runLookup(c, awb);
                  }}
                  className="px-2.5 py-1 font-mono text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
                >
                  {ord.courierCode} · {ord.waybillNumber}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  setCourier('JNT');
                  setWaybill('JP8842109451');
                  void runLookup('JNT', 'JP8842109451');
                }}
                className="px-2.5 py-1 font-mono text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md cursor-pointer"
              >
                JNT · JP8842109451
              </button>
            </div>

            {error && (
              <p className="mt-3 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                {error}
              </p>
            )}
          </section>

          {/* Tracking Result Timeline */}
          {result && (
            <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="p-6 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <p className="text-xs font-mono text-slate-500">
                    {result.courierDisplayName} · Waybill {result.waybillNumber}
                  </p>
                  <h2 className="text-xl font-semibold text-slate-900 mt-1 flex items-center gap-2">
                    <Truck className="w-5 h-5 text-indigo-600 shrink-0" aria-hidden="true" />
                    {result.currentStatus}
                  </h2>
                  <p className="text-xs text-slate-600 mt-1">
                    {result.origin} → {result.destination} · Estimated Delivery: {result.estimatedDelivery}
                  </p>
                </div>

                <a
                  href={result.officialWebUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg whitespace-nowrap shrink-0"
                >
                  Open Official {result.courierDisplayName} Web Page (No App Needed)
                  <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                </a>
              </div>

              <div className="p-6">
                <ol className="space-y-5">
                  {result.checkpoints.map((cp, idx) => (
                    <li key={`${cp.timestamp}-${idx}`} className="flex items-start gap-4">
                      <div className="mt-0.5 shrink-0">
                        {idx === 0 ? (
                          <CheckCircle2 className="w-5 h-5 text-indigo-600" aria-hidden="true" />
                        ) : (
                          <MapPin className="w-5 h-5 text-slate-400" aria-hidden="true" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <p className="text-sm font-semibold text-slate-900">{cp.location}</p>
                          <span className="text-xs font-mono text-slate-500 tabular-nums">
                            {cp.timestamp}
                          </span>
                        </div>
                        <p className="text-xs text-slate-600 mt-1">{cp.description}</p>
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            </section>
          )}

          {!result && !loading && !error && (
            <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
              <Package className="w-8 h-8 text-slate-300 mx-auto mb-2" aria-hidden="true" />
              <p className="text-sm font-medium text-slate-800">Enter a resi code to inspect real-time delivery status</p>
            </div>
          )}
        </>
      )}
    </div>
  );
}
