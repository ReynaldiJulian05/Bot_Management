export type CourierCode =
  | 'JNE'
  | 'JNT'
  | 'JNT_CARGO'
  | 'SICEPAT'
  | 'ANTERAJA'
  | 'LION'
  | 'IDEXPRESS'
  | 'NINJA';

export type CourierServiceClass = 'reguler' | 'ekspres' | 'kargo';

export interface IndonesianDistrict {
  id: string;
  kecamatan: string;
  city: string;
  province: string;
  islandGroup: 'java' | 'sumatra' | 'bali_nt' | 'kalimantan' | 'sulawesi' | 'eastern';
  lat: number;
  lon: number;
  postalPrefix: string;
}

export interface OngkirQuoteInput {
  originDistrictId: string;
  destinationDistrictId: string;
  weightKg: number;
  lengthCm?: number;
  widthCm?: number;
  heightCm?: number;
  serviceFilter?: CourierServiceClass | 'all';
  sortBy?: 'cheapest' | 'fastest';
}

export interface OngkirServiceQuote {
  id: string;
  courierCode: CourierCode;
  courierName: string;
  serviceCode: string;
  serviceName: string;
  serviceClass: CourierServiceClass;
  serviceDescription: string;
  actualWeightKg: number;
  volumetricWeightKg: number;
  volumetricDivisor: number;
  chargeableWeightKg: number;
  minChargeableKg: number;
  ratePerKg: number;
  totalFeeIDR: number;
  estimatedDaysMin: number;
  estimatedDaysMax: number;
  estimatedEtaLabel: string;
  usedVolumetric: boolean;
}

export interface OngkirCalculationResult {
  origin: IndonesianDistrict;
  destination: IndonesianDistrict;
  distanceKm: number;
  actualWeightKg: number;
  dimensionsCm: { length: number; width: number; height: number } | null;
  volumetricWeightStandardKg: number; // (P x L x T) / 6000
  volumetricWeightCargoKg: number; // (P x L x T) / 4000
  standardChargeableKg: number;
  quotes: OngkirServiceQuote[];
}

