import { useCallback, useEffect, useState } from 'react';

export type DevicePlatform = 'ios' | 'android' | 'desktop';

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
    platform: string;
  }>;
  prompt(): Promise<void>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();

function notifyListeners() {
  listeners.forEach((cb) => cb());
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    notifyListeners();
  });

  window.addEventListener('appinstalled', () => {
    deferredPrompt = null;
    notifyListeners();
  });
}

export function registerServiceWorker(): void {
  if (typeof window === 'undefined') return;
  if ('serviceWorker' in navigator && window.isSecureContext) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        // Bỏ qua lỗi đăng ký SW ở môi trường chặn SSL tự ký
      });
    });
  }
}

export function detectDevicePlatform(): DevicePlatform {
  if (typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent || '';
  const isIosUa = /iPhone|iPad|iPod/i.test(ua);
  const isIpadOs =
    navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  if (isIosUa || isIpadOs) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'desktop';
}

export function checkIsStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    nav.standalone === true
  );
}

export interface PwaInstallState {
  isStandalone: boolean;
  canPromptNative: boolean;
  platform: DevicePlatform;
  isSecureContext: boolean;
  triggerInstall: () => Promise<'prompted' | 'manual'>;
}

export function usePwaInstall(): PwaInstallState {
  const [canPromptNative, setCanPromptNative] = useState<boolean>(
    () => deferredPrompt !== null,
  );
  const [isStandalone, setIsStandalone] = useState<boolean>(() =>
    checkIsStandalone(),
  );
  const [platform] = useState<DevicePlatform>(() => detectDevicePlatform());
  const isSecureContext =
    typeof window !== 'undefined' ? window.isSecureContext : false;

  useEffect(() => {
    const syncState = () => {
      setCanPromptNative(deferredPrompt !== null);
      setIsStandalone(checkIsStandalone());
    };

    listeners.add(syncState);

    const mediaQuery = window.matchMedia('(display-mode: standalone)');
    const onDisplayChange = () => setIsStandalone(checkIsStandalone());
    mediaQuery.addEventListener('change', onDisplayChange);

    syncState();
    return () => {
      listeners.delete(syncState);
      mediaQuery.removeEventListener('change', onDisplayChange);
    };
  }, []);

  const triggerInstall = useCallback(async (): Promise<
    'prompted' | 'manual'
  > => {
    if (!deferredPrompt) {
      return 'manual';
    }
    const promptEvent = deferredPrompt;
    try {
      await promptEvent.prompt();
      await promptEvent.userChoice;
    } catch {
      return 'manual';
    } finally {
      deferredPrompt = null;
      notifyListeners();
    }
    return 'prompted';
  }, []);

  return {
    isStandalone,
    canPromptNative,
    platform,
    isSecureContext,
    triggerInstall,
  };
}
