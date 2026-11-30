import { useMemo, useState, type FormEvent } from 'react';
import {
  ArrowLeftRight,
  Box,
  Calculator,
  CheckCircle2,
  Clock,
  MapPin,
  PackageCheck,
  Scale,
  Truck,
} from 'lucide-react';
import {
  calculateMultiCourierOngkir,
  findDistrictById,
  formatDistrictLabel,
  INDONESIAN_DISTRICTS,
  searchIndonesianDistricts,
  type CourierServiceClass,
  type OngkirServiceQuote,
} from '../utils/ongkirLogic';
import { formatIDR } from '../utils/posLogic';

interface CekOngkirCalculatorProps {
  defaultOriginDistrictId?: string;
  onSelectQuoteForStore?: (quote: OngkirServiceQuote, routeLabel: string) => void;
  actionButtonLabel?: string;
}

const SERVICE_CLASS_LABELS: Record<CourierServiceClass | 'all', string> = {
  all: 'All Services',
  reguler: 'Reguler',
  ekspres: 'Ekspres (1-2d)',
  kargo: 'Kargo / Trucking',
};

export function CekOngkirCalculator({
  defaultOriginDistrictId = 'jkt-sawah-besar',
  onSelectQuoteForStore,
  actionButtonLabel = 'Apply Rate',
}: CekOngkirCalculatorProps) {
  const [originId, setOriginId] = useState(defaultOriginDistrictId);
  const [destinationId, setDestinationId] = useState('bdg-bandung-wetan');
  const [originQuery, setOriginQuery] = useState('');
  const [destinationQuery, setDestinationQuery] = useState('');

  const [weightKgInput, setWeightKgInput] = useState('1');
  const [lengthInput, setLengthInput] = useState('');
  const [widthInput, setWidthInput] = useState('');
  const [heightInput, setHeightInput] = useState('');

  const [serviceFilter, setServiceFilter] = useState<CourierServiceClass | 'all'>('all');
  const [sortBy, setSortBy] = useState<'cheapest' | 'fastest'>('cheapest');
  const [appliedQuoteId, setAppliedQuoteId] = useState<string | null>(null);

  const originMatches = useMemo(() => {
    const list = searchIndonesianDistricts(originQuery);
    const current = findDistrictById(originId);
    return list.some((d) => d.id === current.id) ? list : [current, ...list];
  }, [originQuery, originId]);

  const destinationMatches = useMemo(() => {
    const list = searchIndonesianDistricts(destinationQuery);
    const current = findDistrictById(destinationId);
    return list.some((d) => d.id === current.id) ? list : [current, ...list];
  }, [destinationQuery, destinationId]);

  const parsedWeight = Math.max(0.1, Number.parseFloat(weightKgInput) || 1);
  const parsedL = Number.parseFloat(lengthInput) || 0;
  const parsedW = Number.parseFloat(widthInput) || 0;
  const parsedH = Number.parseFloat(heightInput) || 0;

  const result = useMemo(
    () =>
      calculateMultiCourierOngkir({
        originDistrictId: originId,
        destinationDistrictId: destinationId,
        weightKg: parsedWeight,
        lengthCm: parsedL > 0 ? parsedL : undefined,
        widthCm: parsedW > 0 ? parsedW : undefined,
        heightCm: parsedH > 0 ? parsedH : undefined,
        serviceFilter,
        sortBy,
      }),
    [originId, destinationId, parsedWeight, parsedL, parsedW, parsedH, serviceFilter, sortBy]
  );

  const handleSwapDistricts = () => {
    setOriginId(destinationId);
    setDestinationId(originId);
    setAppliedQuoteId(null);
  };

  const handleQuickResetForm = (e: FormEvent) => {
    e.preventDefault();
    setAppliedQuoteId(null);
  };

  const routeSummaryLabel = `${result.origin.kecamatan} (${result.origin.city}) → ${result.destination.kecamatan} (${result.destination.city})`;

  return (
    <div data-testid="cek-ongkir-calculator" className="space-y-6">
      {/* Input Card — Modeled after pusatpaket.com/cek-ongkir */}
      <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
              <Calculator className="w-4 h-4 text-indigo-600 shrink-0" aria-hidden="true" />
              Multi-Courier Cek Ongkir Calculator
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Compare live shipping tariffs across JNE, J&amp;T Express, J&amp;T Cargo, SiCepat, AnterAja, Lion Parcel, ID Express, and Ninja Xpress by origin/destination kecamatan, actual weight, and volumetric dimensions.
            </p>
          </div>
          <span className="text-xs font-mono tabular-nums text-slate-500 whitespace-nowrap shrink-0">
            {INDONESIAN_DISTRICTS.length} districts · {result.distanceKm} km route
          </span>
        </div>

        <form onSubmit={handleQuickResetForm} className="space-y-4">
          {/* Origin & Destination Kecamatan Row */}
          <div className="grid grid-cols-1 lg:grid-cols-11 gap-3 items-end">
            <div className="lg:col-span-5 space-y-1.5">
              <label
                htmlFor="ongkir-origin-search"
                className="block text-xs font-medium text-slate-700"
              >
                Kecamatan Asal (Origin)
              </label>
              <input
                id="ongkir-origin-search"
                type="text"
                value={originQuery}
                onChange={(e) => setOriginQuery(e.target.value)}
                placeholder="Filter origin kecamatan / city..."
                className="w-full px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-indigo-500"
              />
              <select
                id="ongkir-origin-select"
                aria-label="Select origin kecamatan"
                value={originId}
                onChange={(e) => {
                  setOriginId(e.target.value);
                  setAppliedQuoteId(null);
                }}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
              >
                {originMatches.map((d) => (
                  <option key={d.id} value={d.id}>
                    {formatDistrictLabel(d)}
                  </option>
                ))}
              </select>
            </div>

            <div className="lg:col-span-1 flex justify-center pb-1">
              <button
                type="button"
                onClick={handleSwapDistricts}
                aria-label="Swap origin and destination kecamatan"
                title="Swap origin and destination"
                className="p-2.5 text-slate-600 hover:text-indigo-700 bg-slate-100 hover:bg-indigo-50 border border-slate-200 rounded-lg transition-colors cursor-pointer"
              >
                <ArrowLeftRight className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="lg:col-span-5 space-y-1.5">
              <label
                htmlFor="ongkir-dest-search"
                className="block text-xs font-medium text-slate-700"
              >
                Kecamatan Tujuan (Destination)
              </label>
              <input
                id="ongkir-dest-search"
                type="text"
                value={destinationQuery}
                onChange={(e) => setDestinationQuery(e.target.value)}
                placeholder="Filter destination kecamatan / city..."
                className="w-full px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:bg-white focus:outline-none focus:border-indigo-500"
              />
              <select
                id="ongkir-dest-select"
                aria-label="Select destination kecamatan"
                value={destinationId}
                onChange={(e) => {
                  setDestinationId(e.target.value);
                  setAppliedQuoteId(null);
                }}
                className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
              >
                {destinationMatches.map((d) => (
                  <option key={d.id} value={d.id}>
                    {formatDistrictLabel(d)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Weight (kg) & Optional Volumetric Dimensions (P x L x T cm) */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-200">
            <div>
              <label htmlFor="ongkir-weight" className="block text-xs font-medium text-slate-700 mb-1">
                Berat Paket (kg)
              </label>
              <input
                id="ongkir-weight"
                type="number"
                min="0.1"
                step="0.1"
                inputMode="decimal"
                value={weightKgInput}
                onChange={(e) => setWeightKgInput(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label htmlFor="ongkir-length" className="block text-xs font-medium text-slate-700 mb-1">
                Panjang (cm) — opt
              </label>
              <input
                id="ongkir-length"
                type="number"
                min="0"
                step="1"
                inputMode="numeric"
                placeholder="e.g. 30"
                value={lengthInput}
                onChange={(e) => setLengthInput(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label htmlFor="ongkir-width" className="block text-xs font-medium text-slate-700 mb-1">
                Lebar (cm) — opt
              </label>
              <input
                id="ongkir-width"
                type="number"
                min="0"
                step="1"
                inputMode="numeric"
                placeholder="e.g. 20"
                value={widthInput}
                onChange={(e) => setWidthInput(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label htmlFor="ongkir-height" className="block text-xs font-medium text-slate-700 mb-1">
                Tinggi (cm) — opt
              </label>
              <input
                id="ongkir-height"
                type="number"
                min="0"
                step="1"
                inputMode="numeric"
                placeholder="e.g. 15"
                value={heightInput}
                onChange={(e) => setHeightInput(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-200 rounded-lg focus:outline-none focus:border-indigo-500"
              />
            </div>
          </div>
        </form>

        {/* Weight & Volumetric Diagnostic Strip */}
        <div className="bg-slate-50 border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-700">
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-indigo-600" aria-hidden="true" />
              <strong className="text-slate-900">{routeSummaryLabel}</strong>
            </span>
            <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
              <Scale className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
              Actual: {result.actualWeightKg} kg
            </span>
            <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
              <Box className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
              Volumetric (P×L×T/6000): {result.volumetricWeightStandardKg} kg
            </span>
          </div>
          <span className="font-mono font-semibold text-indigo-700 tabular-nums">
            Billed Weight (Reguler): {result.standardChargeableKg} kg
          </span>
        </div>
      </section>

      {/* Comparison Results Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-col lg:flex-row lg:items-center justify-between gap-3 bg-slate-50/70">
          <div className="flex items-center gap-2">
            <Truck className="w-4 h-4 text-indigo-600 shrink-0" aria-hidden="true" />
            <h3 className="text-sm sm:text-base font-semibold text-slate-900">
              Expedition Tariff Comparison ({result.quotes.length} services)
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Service Class Tabs */}
            <div
              role="group"
              aria-label="Filter expedition service type"
              className="inline-flex items-center gap-1 p-1 bg-white border border-slate-200 rounded-lg"
            >
              {(['all', 'reguler', 'ekspres', 'kargo'] as const).map((cls) => (
                <button
                  key={cls}
                  type="button"
                  onClick={() => setServiceFilter(cls)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    serviceFilter === cls
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {SERVICE_CLASS_LABELS[cls]}
                </button>
              ))}
            </div>

            {/* Sort Selector */}
            <div className="flex items-center gap-1.5">
              <label htmlFor="ongkir-sort-select" className="text-xs text-slate-600">
                Sort:
              </label>
              <select
                id="ongkir-sort-select"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as 'cheapest' | 'fastest')}
                className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-indigo-500"
              >
                <option value="cheapest">Termurah (Lowest Tariff)</option>
                <option value="fastest">Tercepat (Fastest ETA)</option>
              </select>
            </div>
          </div>
        </div>

        <div className="divide-y divide-slate-200" data-testid="ongkir-results-list">
          {result.quotes.map((quote, idx) => {
            const isCheapestFirst = sortBy === 'cheapest' && idx === 0;
            const isApplied = appliedQuoteId === quote.id;
            return (
              <div
                key={quote.id}
                data-testid={`ongkir-quote-${quote.id}`}
                className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                    <span className="font-mono text-xs font-semibold text-indigo-700">
                      {quote.courierName} · {quote.serviceCode}
                    </span>
                    <span className="font-semibold text-slate-900">{quote.serviceName}</span>
                    {isCheapestFirst && (
                      <span className="text-[11px] font-semibold text-emerald-700">
                        · Best Value
                      </span>
                    )}
                    {quote.usedVolumetric && (
                      <span className="text-[11px] font-medium text-amber-700">
                        · Volumetric Applied
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-600">
                    {quote.serviceDescription} · Billed{' '}
                    <span className="font-mono text-slate-800">
                      {quote.chargeableWeightKg} kg
                    </span>{' '}
                    {quote.minChargeableKg > 1 ? `(min ${quote.minChargeableKg} kg) ` : ''}
                    at {formatIDR(quote.ratePerKg)}/kg
                  </p>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0">
                  <div className="text-left sm:text-right">
                    <p className="text-base font-semibold font-mono tabular-nums text-slate-900">
                      {formatIDR(quote.totalFeeIDR)}
                    </p>
                    <p className="text-xs text-slate-500 inline-flex items-center gap-1">
                      <Clock className="w-3 h-3" aria-hidden="true" />
                      ETA {quote.estimatedEtaLabel}
                    </p>
                  </div>

                  {onSelectQuoteForStore && (
                    <button
                      type="button"
                      onClick={() => {
                        onSelectQuoteForStore(quote, routeSummaryLabel);
                        setAppliedQuoteId(quote.id);
                      }}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        isApplied
                          ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                          : 'bg-white text-indigo-700 hover:bg-indigo-50 border-indigo-200'
                      }`}
                    >
                      {isApplied ? (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          Applied
                        </>
                      ) : (
                        <>
                          <PackageCheck className="w-3.5 h-3.5" aria-hidden="true" />
                          {actionButtonLabel}
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
