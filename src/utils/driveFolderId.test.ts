import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildMasterDriveEnvSnippet,
  extractGoogleDriveFolderId,
} from './driveFolderId';

describe('driveFolderId', () => {
  it('extracts folder ID from standard and multi-account Google Drive URLs', () => {
    assert.equal(
      extractGoogleDriveFolderId('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQrStUvWxYz?usp=sharing'),
      '1AbCdEfGhIjKlMnOpQrStUvWxYz'
    );
    assert.equal(
      extractGoogleDriveFolderId('https://drive.google.com/drive/u/0/folders/19_test-Folder_ID12345'),
      '19_test-Folder_ID12345'
    );
    assert.equal(
      extractGoogleDriveFolderId('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQr'),
      '1AbCdEfGhIjKlMnOpQr'
    );
  });

  it('accepts raw folder IDs and rejects short/invalid inputs', () => {
    assert.equal(
      extractGoogleDriveFolderId('  1AbCdEfGhIjKlMnOpQr  '),
      '1AbCdEfGhIjKlMnOpQr'
    );
    assert.equal(extractGoogleDriveFolderId(''), '');
    assert.equal(extractGoogleDriveFolderId('short'), '');
  });

  it('builds a clean master-root .env snippet centered on GOOGLE_DRIVE_APP_STORAGE_ID', () => {
    const snippet = buildMasterDriveEnvSnippet({
      appStorageFolderId: 'https://drive.google.com/drive/folders/1MasterFolderId12345',
      derivedFolders: {
        Logs: '1LogsFolderId12345',
        UserData: '1UserDataId12345',
        Backups: '1BackupsId12345',
        Accounts: '1AccountsId12345',
        Notifications: '1NotifyId12345',
      },
    });

    assert.ok(snippet.includes('GOOGLE_DRIVE_APP_STORAGE_ID="1MasterFolderId12345"'));
    assert.ok(snippet.includes('# GOOGLE_DRIVE_LOGS_ID="1LogsFolderId12345"'));
    assert.ok(snippet.includes('# GOOGLE_DRIVE_NOTIFICATIONS_ID="1NotifyId12345"'));
  });
});
