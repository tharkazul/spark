import { Platform } from 'react-native';

import { API_BASE_URL } from '../constants/api';
import { APP_CAPABILITIES } from '../constants/features';
import { tokenStorage } from './storage';
import { getCurrentLanguage, translate } from '../locales/i18n';
import { formatAppVersion } from '../utils/appVersion';

/** The phone's IANA time zone ("Europe/Lisbon"), or null if the JS engine can't say. */
function deviceTimezone(): string | null {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof zone === 'string' && zone.length > 0 && zone.length <= 64 ? zone : null;
  } catch {
    return null;
  }
}

export class ApiError extends Error {
  status: number;
  data?: any;
  constructor(message: string, status: number, data?: any) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

let authToken: string | null = null;
let onUnauthorizedCallback: ((reason?: string) => void) | null = null;
let onRateLimitCallback: ((message?: string) => void) | null = null;
let onNetworkErrorCallback: ((endpoint: string) => void) | null = null;

export const setAuthToken = (token: string | null) => {
  authToken = token;
};

export const getAuthToken = (): string | null => {
  return authToken;
};

export const setOnUnauthorizedHandler = (
  callback: ((reason?: string) => void) | null
) => {
  onUnauthorizedCallback = callback;
};

export const setOnRateLimitHandler = (callback: ((message?: string) => void) | null) => {
  onRateLimitCallback = callback;
};

export const setOnNetworkErrorHandler = (callback: ((endpoint: string) => void) | null) => {
  onNetworkErrorCallback = callback;
};

/**
 * Header values must be plain ASCII. On Android, Expo's fetch hands them to OkHttp, which throws on
 * anything else before the request leaves the phone, so every call fails as "no internet". The "·"
 * in the app version did exactly that on every phone running an OTA update. iOS lets it through.
 */
export const toHeaderValue = (value: string): string =>
  value.replace(/·/g, '-').replace(/[^\x20-\x7E]/g, '');

export interface ApiClientOptions extends RequestInit {
  skipAuthInterceptor?: boolean;
}

export async function apiClient<T>(
  endpoint: string,
  options: ApiClientOptions = {}
): Promise<T> {
  const { skipAuthInterceptor, ...fetchOptions } = options;
  const url = `${API_BASE_URL}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;

  const appVersion = formatAppVersion();
  const timezone = deviceTimezone();
  const headers: Record<string, string> = {
    // The server localizes its error/success messages (and coach output) into this language.
    'X-App-Language': getCurrentLanguage(),
    // Lets the server tailor the coach's feature reminders to this phone and build, and surfaces active build in /admin.
    'X-App-Platform': Platform.OS,
    'X-App-Caps': APP_CAPABILITIES.join(','),
    ...(appVersion && appVersion !== '?' ? { 'X-App-Version': appVersion } : {}),
    // The server runs the athlete's day on this clock: chat budget reset, nutrition day, morning message (ROO-10).
    ...(timezone ? { 'X-App-Timezone': timezone } : {}),
    ...(fetchOptions.headers as Record<string, string>),
  };

  const isFormData =
    fetchOptions.body instanceof FormData ||
    (typeof fetchOptions.body === 'object' &&
      fetchOptions.body !== null &&
      (typeof (fetchOptions.body as any).append === 'function' ||
        Array.isArray((fetchOptions.body as any)._parts)));

  if (!isFormData) {
    if (!headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
  } else {
    delete headers['Content-Type'];
    delete headers['content-type'];
  }

  // If authToken is not yet set in JS memory, attempt to load it from persistent storage
  if (!authToken && !endpoint.includes('/api/auth/login') && !endpoint.includes('/api/auth/register')) {
    try {
      const persistedToken = await tokenStorage.getToken();
      if (persistedToken) {
        authToken = persistedToken;
      }
    } catch (_) {}
  }

  if (authToken) {
    headers['Authorization'] = `Bearer ${authToken}`;
  }

  for (const name of Object.keys(headers)) headers[name] = toHeaderValue(String(headers[name]));

  let response: Response;
  try {
    response = await fetch(url, {
      ...fetchOptions,
      headers,
    });
  } catch (err: any) {
    if (onNetworkErrorCallback) {
      // Path only, no query string, for the connection-problem details on the device.
      onNetworkErrorCallback(endpoint.split('?')[0]);
    }
    const errMsg = translate('apiErrors.network');
    throw new ApiError(errMsg, 0, err);
  }

  // Universal 401 interceptor (excluding login/register auth endpoints and requests with skipAuthInterceptor).
  // A 401 here only triggers logout if an Authorization header was actually sent and the token was rejected.
  // A request sent without a token must NEVER wipe the stored session!
  const hadAuthHeader = Boolean(headers['Authorization']);
  if (response.status === 401 && hadAuthHeader && !endpoint.includes('/api/auth/') && !skipAuthInterceptor) {
    let reason: string | undefined;
    try {
      const cloned = response.clone();
      const payload = await cloned.json();
      reason = payload?.code || payload?.error;
    } catch (_) {}

    // Never trigger session logout if the error was just NO_TOKEN
    if (reason !== 'NO_TOKEN' && reason !== 'No token provided') {
      if (onUnauthorizedCallback) {
        onUnauthorizedCallback(reason);
      }
    }
  }

  // 429 Rate Limit Interceptor
  if (response.status === 429) {
    const rateLimitText = await response.text().catch(() => 'Rate limit exceeded');
    let message = translate('apiErrors.rateLimit');
    try {
      const parsed = JSON.parse(rateLimitText);
      if (parsed?.error || parsed?.message) {
        message = parsed.error || parsed.message;
      }
    } catch (_) {}

    if (onRateLimitCallback) {
      onRateLimitCallback(message);
    }
    throw new ApiError(message, 429);
  }

  if (!response.ok) {
    const errorText = await response.text().catch(() => 'Network response was not ok');
    let message = errorText || `HTTP ${response.status}`;
    let errData: any = null;
    try {
      const jsonErr = JSON.parse(errorText);
      errData = jsonErr;
      if (jsonErr && (jsonErr.error || jsonErr.message)) {
        message = jsonErr.error || jsonErr.message;
      }
    } catch (_) {
      if (errorText.includes('Cannot POST') || errorText.includes('<!DOCTYPE') || response.status === 404) {
        message = translate('apiErrors.notFound');
      }
    }
    throw new ApiError(message, response.status, errData);
  }

  const contentType = response.headers.get('content-type');
  if (contentType && contentType.includes('application/json')) {
    return response.json() as Promise<T>;
  }

  return {} as T;
}
