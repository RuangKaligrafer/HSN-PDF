import { useCallback, useEffect, useRef, useState } from 'react';

type FullscreenDocument = Document & {
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};

type FullscreenElement = HTMLElement & {
  webkitRequestFullscreen?: () => Promise<void> | void;
};

function getFullscreenElement(): Element | null {
  if (typeof document === 'undefined') return null;
  const doc = document as FullscreenDocument;
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null;
}

async function requestDocFullscreen(): Promise<boolean> {
  if (typeof document === 'undefined') return false;
  if (getFullscreenElement()) return true;
  const el = document.documentElement as FullscreenElement;
  if (typeof el.requestFullscreen === 'function') {
    try {
      await el.requestFullscreen({ navigationUI: 'hide' });
    } catch {
      await el.requestFullscreen();
    }
    return !!getFullscreenElement();
  }
  if (typeof el.webkitRequestFullscreen === 'function') {
    await el.webkitRequestFullscreen();
    return !!getFullscreenElement();
  }
  return false;
}

async function exitDocFullscreen(): Promise<void> {
  if (typeof document === 'undefined') return;
  const doc = document as FullscreenDocument;
  if (!getFullscreenElement()) return;
  if (typeof doc.exitFullscreen === 'function') {
    await doc.exitFullscreen();
  } else if (typeof doc.webkitExitFullscreen === 'function') {
    await doc.webkitExitFullscreen();
  }
}

function isFileInputTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLInputElement && target.type === 'file') return true;
  const label = target.closest('label');
  if (label) {
    if (label.control instanceof HTMLInputElement && label.control.type === 'file') {
      return true;
    }
    if (label.querySelector('input[type="file"]')) {
      return true;
    }
  }
  return false;
}