export const INDONESIAN_DISTRICTS: IndonesianDistrict[] = [
  {
    id: 'jkt-sawah-besar',
    kecamatan: 'Sawah Besar',
    city: 'Jakarta Pusat',
    province: 'DKI Jakarta',
    islandGroup: 'java',
    lat: -6.1508,
    lon: 106.8326,
    postalPrefix: '107',
  },
  {
    id: 'jkt-kebayoran-baru',
    kecamatan: 'Kebayoran Baru',
    city: 'Jakarta Selatan',
    province: 'DKI Jakarta',
    islandGroup: 'java',
    lat: -6.2442,
    lon: 106.7989,
    postalPrefix: '121',
  },
  {
    id: 'jkt-kelapa-gading',
    kecamatan: 'Kelapa Gading',
    city: 'Jakarta Utara',
    province: 'DKI Jakarta',
    islandGroup: 'java',
    lat: -6.1618,
    lon: 106.9056,
    postalPrefix: '142',
  },
  {
    id: 'tangerang-serpong',
    kecamatan: 'Serpong',
    city: 'Kota Tangerang Selatan',
    province: 'Banten',
    islandGroup: 'java',
    lat: -6.3025,
    lon: 106.6665,
    postalPrefix: '153',
  },
  {
    id: 'bekasi-selatan',
    kecamatan: 'Bekasi Selatan',
    city: 'Kota Bekasi',
    province: 'Jawa Barat',
    islandGroup: 'java',
    lat: -6.2564,
    lon: 106.9854,
    postalPrefix: '171',
  },
  {
    id: 'bogor-tengah',
    kecamatan: 'Bogor Tengah',
    city: 'Kota Bogor',
    province: 'Jawa Barat',
    islandGroup: 'java',
    lat: -6.5971,
    lon: 106.7996,
    postalPrefix: '161',
  },
  {
    id: 'depok-beji',
    kecamatan: 'Beji',
    city: 'Kota Depok',
    province: 'Jawa Barat',
    islandGroup: 'java',
    lat: -6.3739,
    lon: 106.8245,
    postalPrefix: '164',
  },
  {
    id: 'bdg-bandung-wetan',
    kecamatan: 'Bandung Wetan',
    city: 'Kota Bandung',
    province: 'Jawa Barat',
    islandGroup: 'java',
    lat: -6.9024,
    lon: 107.6188,
    postalPrefix: '401',
  },
  {
    id: 'smg-semarang-tengah',
    kecamatan: 'Semarang Tengah',
    city: 'Kota Semarang',
    province: 'Jawa Tengah',
    islandGroup: 'java',
    lat: -6.9825,
    lon: 110.4203,
    postalPrefix: '501',
  },
  {
    id: 'yk-depok-sleman',
    kecamatan: 'Depok',
    city: 'Kabupaten Sleman (Yogyakarta)',
    province: 'DI Yogyakarta',
    islandGroup: 'java',
    lat: -7.7681,
    lon: 110.4083,
    postalPrefix: '552',
  },
  {
    id: 'sby-gubeng',
    kecamatan: 'Gubeng',
    city: 'Kota Surabaya',
    province: 'Jawa Timur',
    islandGroup: 'java',
    lat: -7.2747,
    lon: 112.7521,
    postalPrefix: '602',
  },
  {
    id: 'mlg-klojen',
    kecamatan: 'Klojen',
    city: 'Kota Malang',
    province: 'Jawa Timur',
    islandGroup: 'java',
    lat: -7.9778,
    lon: 112.6341,
    postalPrefix: '651',
  },
  {
    id: 'bali-kuta-selatan',
    kecamatan: 'Kuta Selatan',
    city: 'Kabupaten Badung',
    province: 'Bali',
    islandGroup: 'bali_nt',
    lat: -8.7988,
    lon: 115.1743,
    postalPrefix: '803',
  },
  {
    id: 'mdn-medan-petisah',
    kecamatan: 'Medan Petisah',
    city: 'Kota Medan',
    province: 'Sumatera Utara',
    islandGroup: 'sumatra',
    lat: 3.5897,
    lon: 98.6606,
    postalPrefix: '201',
  },
  {
    id: 'plg-ilir-timur',
    kecamatan: 'Ilir Timur I',
    city: 'Kota Palembang',
    province: 'Sumatera Selatan',
    islandGroup: 'sumatra',
    lat: -2.9761,
    lon: 104.7606,
    postalPrefix: '301',
  },
  {
    id: 'btm-batam-kota',
    kecamatan: 'Batam Kota',
    city: 'Kota Batam',
    province: 'Kepulauan Riau',
    islandGroup: 'sumatra',
    lat: 1.1301,
    lon: 104.0529,
    postalPrefix: '294',
  },
  {
    id: 'bpn-balikpapan-kota',
    kecamatan: 'Balikpapan Kota',
    city: 'Kota Balikpapan',
    province: 'Kalimantan Timur',
    islandGroup: 'kalimantan',
    lat: -1.2654,
    lon: 116.8312,
    postalPrefix: '761',
  },
  {
    id: 'mks-panakkukang',
    kecamatan: 'Panakkukang',
    city: 'Kota Makassar',
    province: 'Sulawesi Selatan',
    islandGroup: 'sulawesi',
    lat: -5.1503,
    lon: 119.4494,
    postalPrefix: '902',
  },
  {
    id: 'mdo-wenang',
    kecamatan: 'Wenang',
    city: 'Kota Manado',
    province: 'Sulawesi Utara',
    islandGroup: 'sulawesi',
    lat: 1.4875,
    lon: 124.8421,
    postalPrefix: '951',
  },
  {
    id: 'jyp-jayapura-selatan',
    kecamatan: 'Jayapura Selatan',
    city: 'Kota Jayapura',
    province: 'Papua',
    islandGroup: 'eastern',
    lat: -2.5678,
    lon: 140.7069,
    postalPrefix: '992',
  },
];

export function findDistrictById(id: string | undefined): IndonesianDistrict {
  return (
    INDONESIAN_DISTRICTS.find((d) => d.id === id) ?? INDONESIAN_DISTRICTS[0]
  );
}

export function searchIndonesianDistricts(query: string): IndonesianDistrict[] {
  const q = query.trim().toLowerCase();
  if (!q) return INDONESIAN_DISTRICTS;
  return INDONESIAN_DISTRICTS.filter(
    (d) =>
      d.kecamatan.toLowerCase().includes(q) ||
      d.city.toLowerCase().includes(q) ||
      d.province.toLowerCase().includes(q)
  );
}

export function formatDistrictLabel(d: IndonesianDistrict): string {
  return `${d.kecamatan}, ${d.city} (${d.province})`;
}

/**
 * Great-circle (Haversine) distance in kilometers between two Indonesian kecamatan.
 */
