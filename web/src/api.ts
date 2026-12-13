import { inTelegram, tg } from './tg.ts';

export class ApiError extends Error {
  status: number;
  field?: string;
  details?: any;
  constructor(status: number, message: string, field?: string, details?: any) {
    super(message);
    this.status = status;
    this.field = field;
    this.details = details;
  }
}

let demoRole: 'customer' | 'seller' = (localStorage.getItem('demoRole') as 'seller') || 'customer';
let demoEnabled = false;

export function setDemo(enabled: boolean) {
  demoEnabled = enabled;
}
export function setDemoRole(role: 'customer' | 'seller') {
  demoRole = role;
  localStorage.setItem('demoRole', role);
}
export function getDemoRole() {
  return demoRole;
}

function authHeader(): Record<string, string> {
  if (inTelegram) return { Authorization: `tma ${tg.initData()}` };
  if (demoEnabled) return { Authorization: `demo ${demoRole}` };
  return {};
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; raw?: Blob } = {}): Promise<T> {
  const headers: Record<string, string> = { ...authHeader() };
  let body: BodyInit | undefined;
  if (opts.raw) {
    body = opts.raw;
    headers['Content-Type'] = opts.raw.type || 'application/octet-stream';
  } else if (opts.body !== undefined) {
    body = JSON.stringify(opts.body);
    headers['Content-Type'] = 'application/json';
  }
  let res: Response;
  try {
    res = await fetch(path, { method: opts.method || (body ? 'POST' : 'GET'), headers, body });
  } catch {
    throw new ApiError(0, 'Нет связи с сервером. Проверьте интернет');
  }
  if (res.status === 204) return undefined as T;
  const data = res.headers.get('content-type')?.includes('json') ? await res.json() : null;
  if (!res.ok) throw new ApiError(res.status, data?.error || 'Что-то пошло не так', data?.field, data?.details);
  return data as T;
}

export async function apiBlob(path: string): Promise<Blob> {
  const res = await fetch(path, { headers: authHeader() });
  if (!res.ok) throw new ApiError(res.status, 'Не удалось скачать файл');
  return res.blob();
}

export const imageUrl = (id: number) => `/api/images/${id}`;
