function resolveApiBase(): string {
  const raw =
    (import.meta.env?.VITE_API_BASE_URL as string | undefined)
      ?.trim()
      .replace(/\/$/, '') || '';

  if (!raw) return '';

  const pointsToLocalhost = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(
    raw,
  );
  if (pointsToLocalhost && typeof window !== 'undefined') {
    const host = window.location.hostname;
    if (host && host !== 'localhost' && host !== '127.0.0.1') {
      // Khi truy cập từ điện thoại/iPad qua IP LAN hoặc tên miền, đi qua same-origin /api proxy
      return '';
    }
  }

  return raw;
}

export const API_BASE = resolveApiBase();

const TOKEN_STORAGE_KEY = 'vico_qms_token';
export const REPORTER_STORAGE_PREFIX = 'vico_qms_reporter_';

const AUTH_LOGIN_EXEMPT_PATHS = [
  '/api/auth/login',
  '/api/auth/google-login',
  '/api/auth/dev-login',
] as const;

export function shouldDispatchAuthExpired(path: string, status: number): boolean {
  if (status !== 401) return false;
  const cleanPath = path.split('?')[0];
  return !AUTH_LOGIN_EXEMPT_PATHS.some(
    (p) => cleanPath === p || cleanPath.endsWith(p),
  );
}

async function throwResponseError(path: string, res: Response): Promise<never> {
  if (shouldDispatchAuthExpired(path, res.status) && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('vico:auth-expired'));
  }
  let errMsg = `HTTP ${res.status}`;
  let errCode: string | undefined;
  try {
    const errBody = (await res.json()) as {
      detail?: string | ValidationIssue[];
      code?: string;
    };
    errCode = errBody.code;
    if (Array.isArray(errBody.detail)) {
      errMsg = describeValidationIssues(errBody.detail) || errMsg;
      errCode = errBody.detail.find((d) => GUIDE_CODE_PATTERN.test(d.type || ''))?.type;
    } else if (errBody.detail) {
      errMsg = errBody.detail;
    }
  } catch {
    // ignore json parse error
  }
  if (errCode) rememberGuideError(errMsg, errCode);
  throw new Error(errMsg);
}

interface ValidationIssue {
  type?: string;
  msg?: string;
}

// Mã lỗi do máy chủ đặt (backend/app/errors.py) viết HOA_GẠCH_DƯỚI, khác loại lỗi sẵn có của Pydantic
const GUIDE_CODE_PATTERN = /^[A-Z][A-Z0-9_]+$/;

/** Lỗi kiểm tra dữ liệu (422) trả về dạng danh sách: ghép thành câu đọc được. */
export function describeValidationIssues(issues: ValidationIssue[]): string {
  const messages = issues.map((d) => (d.msg || '').replace(/^Value error, /, '')).filter(Boolean);
  return [...new Set(messages)].join(' ');
}

const recentGuideErrors = new Map<string, string>();

export function rememberGuideError(message: string, code: string): void {
  recentGuideErrors.delete(message);
  recentGuideErrors.set(message, code);
  if (recentGuideErrors.size > 20) {
    recentGuideErrors.delete(recentGuideErrors.keys().next().value as string);
  }
}

/**
 * Mã lỗi của một thông báo đang hiện. Các màn hình chỉ truyền tay nhau câu thông báo, nên tra lại
 * đúng câu máy chủ vừa gửi kèm mã (có thể được màn hình ghép thêm chữ ở đầu).
 */
export function findGuideErrorCode(message: string | null | undefined): string | null {
  if (!message) return null;
  for (const [known, code] of [...recentGuideErrors].reverse()) {
    if (message.includes(known)) return code;
  }
  return null;
}

