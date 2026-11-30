import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateMultiCourierOngkir,
  computeDistrictDistanceKm,
  computeVolumetricWeightKg,
  findDistrictById,
  resolveChargeableWeightKg,
} from './ongkirLogic';

test('computeVolumetricWeightKg uses P x L x T / 6000 (standard) and / 4000 (cargo)', () => {
  // 40 x 30 x 30 = 36,000 -> 6.0 kg regular, 9.0 kg cargo
  assert.equal(computeVolumetricWeightKg({ length: 40, width: 30, height: 30 }, 6000), 6);
  assert.equal(computeVolumetricWeightKg({ length: 40, width: 30, height: 30 }, 4000), 9);
  assert.equal(computeVolumetricWeightKg({ length: 0, width: 30, height: 30 }, 6000), 0);
});

test('resolveChargeableWeightKg picks the larger of actual vs volumetric weight with 0.3kg tolerance', () => {
  assert.equal(resolveChargeableWeightKg(0.5, 0, 1), 1);
  assert.equal(resolveChargeableWeightKg(1.2, 0, 1), 1);
  assert.equal(resolveChargeableWeightKg(1.4, 0, 1), 2);
  // Light 1kg parcel with bulky 40x30x30 box (6kg volumetric) -> billed 6kg
  assert.equal(resolveChargeableWeightKg(1, 6, 1), 6);
  // Cargo service minimum 10kg
  assert.equal(resolveChargeableWeightKg(2, 0, 10), 10);
});

test('calculateMultiCourierOngkir compares Indonesian couriers by origin/destination kecamatan and weight', () => {
  const jakartaOrigin = findDistrictById('jkt-sawah-besar');
  const bandungDest = findDistrictById('bdg-bandung-wetan');
  const papuaDest = findDistrictById('jyp-jayapura-selatan');

  assert.ok(computeDistrictDistanceKm(jakartaOrigin, papuaDest) > computeDistrictDistanceKm(jakartaOrigin, bandungDest));

  const javaQuote = calculateMultiCourierOngkir({
    originDistrictId: 'jkt-sawah-besar',
    destinationDistrictId: 'bdg-bandung-wetan',
    weightKg: 2,
    sortBy: 'cheapest',
  });

  const papuaQuote = calculateMultiCourierOngkir({
    originDistrictId: 'jkt-sawah-besar',
    destinationDistrictId: 'jyp-jayapura-selatan',
    weightKg: 2,
    sortBy: 'cheapest',
  });

  assert.ok(javaQuote.quotes.length >= 10);
  const jneJava = javaQuote.quotes.find((q) => q.id === 'jne-reg');
  const jnePapua = papuaQuote.quotes.find((q) => q.id === 'jne-reg');
  assert.ok(jneJava && jnePapua);
  assert.ok(jnePapua.totalFeeIDR > jneJava.totalFeeIDR);
  assert.equal(jneJava.chargeableWeightKg, 2);

  // Volumetric override increases billed weight and delivery fee
  const bulkyQuote = calculateMultiCourierOngkir({
    originDistrictId: 'jkt-sawah-besar',
    destinationDistrictId: 'bdg-bandung-wetan',
    weightKg: 1,
    lengthCm: 40,
    widthCm: 30,
    heightCm: 30,
    serviceFilter: 'reguler',
  });
  const bulkyJne = bulkyQuote.quotes.find((q) => q.id === 'jne-reg');
  assert.ok(bulkyJne);
  assert.equal(bulkyJne.usedVolumetric, true);
  assert.equal(bulkyJne.chargeableWeightKg, 6);
  assert.equal(bulkyJne.totalFeeIDR, bulkyJne.ratePerKg * 6);
});
