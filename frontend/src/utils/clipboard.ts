function execCommandCopyFromElement(
  el: HTMLTextAreaElement | HTMLInputElement,
  length: number,
): boolean {
  el.focus({ preventScroll: true });
  el.select();
  el.setSelectionRange(0, length);
  return document.execCommand('copy');
}

function execCommandCopyText(text: string): boolean {
  const prevActive = document.activeElement as HTMLElement | null;
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.top = '0';
  textarea.style.left = '0';
  textarea.style.width = '2px';
  textarea.style.height = '2px';
  textarea.style.padding = '0';
  textarea.style.border = '0';
  textarea.style.opacity = '0.01';
  textarea.style.fontSize = '16px';
  document.body.appendChild(textarea);
  let ok = false;
  try {
    ok = execCommandCopyFromElement(textarea, text.length);
  } finally {
    document.body.removeChild(textarea);
    prevActive?.focus?.({ preventScroll: true });
  }
  return ok;
}

/**
 * Sao chép văn bản vào Clipboard một cách an toàn cả trên HTTPS lẫn HTTP nội bộ.
 * Tránh lỗi `navigator.clipboard.writeText` là undefined khi không có Secure Context,
 * và giữ đồng bộ user-gesture cho `execCommand('copy')` trên HTTP.
 */
export async function copyTextToClipboard(
  text: string,
  fallbackEl?: HTMLTextAreaElement | HTMLInputElement | null,
): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return false;
  }

  if (window.isSecureContext && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fallback xuống execCommand bên dưới
    }
  }

  try {
    if (fallbackEl && fallbackEl.isConnected && fallbackEl.value === text) {
      return execCommandCopyFromElement(fallbackEl, fallbackEl.value.length);
    }
    return execCommandCopyText(text);
  } catch {
    return false;
  }
}