export function getSavedToken(): string | null {
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function saveToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

// ==============================================================================
// Hoạt động mạng toàn cục + CHỐNG GỬI TRÙNG cho mọi nút trong app
// - Yêu cầu giống hệt (cùng phương thức + đường dẫn + nội dung) mà yêu cầu trước CHƯA xong
//   -> dùng chung kết quả, không gửi lại lên máy chủ (bấm liên tục 1 nút chỉ tạo 1 bản ghi).
// - Đếm số yêu cầu đang chạy để hiện thanh tiến trình / "Đang xử lý" (GlobalActivityIndicator).
// ==============================================================================
export interface ApiActivity {
  /** Số yêu cầu đang chạy (mọi loại). */
  pending: number;
  /** Số yêu cầu ghi dữ liệu (POST/PUT/PATCH/DELETE) đang chạy. */
  mutating: number;
}

const apiActivity: ApiActivity = { pending: 0, mutating: 0 };
const apiActivityListeners = new Set<(a: ApiActivity) => void>();
const inFlightRequests = new Map<string, Promise<unknown>>();

export function subscribeApiActivity(listener: (a: ApiActivity) => void): () => void {
  apiActivityListeners.add(listener);
  listener({ ...apiActivity });
  return () => {
    apiActivityListeners.delete(listener);
  };
}

function emitApiActivity(): void {
  const snapshot = { ...apiActivity };
  apiActivityListeners.forEach((fn) => fn(snapshot));
}

function formDataKey(fd: FormData): string {
  const parts: string[] = [];
  fd.forEach((value, name) => {
    if (typeof value === 'string') {
      parts.push(`${name}=${value}`);
    } else {
      const f = value as File;
      parts.push(`${name}=file:${f.name}:${f.size}:${f.lastModified ?? 0}`);
    }
  });
  return parts.join('&');
}

/** Khóa nhận diện 2 yêu cầu giống hệt nhau; null = không gộp (nội dung không so sánh được). */
export function requestDedupeKey(
  method: string,
  path: string,
  body?: BodyInit | null,
): string | null {
  let bodyKey: string;
  if (body === undefined || body === null) {
    bodyKey = '';
  } else if (typeof body === 'string') {
    bodyKey = body;
  } else if (typeof FormData !== 'undefined' && body instanceof FormData) {
    bodyKey = formDataKey(body);
  } else {
    return null;
  }
  return `${method.toUpperCase()} ${path} ${bodyKey}`;
}

/** Chạy 1 yêu cầu có theo dõi; nếu yêu cầu giống hệt đang chạy thì trả về chính lời hứa đó. */
export function runTrackedRequest<T>(
  key: string | null,
  method: string,
  run: () => Promise<T>,
): Promise<T> {
  if (key) {
    const existing = inFlightRequests.get(key);
    if (existing) return existing as Promise<T>;
  }
  const isMutating = method.toUpperCase() !== 'GET';
  apiActivity.pending += 1;
  if (isMutating) apiActivity.mutating += 1;
  emitApiActivity();

  const promise = (async () => {
    try {
      return await run();
    } finally {
      apiActivity.pending -= 1;
      if (isMutating) apiActivity.mutating -= 1;
      if (key) inFlightRequests.delete(key);
      emitApiActivity();
    }
  })();
  if (key) inFlightRequests.set(key, promise);
  return promise;
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  return runTrackedRequest(requestDedupeKey(method, path, options.body), method, async () => {
    const token = getSavedToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(options.headers as Record<string, string> | undefined),
    };
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const res = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers,
    });

    if (!res.ok) {
      await throwResponseError(path, res);
    }

    if (res.status === 204) {
      return undefined as T;
    }

    return (await res.json()) as T;
  });
}

export async function apiUploadFiles<T>(
  path: string,
  files: File[],
): Promise<T> {
  const form = new FormData();
  for (const f of files) {
    form.append('files', f, f.name);
  }
  return runTrackedRequest(requestDedupeKey('POST', path, form), 'POST', async () => {
    const token = getSavedToken();
    const headers: Record<string, string> = {};
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    const res = await fetch(`${API_BASE}${path}`, {
      method: 'POST',
      headers,
      body: form,
    });
    if (!res.ok) {
      await throwResponseError(path, res);
    }
    return (await res.json()) as T;
  });
}

export async function apiFetchBlob(path: string): Promise<Blob> {
  return runTrackedRequest(requestDedupeKey('GET', path), 'GET', async () => {
    const token = getSavedToken();
    const headers: Record<string, string> = {};
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    const res = await fetch(`${API_BASE}${path}`, { headers });
    if (!res.ok) {
      await throwResponseError(path, res);
    }
    return await res.blob();
  });
}

export async function apiPostFormData<T>(
  path: string,
  formData: FormData,
  method: 'POST' | 'PUT' = 'POST',
): Promise<T> {
  return runTrackedRequest(requestDedupeKey(method, path, formData), method, async () => {
    const token = getSavedToken();
    const headers: Record<string, string> = {};
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }
    const res = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: formData,
    });
    if (!res.ok) {
      await throwResponseError(path, res);
    }
    return (await res.json()) as T;
  });
}

export async function apiPutFormData<T>(
  path: string,
  formData: FormData,
): Promise<T> {
  return apiPostFormData<T>(path, formData, 'PUT');
}