export function computeDistrictDistanceKm(
  a: IndonesianDistrict,
  b: IndonesianDistrict
): number {
  if (a.id === b.id) return 4;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLon = Math.sin(dLon / 2);
  const h =
    sinDLat * sinDLat +
    Math.cos(lat1) * Math.cos(lat2) * sinDLon * sinDLon;
  const km = 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  return Math.max(4, Math.round(km));
}

/**
 * Computes volumetric weight in kg using the Pusat Paket / Indonesian expedition standard:
 * (Length cm * Width cm * Height cm) / divisor (6000 for regular/air, 4000 for cargo/trucking).
 */
export function computeVolumetricWeightKg(
  dimensions: { length?: number; width?: number; height?: number },
  divisor: 6000 | 4000 = 6000
): number {
  const l = Number(dimensions.length ?? 0);
  const w = Number(dimensions.width ?? 0);
  const h = Number(dimensions.height ?? 0);
  if (
    !Number.isFinite(l) ||
    !Number.isFinite(w) ||
    !Number.isFinite(h) ||
    l <= 0 ||
    w <= 0 ||
    h <= 0
  ) {
    return 0;
  }
  const raw = (l * w * h) / divisor;
  return Math.round(raw * 100) / 100;
}

/**
 * Standard Indonesian courier rounding: takes the greater of actual vs volumetric weight
 * and rounds up to whole kg (minimum 1 kg for parcel services, or minKg for cargo services).
 */
export function resolveChargeableWeightKg(
  actualWeightKg: number,
  volumetricWeightKg: number,
  minChargeableKg = 1
): number {
  const safeActual = Number.isFinite(actualWeightKg) && actualWeightKg > 0 ? actualWeightKg : 1;
  const rawMax = Math.max(safeActual, volumetricWeightKg);
  // 0.3kg tolerance matching common JNE/J&T parcel rounding above 1kg
  const fractional = rawMax - Math.floor(rawMax);
  const rounded =
    rawMax <= 1
      ? 1
      : fractional <= 0.29
        ? Math.floor(rawMax)
        : Math.ceil(rawMax);
  return Math.max(minChargeableKg, rounded);
}

interface CourierServiceSpec {
  id: string;
  courierCode: CourierCode;
  courierName: string;
  serviceCode: string;
  serviceName: string;
  serviceClass: CourierServiceClass;
  serviceDescription: string;
  baseRate: number;
  perKmMultiplier: number;
  islandSurcharge: number;
  minChargeableKg: number;
  volumetricDivisor: 6000 | 4000;
  speedTier: 'same_next' | 'regular' | 'cargo';
  roundTo500?: boolean;
}

