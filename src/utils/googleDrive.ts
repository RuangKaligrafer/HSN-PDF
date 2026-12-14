import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  User,
} from 'firebase/auth';
import { auth } from '../lib/firebase';

export const SCOPES = [
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive',
];

const provider = new GoogleAuthProvider();
for (const scope of SCOPES) {
  provider.addScope(scope);
}

// Track sign-in flow and keep access token strictly in memory (never localStorage/sessionStorage)
let isSigningIn = false;
let cachedAccessToken: string | null = null;

export const DRIVE_DRAG_MIME = 'application/x-hsn-drive-file';
export const FOLDER_MIME = 'application/vnd.google-apps.folder';
export const SHORTCUT_MIME = 'application/vnd.google-apps.shortcut';
export const DOCX_MIME =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const GOOGLE_DOC_MIME = 'application/vnd.google-apps.document';

export type DriveSection = 'my-drive' | 'shared-with-me' | 'shared-drives';

export interface DriveShortcutDetails {
  targetId: string;
  targetMimeType: string;
}

export interface DriveFileItem {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  thumbnailLink?: string;
  modifiedTime?: string;
  shared?: boolean;
  driveId?: string;
  shortcutDetails?: DriveShortcutDetails;
}

export interface SharedDriveItem {
  id: string;
  name: string;
}

export interface DriveTargetFolder {
  id: string | undefined;
  name: string;
  pathLabel: string;
  driveId?: string;
}

export const ROOT_DRIVE_FOLDER: DriveTargetFolder = {
  id: undefined,
  name: 'Drive Saya',
  pathLabel: 'Drive Saya',
};

export function resolveEffectiveDriveItem(item: DriveFileItem): {
  id: string;
  mimeType: string;
  isFolder: boolean;
  isPdf: boolean;
  isImage: boolean;
  isWord: boolean;
  isGoogleDoc: boolean;
  isShortcut: boolean;
} {
  const isShortcut = item.mimeType === SHORTCUT_MIME && Boolean(item.shortcutDetails?.targetId);
  const effectiveId = isShortcut ? item.shortcutDetails!.targetId : item.id;
  const effectiveMime = isShortcut ? item.shortcutDetails!.targetMimeType : item.mimeType;

  return {
    id: effectiveId,
    mimeType: effectiveMime,
    isFolder: effectiveMime === FOLDER_MIME,
    isPdf: effectiveMime === 'application/pdf',
    isImage: effectiveMime.startsWith('image/'),
    isWord: effectiveMime === DOCX_MIME || effectiveMime === GOOGLE_DOC_MIME,
    isGoogleDoc: effectiveMime === GOOGLE_DOC_MIME,
    isShortcut,
  };
}

function escapeDriveQueryValue(raw: string): string {
  return raw.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

export const initDriveAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) => {
  return onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthFailure?.();
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.();
    }
  });
};

export const signInGoogleDrive = async (): Promise<{ user: User; accessToken: string }> => {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Gagal mendapatkan akses Google Drive. Silakan coba masuk lagi.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
};

export const getDriveAccessToken = (): string | null => cachedAccessToken;

export const signOutGoogleDrive = async (): Promise<void> => {
  // Keep main application Firebase Auth session signed in; only clear Drive OAuth token
  cachedAccessToken = null;
};

export type DriveFileFilter = 'all' | 'images' | 'pdf' | 'word';

function buildMimeClause(filter: DriveFileFilter, includeFolders: boolean): string {
  const parts: string[] = [];

  if (includeFolders) {
    parts.push(`mimeType = '${FOLDER_MIME}'`);
    parts.push(`mimeType = '${SHORTCUT_MIME}'`);
  }

  if (filter === 'images') {
    parts.push(`mimeType contains 'image/'`);
  } else if (filter === 'pdf') {
    parts.push(`mimeType = 'application/pdf'`);
  } else if (filter === 'word') {
    parts.push(`mimeType = '${DOCX_MIME}'`);
    parts.push(`mimeType = '${GOOGLE_DOC_MIME}'`);
  } else {
    parts.push(`mimeType contains 'image/'`);
    parts.push(`mimeType = 'application/pdf'`);
    parts.push(`mimeType = '${DOCX_MIME}'`);
    parts.push(`mimeType = '${GOOGLE_DOC_MIME}'`);
  }

  return `(${parts.join(' or ')})`;
}

