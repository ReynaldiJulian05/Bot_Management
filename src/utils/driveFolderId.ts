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

export interface MasterDriveEnvTemplateInput {
  appStorageFolderId: string;
  derivedFolders?: {
    Logs?: string;
    UserData?: string;
    Backups?: string;
    Accounts?: string;
    Notifications?: string;
  };
}

/**
 * Generates a clean, secret-free .env block centered on the single master GOOGLE_DRIVE_APP_STORAGE_ID.
 */
export function buildMasterDriveEnvSnippet(input: MasterDriveEnvTemplateInput): string {
  const masterId = extractGoogleDriveFolderId(input.appStorageFolderId);
  const lines = [
    '# Primary Master Google Drive Folder (all subfolders auto-arranged inside this ID)',
    `GOOGLE_DRIVE_APP_STORAGE_ID="${masterId}"`,
  ];

  if (input.derivedFolders) {
    lines.push(
      '',
      '# Auto-arranged child folder IDs (optional — server resolves these automatically from GOOGLE_DRIVE_APP_STORAGE_ID)',
      `# GOOGLE_DRIVE_LOGS_ID="${input.derivedFolders.Logs ?? ''}"`,
      `# GOOGLE_DRIVE_USERDATA_ID="${input.derivedFolders.UserData ?? ''}"`,
      `# GOOGLE_DRIVE_BACKUPS_ID="${input.derivedFolders.Backups ?? ''}"`,
      `# GOOGLE_DRIVE_ACCOUNTS_ID="${input.derivedFolders.Accounts ?? ''}"`,
      `# GOOGLE_DRIVE_NOTIFICATIONS_ID="${input.derivedFolders.Notifications ?? ''}"`
    );
  }

  return lines.join('\n');
}