const COURIER_TARIFF_SPECS: CourierServiceSpec[] = [
  {
    id: 'jne-reg',
    courierCode: 'JNE',
    courierName: 'JNE',
    serviceCode: 'REG',
    serviceName: 'JNE Reguler',
    serviceClass: 'reguler',
    serviceDescription: 'Layanan reguler ke seluruh kecamatan Indonesia',
    baseRate: 9000,
    perKmMultiplier: 26,
    islandSurcharge: 8000,
    minChargeableKg: 1,
    volumetricDivisor: 6000,
    speedTier: 'regular',
  },
  {
    id: 'jne-yes',
    courierCode: 'JNE',
    courierName: 'JNE',
    serviceCode: 'YES',
    serviceName: 'JNE YES (Yakin Esok Sampai)',
    serviceClass: 'ekspres',
    serviceDescription: 'Pengiriman ekspres prioritas 1 hari tiba',
    baseRate: 18000,
    perKmMultiplier: 42,
    islandSurcharge: 14000,
    minChargeableKg: 1,
    volumetricDivisor: 6000,
    speedTier: 'same_next',
  },
  {
    id: 'jne-jtr',
    courierCode: 'JNE',
    courierName: 'JNE',
    serviceCode: 'JTR',
    serviceName: 'JNE Trucking (JTR)',
    serviceClass: 'kargo',
    serviceDescription: 'Kargo paket besar/berat (tarif minimum 10 kg)',
    baseRate: 28000,
    perKmMultiplier: 65,
    islandSurcharge: 18000,
    minChargeableKg: 10,
    volumetricDivisor: 4000,
    speedTier: 'cargo',
  },
  {
    id: 'jnt-ez',
    courierCode: 'JNT',
    courierName: 'J&T Express',
    serviceCode: 'EZ',
    serviceName: 'J&T Express EZ (Reguler)',
    serviceClass: 'reguler',
    serviceDescription: 'Pengiriman reguler harian dengan jemput paket',
    baseRate: 9000,
    perKmMultiplier: 25,
    islandSurcharge: 7500,
    minChargeableKg: 1,
    volumetricDivisor: 6000,
    speedTier: 'regular',
  },
  {
    id: 'jnt-eco',
    courierCode: 'JNT',
    courierName: 'J&T Express',
    serviceCode: 'ECO',
    serviceName: 'J&T Economy (ECO)',
    serviceClass: 'reguler',
    serviceDescription: 'Opsi paling hemat untuk paket ringan non-urgent',
    baseRate: 7500,
    perKmMultiplier: 21,
    islandSurcharge: 6500,
    minChargeableKg: 1,
    volumetricDivisor: 6000,
    speedTier: 'regular',
  },
  {
    id: 'jnt-cargo',
    courierCode: 'JNT_CARGO',
    courierName: 'J&T Cargo',
    serviceCode: 'FT',
    serviceName: 'J&T Cargo (FT Trucking)',
    serviceClass: 'kargo',
    serviceDescription: 'Kargo darat ekonomis untuk muatan 10+ kg',
    baseRate: 25000,
    perKmMultiplier: 58,
    islandSurcharge: 16000,
    minChargeableKg: 10,
    volumetricDivisor: 4000,
    speedTier: 'cargo',
  },
  {
    id: 'sicepat-reg',
    courierCode: 'SICEPAT',
    courierName: 'SiCepat Ekspres',
    serviceCode: 'REG',
    serviceName: 'SiCepat Reguler',
    serviceClass: 'reguler',
    serviceDescription: 'Layanan reguler cepat pickup gratis',
    baseRate: 8500,
    perKmMultiplier: 24,
    islandSurcharge: 7500,
    minChargeableKg: 1,
    volumetricDivisor: 6000,
    speedTier: 'regular',
  },
  {
    id: 'sicepat-best',
    courierCode: 'SICEPAT',
    courierName: 'SiCepat Ekspres',
    serviceCode: 'BEST',
    serviceName: 'SiCepat BEST (Besok Sampai)',
    serviceClass: 'ekspres',
    serviceDescription: 'Pengiriman kilat keesokan hari ke kota besar',
    baseRate: 16500,
    perKmMultiplier: 39,
    islandSurcharge: 13000,
    minChargeableKg: 1,
    volumetricDivisor: 6000,
    speedTier: 'same_next',
  },
  {
    id: 'anteraja-reg',
    courierCode: 'ANTERAJA',
    courierName: 'AnterAja',
    serviceCode: 'REG',
    serviceName: 'AnterAja Reguler',
    serviceClass: 'reguler',
    serviceDescription: 'Layanan reguler pickup oleh Satria',
    baseRate: 8500,
    perKmMultiplier: 23,
    islandSurcharge: 7000,
    minChargeableKg: 1,
    volumetricDivisor: 6000,
    speedTier: 'regular',
  },
  {
    id: 'anteraja-nd',
    courierCode: 'ANTERAJA',
    courierName: 'AnterAja',
    serviceCode: 'NEXT',
    serviceName: 'AnterAja Next Day',
    serviceClass: 'ekspres',
    serviceDescription: 'Tiba hari berikutnya untuk area jangkauan',
    baseRate: 17000,
    perKmMultiplier: 37,
    islandSurcharge: 12000,
    minChargeableKg: 1,
    volumetricDivisor: 6000,
    speedTier: 'same_next',
  },
  {
    id: 'lion-regpack',
    courierCode: 'LION',
    courierName: 'Lion Parcel',
    serviceCode: 'REGPACK',
    serviceName: 'Lion Parcel REGPACK',
    serviceClass: 'reguler',
    serviceDescription: 'Pengiriman udara reguler jaringan Lion Air',
    baseRate: 9000,
    perKmMultiplier: 24,
    islandSurcharge: 6000,
    minChargeableKg: 1,
    volumetricDivisor: 6000,
    speedTier: 'regular',
  },
  {
    id: 'lion-jagopack',
    courierCode: 'LION',
    courierName: 'Lion Parcel',
    serviceCode: 'JAGOPACK',
    serviceName: 'Lion Parcel JAGOPACK',
    serviceClass: 'reguler',
    serviceDescription: 'Tarif ekonomis lintas pulau via udara',
    baseRate: 7000,
    perKmMultiplier: 20,
    islandSurcharge: 5500,
    minChargeableKg: 1,
    volumetricDivisor: 6000,
    speedTier: 'regular',
  },
  {
    id: 'idx-std',
    courierCode: 'IDEXPRESS',
    courierName: 'ID Express',
    serviceCode: 'STD',
    serviceName: 'ID Express Standard',
    serviceClass: 'reguler',
    serviceDescription: 'Pengiriman reguler ramah e-commerce',
    baseRate: 8000,
    perKmMultiplier: 23,
    islandSurcharge: 7500,
    minChargeableKg: 1,
    volumetricDivisor: 6000,
    speedTier: 'regular',
  },
  {
    id: 'ninja-std',
    courierCode: 'NINJA',
    courierName: 'Ninja Xpress',
    serviceCode: 'STD',
    serviceName: 'Ninja Xpress Standard',
    serviceClass: 'reguler',
    serviceDescription: 'Layanan standar COD/Non-COD seluruh Indonesia',
    baseRate: 8500,
    perKmMultiplier: 24,
    islandSurcharge: 8000,
    minChargeableKg: 1,
    volumetricDivisor: 6000,
    speedTier: 'regular',
  },
];