export async function listSharedDrives(token: string): Promise<SharedDriveItem[]> {
  const query = new URLSearchParams({
    pageSize: '50',
    fields: 'drives(id,name)',
  });

  const res = await fetch(`https://www.googleapis.com/drive/v3/drives?${query.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.status === 401) {
    cachedAccessToken = null;
    throw new Error('AUTH_EXPIRED');
  }

  if (!res.ok) {
    // Some personal Google accounts without Workspace Shared Drives may return empty or 403
    if (res.status === 403 || res.status === 404) {
      return [];
    }
    const errText = await res.text().catch(() => '');
    throw new Error(`Gagal memuat Drive Bersama (${res.status}): ${errText.slice(0, 120)}`);
  }

  const data = (await res.json()) as { drives?: SharedDriveItem[] };
  return data.drives || [];
}

export async function listDriveFiles(params: {
  token: string;
  section: DriveSection;
  filter: DriveFileFilter;
  folderId?: string;
  driveId?: string;
  searchQuery?: string;
  pageToken?: string;
}): Promise<{ files: DriveFileItem[]; nextPageToken?: string }> {
  const { token, section, filter, folderId, driveId, searchQuery, pageToken } = params;

  const clauses: string[] = ['trashed = false'];
  const trimmedSearch = searchQuery?.trim() || '';

  if (trimmedSearch) {
    // Tokenized name search across all folders, images, PDFs, and shortcuts in My Drive, Shared with me, and Shared Drives
    const tokens = trimmedSearch.split(/\s+/).filter(Boolean);
    for (const tok of tokens) {
      clauses.push(`name contains '${escapeDriveQueryValue(tok)}'`);
    }
    // Always include folders & shortcuts during search so users can find folders and open them!
    clauses.push(buildMimeClause(filter, true));
  } else {
    if (folderId) {
      clauses.push(`'${escapeDriveQueryValue(folderId)}' in parents`);
    } else if (section === 'shared-with-me') {
      clauses.push('sharedWithMe = true');
    } else if (section === 'shared-drives' && driveId) {
      clauses.push(`'${escapeDriveQueryValue(driveId)}' in parents`);
    } else {
      clauses.push(`'root' in parents`);
    }
    clauses.push(buildMimeClause(filter, true));
  }

  const buildParams = (withOrderBy: boolean) => {
    const q = new URLSearchParams({
      q: clauses.join(' and '),
      fields:
        'nextPageToken,files(id,name,mimeType,size,thumbnailLink,modifiedTime,shared,driveId,shortcutDetails(targetId,targetMimeType))',
      pageSize: '40',
      supportsAllDrives: 'true',
      includeItemsFromAllDrives: 'true',
    });

    if (trimmedSearch) {
      q.set('corpora', 'allDrives');
    } else if (driveId) {
      q.set('corpora', 'drive');
      q.set('driveId', driveId);
    } else {
      q.set('corpora', 'allDrives');
    }

    if (withOrderBy) {
      q.set('orderBy', 'folder,modifiedTime desc');
    }
    if (pageToken) {
      q.set('pageToken', pageToken);
    }
    return q;
  };

  let res = await fetch(
    `https://www.googleapis.com/drive/v3/files?${buildParams(true).toString()}`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );

  // Defensive fallback if Drive rejects orderBy for certain query combinations
  if (res.status === 400) {
    res = await fetch(
      `https://www.googleapis.com/drive/v3/files?${buildParams(false).toString()}`,
      {
        headers: { Authorization: `Bearer ${token}` },
      }
    );
  }

  if (res.status === 401) {
    cachedAccessToken = null;
    throw new Error('AUTH_EXPIRED');
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gagal memuat daftar Google Drive (${res.status}): ${errText.slice(0, 120)}`);
  }

  const data = (await res.json()) as { files?: DriveFileItem[]; nextPageToken?: string };
  const rawFiles = data.files || [];

  // Filter out irrelevant shortcuts (e.g., shortcuts pointing to Google Sheets when browsing images/PDFs/Word)
  const filtered = rawFiles.filter((item) => {
    const resolved = resolveEffectiveDriveItem(item);
    if (resolved.isFolder) return true;
    if (filter === 'images') return resolved.isImage;
    if (filter === 'pdf') return resolved.isPdf;
    if (filter === 'word') return resolved.isWord;
    return resolved.isImage || resolved.isPdf || resolved.isWord;
  });

  // Ensure folders always stay cleanly grouped at the top
  filtered.sort((a, b) => {
    const aFolder = resolveEffectiveDriveItem(a).isFolder ? 0 : 1;
    const bFolder = resolveEffectiveDriveItem(b).isFolder ? 0 : 1;
    return aFolder - bFolder;
  });

  return {
    files: filtered,
    nextPageToken: data.nextPageToken,
  };
}

export async function getDriveFileMetadata(
  token: string,
  fileId: string
): Promise<DriveFileItem> {
  const query = new URLSearchParams({
    fields: 'id,name,mimeType,size,thumbnailLink,shortcutDetails(targetId,targetMimeType)',
    supportsAllDrives: 'true',
  });
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?${query.toString()}`,
    {
      headers: { Authorization: `Bearer ${token}` },
    }
  );
  if (res.status === 401) {
    cachedAccessToken = null;
    throw new Error('AUTH_EXPIRED');
  }
  if (!res.ok) {
    throw new Error(`Tidak dapat membaca file Google Drive (${res.status}).`);
  }
  return (await res.json()) as DriveFileItem;
}

export async function downloadDriveFileAsBrowserFile(
  token: string,
  item: DriveFileItem
): Promise<File> {
  const resolved = resolveEffectiveDriveItem(item);
  // Google Docs native files must be exported to .docx instead of alt=media
  const url = resolved.isGoogleDoc
    ? `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(resolved.id)}/export?mimeType=${encodeURIComponent(DOCX_MIME)}`
    : `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(resolved.id)}?alt=media&supportsAllDrives=true`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.status === 401) {
    cachedAccessToken = null;
    throw new Error('AUTH_EXPIRED');
  }

  if (!res.ok) {
    throw new Error(`Gagal mengunduh "${item.name}" dari Google Drive.`);
  }

  const blob = await res.blob();
  const mime = resolved.isGoogleDoc
    ? DOCX_MIME
    : resolved.mimeType || blob.type || 'application/octet-stream';
  const finalName =
    resolved.isGoogleDoc && !item.name.toLowerCase().endsWith('.docx')
      ? `${item.name}.docx`
      : item.name;
  return new File([blob], finalName, { type: mime });
}

