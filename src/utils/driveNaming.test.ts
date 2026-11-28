import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildBotFolderPaths,
  buildDriveFileName,
  buildRecordId,
  classifyCustomerIntent,
  resolveRootCategoryForRecord,
} from './driveNaming';

test('buildRecordId enforces strict last-three-digit suffixes 101, 102, 103', () => {
  assert.equal(buildRecordId('20261127', 'CUST4821', 'order'), '20261127_CUST4821_101');
  assert.equal(buildRecordId('20261127', 'CUST4821', 'log'), '20261127_CUST4821_102');
  assert.equal(buildRecordId('20261127', 'CUST4821', 'chat'), '20261127_CUST4821_103');
});

test('buildDriveFileName formats Storename_date_customer-id_customer_name_specific_id.json', () => {
  const { fileName, recordId } = buildDriveFileName({
    storeName: 'Nusantara Android Center',
    dateStamp: '20261127',
    customerId: 'CUST-882',
    customerName: 'Budi Santoso',
    specificIntent: 'order-detail',
    recordType: 'order',
  });

  assert.equal(recordId, '20261127_CUST-882_101');
  assert.equal(
    fileName,
    'NusantaraAndroidCenter_20261127_CUST-882_BudiSantoso_order-detail_20261127_CUST-882_101.json'
  );
});

test('classifyCustomerIntent distinguishes payment disputes, complaints, tracking, orders, and questions', () => {
  assert.equal(
    classifyCustomerIntent('I already paid via QRIS but the transaction gave an error'),
    'payment-dispute'
  );
  assert.equal(
    classifyCustomerIntent('The phone screen arrived damaged, I want to complain'),
    'complaint'
  );
  assert.equal(
    classifyCustomerIntent('Can you check my JNE resi package location?'),
    'tracking'
  );
  assert.equal(
    classifyCustomerIntent('I want to buy product 1 and 2 using BCA'),
    'order-detail'
  );
  assert.equal(classifyCustomerIntent('What are your operating hours?'), 'question');
});

test('buildBotFolderPaths creates isolated per-bot paths and maps order records to UserData', () => {
  const paths = buildBotFolderPaths('bot2');
  assert.equal(paths.UserData, 'UserData/bot2/');
  assert.equal(paths.Logs, 'Logs/bot2/');
  assert.equal(paths.Backups, 'Backups/bot2/');
  assert.equal(paths.AppStorage, 'AppStorage/bot2/');
  assert.equal(resolveRootCategoryForRecord('order'), 'UserData');
  assert.equal(resolveRootCategoryForRecord('chat'), 'Logs');
  assert.equal(resolveRootCategoryForRecord('log'), 'Logs');
});