export function useFullscreenManager(onBlocked?: () => void) {
  const [isNativeFullscreen, setIsNativeFullscreen] = useState<boolean>(() => !!getFullscreenElement());
  const [wantsFullscreen, setWantsFullscreen] = useState<boolean>(() => !!getFullscreenElement());
  const [pausedByFileDialog, setPausedByFileDialog] = useState<boolean>(false);

  const wantsFullscreenRef = useRef(wantsFullscreen);
  const filePickerOpenRef = useRef(false);
  const filePickerOpenedAtRef = useRef(0);
  const explicitExitRef = useRef(false);
  const restoreTimerRef = useRef<number | null>(null);

  useEffect(() => {
    wantsFullscreenRef.current = wantsFullscreen;
  }, [wantsFullscreen]);

  const attemptAutoRestore = useCallback(() => {
    if (!wantsFullscreenRef.current || getFullscreenElement()) {
      if (getFullscreenElement()) {
        setPausedByFileDialog(false);
      }
      return;
    }
    requestDocFullscreen()
      .then((entered) => {
        if (entered || getFullscreenElement()) {
          setIsNativeFullscreen(true);
          setPausedByFileDialog(false);
        }
      })
      .catch(() => {
        // Browser may require a fresh user click if dialog stayed open past activation timeout
        if (wantsFullscreenRef.current && !getFullscreenElement()) {
          setPausedByFileDialog(true);
        }
      });
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;

    const handleFullscreenChange = () => {
      const active = !!getFullscreenElement();
      setIsNativeFullscreen(active);

      if (active) {
        filePickerOpenRef.current = false;
        setPausedByFileDialog(false);
        return;
      }

      if (explicitExitRef.current) {
        explicitExitRef.current = false;
        wantsFullscreenRef.current = false;
        setWantsFullscreen(false);
        setPausedByFileDialog(false);
        return;
      }

      const recentlyTriggeredPicker = Date.now() - filePickerOpenedAtRef.current < 4000;
      const windowBlurred = !document.hasFocus() || document.visibilityState !== 'visible';

      if (
        wantsFullscreenRef.current &&
        (filePickerOpenRef.current || recentlyTriggeredPicker || windowBlurred)
      ) {
        // Browser exited fullscreen solely because an OS file dialog / external picker opened.
        // Preserve fullscreen intent so we can restore it seamlessly once the dialog closes.
        setPausedByFileDialog(true);
      } else {
        wantsFullscreenRef.current = false;
        setWantsFullscreen(false);
        setPausedByFileDialog(false);
      }
    };

    const handleDocClickCapture = (e: MouseEvent) => {
      const target = e.target;
      if (target instanceof Element && target.closest('[data-fullscreen-exit="true"]')) {
        return;
      }

      if (isFileInputTarget(target)) {
        filePickerOpenRef.current = true;
        filePickerOpenedAtRef.current = Date.now();
        return;
      }

      // If fullscreen was paused because the file dialog took longer than the browser's
      // transient user activation window, restore native fullscreen on the very next click.
      if (
        wantsFullscreenRef.current &&
        !getFullscreenElement() &&
        !filePickerOpenRef.current
      ) {
        attemptAutoRestore();
      }
    };

    const handleFileDialogClosed = (e: Event) => {
      if (!isFileInputTarget(e.target)) return;
      filePickerOpenRef.current = false;
      if (restoreTimerRef.current !== null) {
        window.clearTimeout(restoreTimerRef.current);
        restoreTimerRef.current = null;
      }
      if (wantsFullscreenRef.current && !getFullscreenElement()) {
        // Call synchronously inside change/cancel while transient user activation is active
        attemptAutoRestore();
      }
    };

    const handleWindowBlur = () => {
      if (wantsFullscreenRef.current && getFullscreenElement()) {
        // Reinforce dialog flag in case a native picker opened without an input click
        filePickerOpenedAtRef.current = Date.now();
      }
    };

    const handleWindowFocus = () => {
      if (!wantsFullscreenRef.current || getFullscreenElement()) return;
      if (restoreTimerRef.current !== null) {
        window.clearTimeout(restoreTimerRef.current);
      }
      // Small delay so native input `change` / `cancel` gets priority first
      restoreTimerRef.current = window.setTimeout(() => {
        restoreTimerRef.current = null;
        filePickerOpenRef.current = false;
        if (wantsFullscreenRef.current && !getFullscreenElement()) {
          attemptAutoRestore();
        }
      }, 120);
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        handleWindowFocus();
      }
    };

    const handleDropCapture = () => {
      if (wantsFullscreenRef.current && !getFullscreenElement()) {
        attemptAutoRestore();
      }
    };

    const handleKeyDownCapture = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return;
      if (
        wantsFullscreenRef.current &&
        !getFullscreenElement() &&
        !filePickerOpenRef.current
      ) {
        attemptAutoRestore();
      }
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    document.addEventListener('click', handleDocClickCapture, true);
    document.addEventListener('change', handleFileDialogClosed, true);
    document.addEventListener('cancel', handleFileDialogClosed, true);
    document.addEventListener('drop', handleDropCapture, true);
    document.addEventListener('keydown', handleKeyDownCapture, true);
    window.addEventListener('blur', handleWindowBlur);
    window.addEventListener('focus', handleWindowFocus);

    return () => {
      if (restoreTimerRef.current !== null) {
        window.clearTimeout(restoreTimerRef.current);
      }
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      document.removeEventListener('click', handleDocClickCapture, true);
      document.removeEventListener('change', handleFileDialogClosed, true);
      document.removeEventListener('cancel', handleFileDialogClosed, true);
      document.removeEventListener('drop', handleDropCapture, true);
      document.removeEventListener('keydown', handleKeyDownCapture, true);
      window.removeEventListener('blur', handleWindowBlur);
      window.removeEventListener('focus', handleWindowFocus);
    };
  }, [attemptAutoRestore]);

  const canFullscreen =
    typeof document !== 'undefined' &&
    (typeof document.documentElement?.requestFullscreen === 'function' ||
      typeof (document.documentElement as FullscreenElement)?.webkitRequestFullscreen ===
        'function');

  const enter = useCallback(async () => {
    wantsFullscreenRef.current = true;
    setWantsFullscreen(true);
    setPausedByFileDialog(false);
    try {
      await requestDocFullscreen();
      setIsNativeFullscreen(!!getFullscreenElement());
      setPausedByFileDialog(false);
    } catch {
      wantsFullscreenRef.current = false;
      setWantsFullscreen(false);
      setPausedByFileDialog(false);
      onBlocked?.();
    }
  }, [onBlocked]);

  const exit = useCallback(async () => {
    explicitExitRef.current = true;
    filePickerOpenRef.current = false;
    wantsFullscreenRef.current = false;
    setWantsFullscreen(false);
    setPausedByFileDialog(false);
    try {
      await exitDocFullscreen();
      setIsNativeFullscreen(false);
    } finally {
      explicitExitRef.current = false;
    }
  }, []);

  const toggle = useCallback(async () => {
    if (getFullscreenElement() || wantsFullscreenRef.current) {
      if (pausedByFileDialog && !getFullscreenElement()) {
        await enter();
      } else {
        await exit();
      }
    } else {
      await enter();
    }
  }, [enter, exit, pausedByFileDialog]);

  return {
    canFullscreen,
    isFullscreen: isNativeFullscreen,
    wantsFullscreen,
    pausedByFileDialog: wantsFullscreen && !isNativeFullscreen && pausedByFileDialog,
    enterFullscreen: enter,
    exitFullscreen: exit,
    toggleFullscreen: toggle,
  };
}