export async function uploadFileToDriveFolder(params: {
  token: string;
  fileName: string;
  blob: Blob;
  mimeType: string;
  folderId?: string;
}): Promise<{ id: string; name: string; webViewLink?: string }> {
  const { token, fileName, blob, mimeType, folderId } = params;

  const metadata: { name: string; mimeType: string; parents?: string[] } = {
    name: fileName,
    mimeType,
  };
  if (folderId) {
    metadata.parents = [folderId];
  }

  const form = new FormData();
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
  form.append('file', blob, fileName);

  const res = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body: form,
    }
  );

  if (res.status === 401) {
    cachedAccessToken = null;
    throw new Error('AUTH_EXPIRED');
  }

  if (res.status === 403) {
    throw new Error(
      'Izin unggah ke folder ini tidak tersedia. Pastikan Anda memiliki akses Editor atau keluar lalu masuk kembali ke Google Drive.'
    );
  }

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gagal mengunggah ke Google Drive (${res.status}): ${errText.slice(0, 140)}`);
  }

  return (await res.json()) as { id: string; name: string; webViewLink?: string };
}

/**
 * Extracts a Google Drive file ID if the user drags a Drive URL directly from another browser tab.
 */
export function extractDriveFileIdFromUrl(text: string): string | null {
  if (!text) return null;
  const trimmed = text.trim();
  const patterns = [
    /drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]{15,})/,
    /drive\.google\.com\/open\?id=([a-zA-Z0-9_-]{15,})/,
    /drive\.google\.com\/uc\?[^#]*id=([a-zA-Z0-9_-]{15,})/,
    /lh3\.googleusercontent\.com\/d\/([a-zA-Z0-9_-]{15,})/,
  ];
  for (const re of patterns) {
    const m = trimmed.match(re);
    if (m?.[1]) return m[1];
  }
  return null;
}

/**
 * Checks DataTransfer from a drop event for either an internal Drive panel drag or a dragged Drive URL.
 */
export async function resolveDroppedDriveFiles(
  dataTransfer: DataTransfer
): Promise<File[] | null> {
  const internalRaw = dataTransfer.getData(DRIVE_DRAG_MIME);
  const uriList = dataTransfer.getData('text/uri-list') || dataTransfer.getData('text/plain');

  if (!internalRaw && !extractDriveFileIdFromUrl(uriList)) {
    return null;
  }

  const token = getDriveAccessToken();
  if (!token) {
    throw new Error('Silakan masuk ke Google Drive terlebih dahulu untuk mengimpor file.');
  }

  if (internalRaw) {
    const parsed = JSON.parse(internalRaw) as DriveFileItem | DriveFileItem[];
    const items = Array.isArray(parsed) ? parsed : [parsed];
    const downloaded: File[] = [];
    for (const item of items) {
      downloaded.push(await downloadDriveFileAsBrowserFile(token, item));
    }
    return downloaded;
  }

  const fileId = extractDriveFileIdFromUrl(uriList);
  if (fileId) {
    const meta = await getDriveFileMetadata(token, fileId);
    const file = await downloadDriveFileAsBrowserFile(token, meta);
    return [file];
  }

  return null;
}
