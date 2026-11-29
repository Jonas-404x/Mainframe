import type { ApiError } from '@mainframe/shared';

export class ApiErrorException extends Error implements ApiError {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status: number) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** JSON-Aufruf gegen das Backend. Fehler kommen als ApiErrorException mit deutscher Meldung. */
export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      credentials: 'same-origin',
      ...init,
      headers: init.body ? { 'content-type': 'application/json', ...init.headers } : init.headers,
    });
  } catch {
    throw new ApiErrorException('offline', 'Mainframe ist gerade nicht erreichbar.', 0);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const data = text ? JSON.parse(text) : undefined;
  if (!res.ok) {
    const err = (data ?? {}) as Partial<ApiError>;
    throw new ApiErrorException(err.code ?? 'error', err.message ?? `Fehler ${res.status}`, res.status);
  }
  return data as T;
}

export const post = <T = void>(path: string, body?: unknown) =>
  api<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });

export function errorText(err: unknown): string {
  return err instanceof Error ? err.message : 'Da ist was schiefgelaufen.';
}

/** Datei hochladen mit Fortschritt (fetch kann das nicht). Antwort und Fehler wie bei api(). */
export function uploadFile<T>(path: string, file: Blob, opts: { contentType: string; onProgress?: (fraction: number) => void; method?: string }): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(opts.method ?? 'PUT', path);
    xhr.withCredentials = true;
    xhr.setRequestHeader('content-type', opts.contentType);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) opts.onProgress?.(e.loaded / e.total);
    };
    xhr.onerror = () => reject(new ApiErrorException('offline', 'Mainframe ist gerade nicht erreichbar.', 0));
    xhr.onload = () => {
      let data: unknown;
      try {
        data = xhr.responseText ? JSON.parse(xhr.responseText) : undefined;
      } catch {
        data = undefined;
      }
      if (xhr.status >= 200 && xhr.status < 300) return resolve(data as T);
      const err = (data ?? {}) as Partial<ApiError>;
      reject(new ApiErrorException(err.code ?? 'error', err.message ?? `Fehler ${xhr.status}`, xhr.status));
    };
    xhr.send(file);
  });
}
