import { useEffect, useState } from 'react';
import { CloudUpload, Folder, FolderOpen, Loader2, X } from 'lucide-react';
import {
  DriveTargetFolder,
  getDriveAccessToken,
  signInGoogleDrive,
} from '../utils/googleDrive';

export interface PendingDriveUpload {
  defaultFileName: string;
  mimeType: string;
  description: string;
  buildBlob: (onProgress: (percent: number, label: string) => void) => Promise<{
    blob: Blob;
    fileName: string;
    mimeType: string;
  }>;
}

interface DriveUploadConfirmModalProps {
  pending: PendingDriveUpload | null;
  targetFolder: DriveTargetFolder;
  onClose: () => void;
  onOpenFolderPicker: () => void;
  onConfirmUpload: (finalFileName: string, token: string) => Promise<void>;
  uploading: boolean;
  progress: { percent: number; label: string } | null;
}

export function DriveUploadConfirmModal({
  pending,
  targetFolder,
  onClose,
  onOpenFolderPicker,
  onConfirmUpload,
  uploading,
  progress,
}: DriveUploadConfirmModalProps) {
  const [fileName, setFileName] = useState('');
  const [hasToken, setHasToken] = useState(Boolean(getDriveAccessToken()));
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    if (pending) {
      setFileName(pending.defaultFileName);
      setHasToken(Boolean(getDriveAccessToken()));
      setAuthError(null);
    }
  }, [pending]);

  if (!pending) return null;

  const handleSignIn = async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      await signInGoogleDrive();
      setHasToken(true);
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : 'Gagal masuk ke Google Drive. Coba lagi.'
      );
    } finally {
      setSigningIn(false);
    }
  };

  const handleSubmit = async () => {
    const token = getDriveAccessToken();
    if (!token) {
      setHasToken(false);
      return;
    }
    await onConfirmUpload(fileName.trim() || pending.defaultFileName, token);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget && !uploading) onClose();
      }}
    >
      <div
        className="w-full max-w-md rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] shadow-2xl overflow-hidden"
        onPointerDown={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <CloudUpload className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Konfirmasi Unggah ke Google Drive
            </h2>
          </div>
          {!uploading && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup konfirmasi unggah"
              className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Body */}
        <div className="p-5 space-y-4">
          <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
            {pending.description}
          </p>

          {/* Target Folder Display */}
          <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/60 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Folder Tujuan Google Drive
              </span>
              <button
                type="button"
                disabled={uploading}
                onClick={() => {
                  onClose();
                  onOpenFolderPicker();
                }}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline disabled:opacity-40"
              >
                <FolderOpen className="w-3 h-3" />
                <span>Ubah Folder</span>
              </button>
            </div>
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-slate-100">
              <Folder className="w-4 h-4 text-amber-500 shrink-0" />
              <span className="truncate">{targetFolder.pathLabel}</span>
            </div>
          </div>

          {/* File Name Input */}
          <div className="space-y-1.5">
            <label
              htmlFor="drive-upload-filename"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Nama File yang Diunggah
            </label>
            <input
              id="drive-upload-filename"
              type="text"
              disabled={uploading}
              value={fileName}
              onChange={(e) => setFileName(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>

          {/* Sign-In Prompt if not authenticated yet */}
          {!hasToken && (
            <div className="p-3.5 rounded-lg border border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/30 space-y-3">
              <p className="text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                Anda belum masuk ke Google Drive. Masuk terlebih dahulu agar file dapat diunggah ke folder tujuan.
              </p>
              <button
                type="button"
                disabled={signingIn}
                onClick={() => void handleSignIn()}
                className="w-full inline-flex items-center justify-center gap-2.5 px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-[#1f1f1f] dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium transition-colors"
              >
                {signingIn ? (
                  <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                ) : (
                  <svg
                    version="1.1"
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 48 48"
                    className="w-4 h-4 shrink-0"
                  >
                    <path
                      fill="#EA4335"
                      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                    />
                    <path
                      fill="#34A853"
                      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                    />
                    <path fill="none" d="M0 0h48v48H0z" />
                  </svg>
                )}
                <span>Sign in with Google</span>
              </button>
              {authError && <p className="text-[11px] text-red-600 dark:text-red-400">{authError}</p>}
            </div>
          )}

          {/* Upload Progress */}
          {progress && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300">
                <span className="truncate">{progress.label}</span>
                <span className="font-mono tabular-nums">{progress.percent}%</span>
              </div>
              <div className="h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-blue-600 transition-all duration-150"
                  style={{ width: `${progress.percent}%` }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={uploading}
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={!hasToken || uploading}
            onClick={() => void handleSubmit()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-300 dark:disabled:bg-slate-800 disabled:text-slate-500 text-white text-xs font-semibold transition-colors whitespace-nowrap"
          >
            {uploading ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Mengunggah...</span>
              </>
            ) : (
              <>
                <CloudUpload className="w-3.5 h-3.5" />
                <span>Konfirmasi Unggah</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