function computeEtaRange(
  distanceKm: number,
  sameIsland: boolean,
  easternDest: boolean,
  speedTier: CourierServiceSpec['speedTier']
): { min: number; max: number; label: string } {
  if (speedTier === 'same_next') {
    if (distanceKm <= 60) return { min: 1, max: 1, label: '1 hari (Besok Sampai)' };
    if (sameIsland) return { min: 1, max: 2, label: '1–2 hari kerja' };
    return { min: 2, max: 3, label: '2–3 hari kerja' };
  }
  if (speedTier === 'cargo') {
    if (distanceKm <= 60) return { min: 2, max: 3, label: '2–3 hari kerja' };
    if (sameIsland) return { min: 3, max: 5, label: '3–5 hari kerja' };
    if (easternDest) return { min: 7, max: 12, label: '7–12 hari kerja' };
    return { min: 5, max: 8, label: '5–8 hari kerja' };
  }
  if (distanceKm <= 35) return { min: 1, max: 2, label: '1–2 hari kerja' };
  if (sameIsland) return { min: 2, max: 3, label: '2–3 hari kerja' };
  if (easternDest) return { min: 4, max: 7, label: '4–7 hari kerja' };
  return { min: 3, max: 5, label: '3–5 hari kerja' };
}

function roundToThousandIDR(amount: number): number {
  return Math.max(5000, Math.round(amount / 1000) * 1000);
}

/**
 * Multi-courier ongkir calculation modeled after Pusat Paket (pusatpaket.com/cek-ongkir):
 * - Compares JNE, J&T Express, J&T Cargo, SiCepat, AnterAja, Lion Parcel, ID Express, Ninja Xpress
 * - Uses origin/destination kecamatan distance + inter-island route surcharge
 * - Computes volumetric weight (P x L x T / 6000 regular, / 4000 cargo) & bills the greater weight
 */
