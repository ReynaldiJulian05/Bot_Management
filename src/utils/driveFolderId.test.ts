import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  APP_PROGRAM_PARENT_FOLDER_ID,
  DEFAULT_APP_PROGRAM_FOLDER_ID,
  buildMasterDriveEnvSnippet,
  extractGoogleDriveFolderId,
  validateDriveFolderMoveInput,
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

  it('validates folder move input and auto-repairs accidentally concatenated destination+source Drive IDs', () => {
    assert.equal(APP_PROGRAM_PARENT_FOLDER_ID, '1d4R-buIdLFUH4If0kVbBBBSfV48K2WpT');
    assert.equal(DEFAULT_APP_PROGRAM_FOLDER_ID, '1_aA3HWwC2QVJhBtoFkdMNIxCSUl7y4uB');

    const pastedConcat = `${APP_PROGRAM_PARENT_FOLDER_ID}${DEFAULT_APP_PROGRAM_FOLDER_ID}`;
    const res = validateDriveFolderMoveInput({
      sourceFolderId: DEFAULT_APP_PROGRAM_FOLDER_ID,
      destinationParentId: pastedConcat,
      newFolderName: 'TSNChatbot_Archive',
    });

    assert.equal(res.valid, true);
    assert.equal(res.sourceFolderId, DEFAULT_APP_PROGRAM_FOLDER_ID);
    assert.equal(res.destinationParentId, APP_PROGRAM_PARENT_FOLDER_ID);
    assert.equal(res.autoNormalizedDestination, true);
    assert.equal(res.newFolderName, 'TSNChatbot_Archive');

    const selfMove = validateDriveFolderMoveInput({
      sourceFolderId: DEFAULT_APP_PROGRAM_FOLDER_ID,
      destinationParentId: DEFAULT_APP_PROGRAM_FOLDER_ID,
    });
    assert.equal(selfMove.valid, false);
    assert.match(selfMove.error ?? '', /identical/i);
  });
});
