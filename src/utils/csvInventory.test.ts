import test from 'node:test';
import assert from 'node:assert/strict';
import {
  generateSampleInventoryCsv,
  mergeCsvProductsIntoCategories,
  parseCsvLine,
  parseInventoryCsv,
  validateAndApplyProductInlineUpdate,
} from './csvInventory';
import type { ProductCategory, StoreBot } from '../types';

test('parseCsvLine handles quoted fields with embedded commas and escaped quotes', () => {
  const row = parseCsvLine(
    'Smartphones,"Samsung Galaxy S25 Ultra, 512GB",19999000,"200MP camera, ""Pro"" S-Pen included",15,false'
  );
  assert.deepEqual(row, [
    'Smartphones',
    'Samsung Galaxy S25 Ultra, 512GB',
    '19999000',
    '200MP camera, "Pro" S-Pen included',
    '15',
    'false',
  ]);
});

test('parseInventoryCsv parses valid rows, cleans IDR currency formatting, and reports row-level errors', () => {
  const csv = [
    'category,name,price,description,stock,digital_only',
    'Smartphones,"Galaxy A56 5G","Rp 5.999.000","6.7-inch AMOLED, 256GB storage",12,false',
    'Accessories,45W GaN Charger,350000,Dual USB-C fast charger,40,false',
    'Smartphones,,2500000,Missing name row,5,false',
    'Smartphones,Broken Price Phone,-500,Negative price should fail,3,false',
    'Smartphones,Bad Stock Phone,4000000,Negative stock should fail,-2,false',
  ].join('\n');

  const preview = parseInventoryCsv(csv, true);
  assert.equal(preview.totalDataRows, 5);
  assert.equal(preview.validRows.length, 2);
  assert.equal(preview.errors.length, 3);

  assert.equal(preview.validRows[0].price, 5999000);
  assert.equal(preview.validRows[0].description, '6.7-inch AMOLED, 256GB storage');
  assert.equal(preview.validRows[1].stock, 40);
  assert.equal(preview.errors[0].rowNumber, 4);
  assert.equal(preview.errors[1].rowNumber, 5);
  assert.equal(preview.errors[2].rowNumber, 6);
});

test('mergeCsvProductsIntoCategories creates new categories and upserts existing products cleanly', () => {
  const initial: ProductCategory[] = [
    {
      id: 'cat-1',
      name: 'Smartphones',
      items: [
        {
          id: 'p-1',
          name: 'Galaxy A56 5G',
          price: 5999000,
          description: 'Old description',
          imageUrl: '/src/assets/images/product_galaxy_a56_1795789155222.jpg',
          stock: 10,
        },
      ],
    },
  ];

  const parsed = parseInventoryCsv(
    [
      'category,name,price,description,stock',
      'smartphones,Galaxy A56 5G,5799000,Updated seasonal promo price,25',
      'Wearables,Galaxy Watch 7,4499000,Sapphire glass smartwatch with GPS,8',
    ].join('\n'),
    true
  );

  const merged = mergeCsvProductsIntoCategories(initial, parsed.validRows, 'upsert', 1700000000000);
  assert.equal(merged.updatedCount, 1);
  assert.equal(merged.addedCount, 1);
  assert.equal(merged.newCategoriesCount, 1);
  assert.equal(merged.categories.length, 2);
  assert.equal(merged.categories[0].items[0].price, 5799000);
  assert.equal(merged.categories[0].items[0].description, 'Updated seasonal promo price');
  assert.equal(merged.categories[0].items[0].stock, 25);
  assert.equal(merged.categories[1].name, 'Wearables');
  assert.equal(merged.categories[1].items[0].name, 'Galaxy Watch 7');
});

test('validateAndApplyProductInlineUpdate enforces strict validation and updates target item without mutating others', () => {
  const categories: ProductCategory[] = [
    {
      id: 'cat-1',
      name: 'Smartphones',
      items: [
        {
          id: 'p-1',
          name: 'Galaxy S25 Ultra',
          price: 19999000,
          description: 'Initial flagship description',
          imageUrl: '/img.jpg',
          stock: 5,
        },
        {
          id: 'p-2',
          name: 'Galaxy A56',
          price: 5999000,
          description: 'Midrange device',
          imageUrl: '/img2.jpg',
          stock: 12,
        },
      ],
    },
  ];

  const badPrice = validateAndApplyProductInlineUpdate(categories, 'cat-1', 'p-1', {
    name: 'Galaxy S25 Ultra',
    price: '0',
    description: 'Updated description',
    stock: '5',
  });
  assert.equal(badPrice.ok, false);

  const emptyDesc = validateAndApplyProductInlineUpdate(categories, 'cat-1', 'p-1', {
    name: 'Galaxy S25 Ultra',
    price: '18999000',
    description: '   ',
    stock: '5',
  });
  assert.equal(emptyDesc.ok, false);

  const valid = validateAndApplyProductInlineUpdate(categories, 'cat-1', 'p-1', {
    name: 'Galaxy S25 Ultra (Promo)',
    price: '18499000',
    description: 'Flash sale price with free 45W charger and official warranty.',
    stock: '9',
  });
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.updatedItem.price, 18499000);
    assert.equal(valid.updatedItem.stock, 9);
    assert.equal(valid.categories[0].items[0].name, 'Galaxy S25 Ultra (Promo)');
    assert.equal(valid.categories[0].items[1].price, 5999000);
  }
});

test('generateSampleInventoryCsv creates parseable starter CSV tailored to physical or digital store', () => {
  const mockStore = {
    requiresShipping: false,
    categories: [{ id: 'c1', name: 'Token Listrik PLN', items: [] }],
  } as unknown as StoreBot;

  const csv = generateSampleInventoryCsv(mockStore);
  const parsed = parseInventoryCsv(csv, false);
  assert.equal(parsed.errors.length, 0);
  assert.equal(parsed.validRows.length, 3);
  assert.equal(parsed.validRows[0].categoryName, 'Token Listrik PLN');
  assert.equal(parsed.validRows[0].isDigitalOnly, true);
});
