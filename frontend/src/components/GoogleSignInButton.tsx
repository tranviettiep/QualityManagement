import React, { useEffect, useRef, useState } from 'react';

interface GoogleAccountsId {
  initialize: (config: {
    client_id: string;
    callback: (response: { credential?: string }) => void;
    auto_select?: boolean;
  }) => void;
  renderButton: (
    parent: HTMLElement,
    options: {
      theme?: 'outline' | 'filled_blue' | 'filled_black';
      size?: 'large' | 'medium' | 'small';
      text?: 'signin_with' | 'signup_with' | 'continue_with' | 'signin';
      shape?: 'rectangular' | 'pill' | 'circle' | 'square';
      width?: number;
      locale?: string;
    },
  ) => void;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: GoogleAccountsId;
      };
    };
  }
}

const GSI_SCRIPT_ID = 'vico-google-gsi-script';
const GSI_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';

let gsiLoadPromise: Promise<void> | null = null;

function loadGsiScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('No window'));
  }
  if (window.google?.accounts?.id) {
    return Promise.resolve();
  }
  if (gsiLoadPromise) {
    return gsiLoadPromise;
  }

  gsiLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.getElementById(GSI_SCRIPT_ID) as HTMLScriptElement | null;
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Load failed')), {
        once: true,
      });
      return;
    }

    const script = document.createElement('script');
    script.id = GSI_SCRIPT_ID;
    script.src = GSI_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gsiLoadPromise = null;
      reject(new Error('Không thể tải Google Sign-In'));
    };
    document.head.appendChild(script);
  });

  return gsiLoadPromise;
}

interface GoogleSignInButtonProps {
  clientId: string;
  onCredential: (idToken: string) => void;
  theme: 'light' | 'dark';
  disabled?: boolean;
}

export const GoogleSignInButton: React.FC<GoogleSignInButtonProps> = ({
  clientId,
  onCredential,
  theme,
  disabled = false,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const callbackRef = useRef(onCredential);
  callbackRef.current = onCredential;

  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoadFailed(false);

    loadGsiScript()
      .then(() => {
        if (cancelled) return;
        const gsi = window.google?.accounts?.id;
        const el = containerRef.current;
        if (!gsi || !el) {
          setLoadFailed(true);
          return;
        }
        el.innerHTML = '';
        gsi.initialize({
          client_id: clientId,
          callback: (response) => {
            if (response.credential) {
              callbackRef.current(response.credential);
            }
          },
        });
        const width = Math.min(Math.max(el.clientWidth || 320, 220), 400);
        gsi.renderButton(el, {
          theme: theme === 'dark' ? 'filled_black' : 'outline',
          size: 'large',
          text: 'continue_with',
          shape: 'rectangular',
          width,
          locale: 'vi',
        });
      })
      .catch(() => {
        if (!cancelled) {
          setLoadFailed(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [clientId, theme]);

  if (loadFailed) {
    return (
      <div className="text-[11px] text-center text-[#667085] bg-[#F9FAFB] border border-[#EAECF0] rounded-lg px-3 py-2">
        Không thể tải Google Sign-In (kiểm tra kết nối Internet) — vui lòng dùng Email &amp; Mật khẩu.
      </div>
    );
  }

  return (
    <div
      className={`flex justify-center ${disabled ? 'opacity-60 pointer-events-none' : ''}`}
    >
      <div ref={containerRef} className="w-full flex justify-center min-h-[42px]" />
    </div>
  );
};
