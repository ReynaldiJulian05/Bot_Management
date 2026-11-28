import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDriveFolderUrl,
  buildDriveSubfolderPlan,
  normalizeStoreIdsForDrive,
  summarizeProvisionedResults,
} from './driveFolderPlan';

test('normalizeStoreIdsForDrive deduplicates, lowercases, and strips unsafe path characters', () => {
  assert.deepEqual(
    normalizeStoreIdsForDrive(['bot1', 'BOT1', '../bot2', 'bot 3!', '']),
    ['bot1', 'bot2', 'bot3']
  );
});

test('buildDriveSubfolderPlan plans all 5 roots, 4 subfolders per store bot, and Accounts owner/users', () => {
  const plan = buildDriveSubfolderPlan(['bot1', 'bot2', 'bot3']);
  assert.equal(plan.containerName, 'TSNChatbot_Cloud');
  assert.deepEqual(plan.rootCategories, [
    'AppStorage',
    'Logs',
    'UserData',
    'Backups',
    'Accounts',
  ]);
  // 3 bots * 4 categories = 12 bot subfolders + 2 Accounts subfolders = 14 subfolders
  assert.equal(plan.subfolders.length, 14);
  // 5 roots + 14 subfolders = 19 total folders
  assert.equal(plan.totalFoldersToEnsure, 19);

  const paths = plan.subfolders.map((s) => s.displayPath);
  assert.equal(paths.includes('App Storage/bot1/'), true);
  assert.equal(paths.includes('Logs/bot2/'), true);
  assert.equal(paths.includes('UserData/bot3/'), true);
  assert.equal(paths.includes('Backups/bot1/'), true);
  assert.equal(paths.includes('Accounts/owner/'), true);
  assert.equal(paths.includes('Accounts/users/'), true);
});

test('buildDriveSubfolderPlan supports single new store bot provisioning without duplicating Accounts', () => {
  const plan = buildDriveSubfolderPlan(['bot4'], { includeAccountsSubfolders: false });
  assert.equal(plan.subfolders.length, 4);
  assert.deepEqual(
    plan.subfolders.map((s) => s.displayPath),
    ['App Storage/bot4/', 'Logs/bot4/', 'UserData/bot4/', 'Backups/bot4/']
  );
});

test('buildDriveFolderUrl sanitizes folder IDs and summarizeProvisionedResults counts accurately', () => {
  assert.equal(
    buildDriveFolderUrl('1AbC_dEf-12345'),
    'https://drive.google.com/drive/folders/1AbC_dEf-12345'
  );
  assert.equal(buildDriveFolderUrl('   '), '');

  assert.deepEqual(
    summarizeProvisionedResults([
      { created: true },
      { created: false },
      { created: true },
    ]),
    { totalEnsured: 3, createdCount: 2, existingCount: 1 }
  );
});
