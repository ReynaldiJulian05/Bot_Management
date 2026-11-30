export const DRIVE_CONTAINER_NAME = 'AppProgram';
/** Parent AppProgram library folder ID in Google Drive */
export const APP_PROGRAM_PARENT_FOLDER_ID = '1d4R-buIdLFUH4If0kVbBBBSfV48K2WpT';
/** Active TSNChatbot workspace folder ID located inside AppProgram (1d4R-buIdLFUH4If0kVbBBBSfV48K2WpT) */
export const DEFAULT_APP_PROGRAM_FOLDER_ID = '1_aA3HWwC2QVJhBtoFkdMNIxCSUl7y4uB';
export const DEFAULT_LEGACY_SOURCE_FOLDER_ID = '1_aA3HWwC2QVJhBtoFkdMNIxCSUl7y4uB';

/**
 * Extracts a clean Google Drive folder ID from either a raw ID or a full Google Drive folder URL
 * (e.g. https://drive.google.com/drive/folders/1AbCdEf... or https://drive.google.com/drive/u/0/folders/1AbCdEf...?usp=sharing).
 */
export function extractGoogleDriveFolderId(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return '';

  const folderPathMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]{8,128})/);
  if (folderPathMatch?.[1]) {
    return folderPathMatch[1];
  }

  const idQueryMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]{8,128})/);
  if (idQueryMatch?.[1]) {
    return idQueryMatch[1];
  }

  // Raw ID fallback: accept safe Drive ID characters only
  const cleaned = trimmed.replace(/[^a-zA-Z0-9_-]/g, '');
  if (cleaned.length < 8 || cleaned.length > 128) return '';
  return cleaned;
}

export interface DriveFolderMoveValidationResult {
  valid: boolean;
  sourceFolderId: string;
  destinationParentId: string;
  newFolderName?: string;
  autoNormalizedDestination?: boolean;
  error?: string;
}

/**
 * Validates and normalizes Google Drive folder move inputs.
 * Automatically repairs accidental concatenation where the source folder ID was pasted
 * right after the destination parent folder ID (e.g., "<destId><sourceId>").
 */
export function validateDriveFolderMoveInput(input: {
  sourceFolderId: string;
  destinationParentId: string;
  newFolderName?: string;
}): DriveFolderMoveValidationResult {
  const sourceId = extractGoogleDriveFolderId(input.sourceFolderId ?? '');
  let destId = extractGoogleDriveFolderId(input.destinationParentId ?? '');
  let autoNormalizedDestination = false;

  if (!sourceId) {
    return {
      valid: false,
      sourceFolderId: '',
      destinationParentId: destId,
      error: 'Enter a valid source Google Drive folder ID or link to move.',
    };
  }

  if (destId && sourceId && destId.length > sourceId.length && destId.endsWith(sourceId)) {
    const stripped = destId.slice(0, destId.length - sourceId.length);
    if (stripped.length >= 8) {
      destId = stripped;
      autoNormalizedDestination = true;
    }
  }

  if (!destId) {
    return {
      valid: false,
      sourceFolderId: sourceId,
      destinationParentId: '',
      error: 'Enter a valid destination parent Google Drive folder ID or link.',
    };
  }

  if (sourceId === destId) {
    return {
      valid: false,
      sourceFolderId: sourceId,
      destinationParentId: destId,
      error: 'Source folder ID and destination parent folder ID cannot be identical.',
    };
  }

  const cleanName = (input.newFolderName ?? '').trim().replace(/[\r\n\t/\\]/g, '');
  if (cleanName.length > 120) {
    return {
      valid: false,
      sourceFolderId: sourceId,
      destinationParentId: destId,
      error: 'Optional new folder name must be 120 characters or fewer.',
    };
  }

  return {
    valid: true,
    sourceFolderId: sourceId,
    destinationParentId: destId,
    newFolderName: cleanName || undefined,
    autoNormalizedDestination,
  };
}

export interface MasterDriveEnvTemplateInput {
  appStorageFolderId: string;
  derivedFolders?: {
    AppStorage?: string;
    Logs?: string;
    UserData?: string;
    Backups?: string;
    Accounts?: string;
    Notifications?: string;
  };
}

/**
 * Generates a clean, secret-free .env block centered on the AppProgram master GOOGLE_DRIVE_APP_STORAGE_ID.
 */
export function buildMasterDriveEnvSnippet(input: MasterDriveEnvTemplateInput): string {
  const masterId =
    extractGoogleDriveFolderId(input.appStorageFolderId) || DEFAULT_APP_PROGRAM_FOLDER_ID;
  const lines = [
    `# Primary Master Google Drive Folder: ${DRIVE_CONTAINER_NAME} (all subfolders auto-arranged inside this library ID)`,
    `GOOGLE_DRIVE_APP_STORAGE_ID="${masterId}"`,
  ];

  if (input.derivedFolders) {
    lines.push(
      '',
      `# Auto-arranged child folder IDs inside ${DRIVE_CONTAINER_NAME} (optional — server resolves these automatically)`,
      `# GOOGLE_DRIVE_SUBFOLDER_APPSTORAGE_ID="${input.derivedFolders.AppStorage ?? ''}"`,
      `# GOOGLE_DRIVE_LOGS_ID="${input.derivedFolders.Logs ?? ''}"`,
      `# GOOGLE_DRIVE_USERDATA_ID="${input.derivedFolders.UserData ?? ''}"`,
      `# GOOGLE_DRIVE_BACKUPS_ID="${input.derivedFolders.Backups ?? ''}"`,
      `# GOOGLE_DRIVE_ACCOUNTS_ID="${input.derivedFolders.Accounts ?? ''}"`,
      `# GOOGLE_DRIVE_NOTIFICATIONS_ID="${input.derivedFolders.Notifications ?? ''}"`
    );
  }

  return lines.join('\n');
}