export function calculateMultiCourierOngkir(input: OngkirQuoteInput): OngkirCalculationResult {
  const origin = findDistrictById(input.originDistrictId);
  const destination = findDistrictById(input.destinationDistrictId);
  const distanceKm = computeDistrictDistanceKm(origin, destination);

  const actualWeightKg =
    Number.isFinite(input.weightKg) && input.weightKg > 0
      ? Math.round(input.weightKg * 100) / 100
      : 1;

  const hasDims =
    Number(input.lengthCm ?? 0) > 0 &&
    Number(input.widthCm ?? 0) > 0 &&
    Number(input.heightCm ?? 0) > 0;

  const dimensionsCm = hasDims
    ? {
        length: Math.round(Number(input.lengthCm)),
        width: Math.round(Number(input.widthCm)),
        height: Math.round(Number(input.heightCm)),
      }
    : null;

  const volumetricWeightStandardKg = computeVolumetricWeightKg(
    { length: input.lengthCm, width: input.widthCm, height: input.heightCm },
    6000
  );
  const volumetricWeightCargoKg = computeVolumetricWeightKg(
    { length: input.lengthCm, width: input.widthCm, height: input.heightCm },
    4000
  );
  const standardChargeableKg = resolveChargeableWeightKg(
    actualWeightKg,
    volumetricWeightStandardKg,
    1
  );

  const sameIsland = origin.islandGroup === destination.islandGroup;
  const easternDest =
    origin.islandGroup === 'eastern' || destination.islandGroup === 'eastern';
  const crossSeaMultiplier = sameIsland ? 0 : easternDest ? 1.8 : 1;

  const filteredSpecs =
    input.serviceFilter && input.serviceFilter !== 'all'
      ? COURIER_TARIFF_SPECS.filter((s) => s.serviceClass === input.serviceFilter)
      : COURIER_TARIFF_SPECS;

  const quotes: OngkirServiceQuote[] = filteredSpecs.map((spec) => {
    const volWeight =
      spec.volumetricDivisor === 4000
        ? volumetricWeightCargoKg
        : volumetricWeightStandardKg;
    const chargeableWeightKg = resolveChargeableWeightKg(
      actualWeightKg,
      volWeight,
      spec.minChargeableKg
    );
    const usedVolumetric = volWeight > actualWeightKg;

    const eta = computeEtaRange(distanceKm, sameIsland, easternDest, spec.speedTier);

    if (spec.serviceClass === 'kargo') {
      // Kargo / Trucking tariffs price a 10 kg base tier + discounted per-kg increment above 10 kg
      const cargoBase10Kg = roundToThousandIDR(
        spec.baseRate + distanceKm * spec.perKmMultiplier + spec.islandSurcharge * crossSeaMultiplier
      );
      const extraKg = Math.max(0, chargeableWeightKg - spec.minChargeableKg);
      const extraRatePerKg = roundToThousandIDR(cargoBase10Kg / 12);
      const totalFeeIDR = cargoBase10Kg + extraKg * extraRatePerKg;
      const ratePerKg = Math.round(totalFeeIDR / chargeableWeightKg);

      return {
        id: spec.id,
        courierCode: spec.courierCode,
        courierName: spec.courierName,
        serviceCode: spec.serviceCode,
        serviceName: spec.serviceName,
        serviceClass: spec.serviceClass,
        serviceDescription: spec.serviceDescription,
        actualWeightKg,
        volumetricWeightKg: volWeight,
        volumetricDivisor: spec.volumetricDivisor,
        chargeableWeightKg,
        minChargeableKg: spec.minChargeableKg,
        ratePerKg,
        totalFeeIDR,
        estimatedDaysMin: eta.min,
        estimatedDaysMax: eta.max,
        estimatedEtaLabel: eta.label,
        usedVolumetric,
      };
    }

    const ratePerKg = roundToThousandIDR(
      spec.baseRate +
        distanceKm * spec.perKmMultiplier +
        spec.islandSurcharge * crossSeaMultiplier
    );
    const totalFeeIDR = ratePerKg * chargeableWeightKg;

    return {
      id: spec.id,
      courierCode: spec.courierCode,
      courierName: spec.courierName,
      serviceCode: spec.serviceCode,
      serviceName: spec.serviceName,
      serviceClass: spec.serviceClass,
      serviceDescription: spec.serviceDescription,
      actualWeightKg,
      volumetricWeightKg: volWeight,
      volumetricDivisor: spec.volumetricDivisor,
      chargeableWeightKg,
      minChargeableKg: spec.minChargeableKg,
      ratePerKg,
      totalFeeIDR,
      estimatedDaysMin: eta.min,
      estimatedDaysMax: eta.max,
      estimatedEtaLabel: eta.label,
      usedVolumetric,
    };
  });

  if (input.sortBy === 'fastest') {
    quotes.sort((a, b) => {
      const dayDiff = a.estimatedDaysMin - b.estimatedDaysMin;
      if (dayDiff !== 0) return dayDiff;
      const maxDiff = a.estimatedDaysMax - b.estimatedDaysMax;
      if (maxDiff !== 0) return maxDiff;
      return a.totalFeeIDR - b.totalFeeIDR;
    });
  } else {
    quotes.sort((a, b) => {
      const feeDiff = a.totalFeeIDR - b.totalFeeIDR;
      if (feeDiff !== 0) return feeDiff;
      return a.estimatedDaysMin - b.estimatedDaysMin;
    });
  }

  return {
    origin,
    destination,
    distanceKm,
    actualWeightKg,
    dimensionsCm,
    volumetricWeightStandardKg,
    volumetricWeightCargoKg,
    standardChargeableKg,
    quotes,
  };
}
