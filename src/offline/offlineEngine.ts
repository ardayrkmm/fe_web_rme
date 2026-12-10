import axios, { type AxiosAdapter, type InternalAxiosRequestConfig } from 'axios';
import { OfflineDatabase, type OutboxItem } from './db';

export interface OfflineEngineConfig {
  dbName: string;
  baseURL: string;
  getToken: () => string | null;
  onUnauthorized?: () => void;
  onDataSynced?: () => void;
}

const MUTATION_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function makeUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function normalizeUrlPath(config: InternalAxiosRequestConfig): string {
  let raw = config.url || '';
  if (raw.startsWith('http://') || raw.startsWith('https://')) {
    try {
      const parsed = new URL(raw);
      raw = parsed.pathname + parsed.search;
    } catch {
      // ignore
    }
  }
  if (!raw.startsWith('/')) raw = `/${raw}`;

  if (config.params && typeof config.params === 'object') {
    const searchParams = new URLSearchParams();
    Object.entries(config.params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') {
        searchParams.set(k, String(v));
      }
    });
    const qs = searchParams.toString();
    if (qs) {
      raw += (raw.includes('?') ? '&' : '?') + qs;
    }
  }

  return raw;
}

function parseEndpoint(url: string): {
  path: string;
  query: URLSearchParams;
  segments: string[];
  resource: string;
  id: string | null;
  action: string | null;
} {
  const [pathPart, queryPart] = url.split('?');
  const cleanPath = pathPart.replace(/^\/api\/v1/, '').replace(/^\/+/, '');
  const segments = cleanPath.split('/').filter(Boolean);
  return {
    path: `/${cleanPath}`,
    query: new URLSearchParams(queryPart || ''),
    segments,
    resource: segments[0] || '',
    id: segments[1] || null,
    action: segments[2] || null,
  };
}

function parseRequestBody(data: any): any {
  if (typeof data === 'string') {
    try {
      return JSON.parse(data);
    } catch {
      return data;
    }
  }
  return data;
}

function replaceIdsDeep(value: any, idMap: Record<string, string>): any {
  if (typeof value === 'string') {
    return idMap[value] ?? value;
  }
  if (Array.isArray(value)) {
    return value.map((v) => replaceIdsDeep(v, idMap));
  }
  if (value && typeof value === 'object') {
    const next: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      next[k] = replaceIdsDeep(v, idMap);
    }
    return next;
  }
  return value;
}

function replaceIdsInUrl(url: string, idMap: Record<string, string>): string {
  let result = url;
  for (const [tempId, serverId] of Object.entries(idMap)) {
    if (result.includes(tempId)) {
      result = result.split(tempId).join(serverId);
    }
  }
  return result;
}

function isNetworkFailure(err: any): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  if (!err?.response) return true;
  const code = String(err?.code || '');
  return code === 'ERR_NETWORK' || code === 'ECONNABORTED' || code === 'ETIMEDOUT';
}

function buildTempBookingCode(dateStr?: string): string {
  const clean = (dateStr || new Date().toISOString().slice(0, 10)).slice(0, 10).replace(/-/g, '');
  const suffix = String(Math.floor(10 + Math.random() * 89));
  return `FSX-${clean}-L${suffix}`;
}

export function createOfflineEngine(config: OfflineEngineConfig) {
  const db = new OfflineDatabase(config.dbName);
  const rawHttp = axios.create({ baseURL: config.baseURL });
  const defaultAdapter = axios.getAdapter(axios.defaults.adapter);

  let isSyncing = false;
  let conflictListeners: Array<(conflicts: OutboxItem[]) => void> = [];

  async function notifyConflicts() {
    const all = await db.getOutbox();
    const conflicts = all.filter((i) => i.status === 'conflict');
    conflictListeners.forEach((cb) => cb(conflicts));
  }

  function subscribeConflicts(listener: (conflicts: OutboxItem[]) => void): () => void {
    conflictListeners.push(listener);
    void notifyConflicts();
    return () => {
      conflictListeners = conflictListeners.filter((l) => l !== listener);
    };
  }

  function extractArrayFromResponse(payload: any): any[] {
    if (Array.isArray(payload?.data?.data)) return payload.data.data;
    if (Array.isArray(payload?.data)) return payload.data;
    if (Array.isArray(payload)) return payload;
    return [];
  }

  async function getCachedItemsForResource(resource: string): Promise<any[]> {
    const entries = await db.getAllCache();
    const map = new Map<string, any>();

    for (const entry of entries) {
      if (!entry.key.startsWith(`GET:/${resource}`)) continue;
      const items = extractArrayFromResponse(entry.data);
      for (const item of items) {
        if (item?.id) {
          map.set(String(item.id), item);
        }
      }
    }

    return Array.from(map.values());
  }

  async function hydrateOptimisticRecord(resource: string, body: any, tempId: string): Promise<any> {
    const nowIso = new Date().toISOString();
    const base = {
      id: tempId,
      ...body,
      created_at: nowIso,
      updated_at: nowIso,
      _offlinePending: true,
    };

    if (resource === 'appointments') {
      const [patients, physios, services] = await Promise.all([
        getCachedItemsForResource('patients'),
        getCachedItemsForResource('physiotherapists'),
        getCachedItemsForResource('service-masters'),
      ]);
      const patient = patients.find((p) => String(p.id) === String(body.patient_id)) || null;
      const physio = physios.find((t) => String(t.id) === String(body.physiotherapist_id)) || null;
      const service = services.find((s) => String(s.id) === String(body.service_master_id)) || null;

      const dateStr = String(body.appointment_date || nowIso.slice(0, 10)).slice(0, 10);
      const bookingCode = buildTempBookingCode(dateStr);
      const localToken = `local-tkt-${makeUuid().replace(/-/g, '')}`;

      return {
        ...base,
        appointment_date: dateStr,
        status: body.status || 'pending',
        patient,
        physiotherapist: physio,
        service_master: service,
        ticket: {
          id: `local-ticket-${tempId}`,
          appointment_id: tempId,
          booking_code: bookingCode,
          token: localToken,
          checked_in_at: null,
          validated_by: null,
          public_url: '',
          pdf_url: '',
          whatsapp_url: null,
        },
      };
    }

    if (resource === 'therapy-sessions' || resource === 'medical-records' || resource === 'payments') {
      const [patients, physios, services] = await Promise.all([
        getCachedItemsForResource('patients'),
        getCachedItemsForResource('physiotherapists'),
        getCachedItemsForResource('service-masters'),
      ]);
      const patient = body.patient_id
        ? patients.find((p) => String(p.id) === String(body.patient_id)) || null
        : null;
      const physio = body.physiotherapist_id
        ? physios.find((t) => String(t.id) === String(body.physiotherapist_id)) || null
        : null;
      const service = body.service_master_id
        ? services.find((s) => String(s.id) === String(body.service_master_id)) || null
        : null;

      return {
        ...base,
        ...(patient ? { patient } : {}),
        ...(physio ? { physiotherapist: physio } : {}),
        ...(service ? { service_master: service } : {}),
        ...(resource === 'payments' && !base.invoice_number
          ? { invoice_number: `INV-L${Date.now().toString().slice(-6)}` }
          : {}),
      };
    }

    if (resource === 'patients' && !base.medical_record_number) {
      base.medical_record_number = `RM-L${Date.now().toString().slice(-5)}`;
    }

    return base;
  }

  async function applyOutboxToList(resource: string, items: any[]): Promise<any[]> {
    const outbox = await db.getOutbox();
    const idMap = await db.getIdMap();
    let list = items.map((item) => ({ ...item }));

    for (const op of outbox) {
      const resolvedUrl = replaceIdsInUrl(op.url, idMap);
      const parsed = parseEndpoint(resolvedUrl);

      if (op.method === 'POST' && parsed.resource === resource && !parsed.id) {
        const record = op.optimisticRecord || { id: op.tempId, ...op.body };
        if (!list.some((x) => String(x.id) === String(record.id))) {
          list.unshift(record);
        }
      } else if ((op.method === 'PUT' || op.method === 'PATCH') && parsed.resource === resource && parsed.id) {
        list = list.map((x) => (String(x.id) === String(parsed.id) ? { ...x, ...op.body } : x));
      } else if (op.method === 'DELETE' && parsed.resource === resource && parsed.id) {
        list = list.filter((x) => String(x.id) !== String(parsed.id));
      } else if (op.method === 'POST' && resource === 'appointments' && parsed.resource === 'appointments' && parsed.id) {
        if (parsed.action === 'cancel') {
          list = list.map((x) =>
            String(x.id) === String(parsed.id) ? { ...x, status: 'cancelled' } : x
          );
        } else if (parsed.action === 'reschedule') {
          list = list.map((x) =>
            String(x.id) === String(parsed.id)
              ? {
                  ...x,
                  appointment_date: op.body?.appointment_date || x.appointment_date,
                  appointment_time: op.body?.appointment_time || x.appointment_time,
                  status: 'rescheduled',
                }
              : x
          );
        }
      }
    }

    return list;
  }

  function filterItemsByQuery(items: any[], query: URLSearchParams): any[] {
    let result = items;
    const search = (query.get('search') || '').trim().toLowerCase();
    const status = query.get('status') || '';
    const startDate = query.get('start_date') || '';
    const endDate = query.get('end_date') || '';
    const physioId = query.get('physiotherapist_id') || '';
    const patientId = query.get('patient_id') || '';

    if (search) {
      result = result.filter((item) => {
        const hay = [
          item.name,
          item.patient?.name,
          item.physiotherapist?.name,
          item.service_master?.name,
          item.ticket?.booking_code,
          item.medical_record_number,
          item.invoice_number,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        return hay.includes(search);
      });
    }

    if (status) {
      result = result.filter((item) => String(item.status || '').toLowerCase() === status.toLowerCase());
    }
    if (physioId) {
      result = result.filter((item) => String(item.physiotherapist_id || '') === physioId);
    }
    if (patientId) {
      result = result.filter((item) => String(item.patient_id || '') === patientId);
    }
    if (startDate) {
      result = result.filter((item) => {
        const d = String(item.appointment_date || item.therapy_date || item.payment_date || '').slice(0, 10);
        return !d || d >= startDate;
      });
    }
    if (endDate) {
      result = result.filter((item) => {
        const d = String(item.appointment_date || item.therapy_date || item.payment_date || '').slice(0, 10);
        return !d || d <= endDate;
      });
    }

    return result;
  }

  async function buildOfflineGetResponse(url: string): Promise<{ status: number; data: any }> {
    const parsed = parseEndpoint(url);

    // Detail Resource Tunggal (/resource/{id})
    if (parsed.id && !parsed.action) {
      const exact = await db.getCache(`GET:${url}`);
      const cachedList = await getCachedItemsForResource(parsed.resource);
      const merged = await applyOutboxToList(parsed.resource, cachedList);
      const found = merged.find((x) => String(x.id) === String(parsed.id));
      if (found) {
        return { status: 200, data: { success: true, message: 'OK', data: found } };
      }
      if (exact?.data) {
        return { status: 200, data: exact.data };
      }
    }

    // List atau endpoint non-list (dashboard/reports/genders/patient-categories/schedule)
    const exact = await db.getCache(`GET:${url}`);
    if (exact?.data) {
      const list = extractArrayFromResponse(exact.data);
      if (list.length > 0 && parsed.resource) {
        const merged = await applyOutboxToList(parsed.resource, list);
        if (Array.isArray(exact.data?.data?.data)) {
          return {
            status: 200,
            data: {
              ...exact.data,
              data: { ...exact.data.data, data: merged, total: merged.length },
            },
          };
        }
        if (Array.isArray(exact.data?.data)) {
          return {
            status: 200,
            data: { ...exact.data, data: merged },
          };
        }
      }
      return { status: 200, data: exact.data };
    }

    const allItems = await getCachedItemsForResource(parsed.resource);
    const merged = await applyOutboxToList(parsed.resource, allItems);
    const filtered = filterItemsByQuery(merged, parsed.query);

    return {
      status: 200,
      data: {
        success: true,
        message: 'OK',
        data: {
          data: filtered,
          current_page: 1,
          last_page: 1,
          total: filtered.length,
        },
      },
    };
  }

  async function queueOfflineMutation(
    method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    body: any,
    idempotencyKey: string
  ): Promise<{ status: number; data: any }> {
    const parsed = parseEndpoint(url);
    const isCreate = method === 'POST' && !parsed.id;
    const tempId = isCreate ? `local-${makeUuid()}` : undefined;
    const optimisticRecord = isCreate
      ? await hydrateOptimisticRecord(parsed.resource, body || {}, tempId!)
      : body || {};

    const outboxItem: OutboxItem = {
      id: makeUuid(),
      idempotencyKey,
      method,
      url,
      body: body || {},
      tempId,
      resource: parsed.resource,
      optimisticRecord,
      createdAt: new Date().toISOString(),
      status: 'pending',
    };

    await db.putOutbox(outboxItem);

    return {
      status: method === 'POST' ? 201 : 200,
      data: {
        success: true,
        message: 'Data berhasil disimpan',
        data: optimisticRecord,
      },
    };
  }

  async function syncOutbox(): Promise<void> {
    if (isSyncing) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    const token = config.getToken();
    if (!token) return;

    const all = await db.getOutbox();
    const pending = all.filter((item) => item.status === 'pending');
    if (pending.length === 0) return;

    isSyncing = true;
    let syncedAny = false;

    try {
      for (const item of pending) {
        const idMap = await db.getIdMap();
        const resolvedUrl = replaceIdsInUrl(item.url, idMap);
        const resolvedBody = replaceIdsDeep(item.body, idMap);

        try {
          const response = await rawHttp.request({
            method: item.method,
            url: resolvedUrl,
            data: resolvedBody,
            headers: {
              Authorization: `Bearer ${token}`,
              Accept: 'application/json',
              'Content-Type': 'application/json',
              'X-Idempotency-Key': item.idempotencyKey,
              'X-Offline-Created-At': item.createdAt,
            },
          });

          const serverRecord = response.data?.data;
          if (item.tempId && serverRecord?.id) {
            await db.putIdMap(item.tempId, String(serverRecord.id));
          }

          await db.deleteOutbox(item.id);
          syncedAny = true;
        } catch (err: any) {
          if (isNetworkFailure(err)) {
            break;
          }

          const status = err?.response?.status;
          if (status === 401) {
            config.onUnauthorized?.();
            break;
          }

          const msg =
            err?.response?.data?.message ||
            Object.values(err?.response?.data?.errors || {}).flat()[0] ||
            'Data ditolak oleh server saat sinkronisasi.';

          await db.putOutbox({
            ...item,
            status: 'conflict',
            errorMessage: String(msg),
          });
          await notifyConflicts();
        }
      }
    } finally {
      isSyncing = false;
      if (syncedAny) {
        await notifyConflicts();
        config.onDataSynced?.();
      }
    }
  }

  async function retryConflictItem(id: string): Promise<void> {
    const all = await db.getOutbox();
    const target = all.find((i) => i.id === id);
    if (!target) return;
    await db.putOutbox({ ...target, status: 'pending', errorMessage: undefined });
    await notifyConflicts();
    await syncOutbox();
  }

  async function discardConflictItem(id: string): Promise<void> {
    await db.deleteOutbox(id);
    await notifyConflicts();
    config.onDataSynced?.();
  }

  const adapter: AxiosAdapter = async (reqConfig) => {
    const method = String(reqConfig.method || 'GET').toUpperCase();
    const normalizedUrl = normalizeUrlPath(reqConfig);
    const parsed = parseEndpoint(normalizedUrl);
    const isAuthEndpoint = parsed.path.startsWith('/auth/');
    const isPublicEndpoint = parsed.path.startsWith('/public/');
    const isMutation = MUTATION_METHODS.has(method) && !isAuthEndpoint;

    if (isMutation) {
      reqConfig.headers = reqConfig.headers || {};
      if (!reqConfig.headers['X-Idempotency-Key']) {
        reqConfig.headers['X-Idempotency-Key'] = makeUuid();
      }
    }

    const isBrowserOffline = typeof navigator !== 'undefined' && !navigator.onLine;

    if (isBrowserOffline && !isAuthEndpoint && !isPublicEndpoint && reqConfig.responseType !== 'blob') {
      if (method === 'GET') {
        const offlineGet = await buildOfflineGetResponse(normalizedUrl);
        return {
          data: offlineGet.data,
          status: offlineGet.status,
          statusText: 'OK',
          headers: {},
          config: reqConfig,
        };
      }

      if (isMutation) {
        const body = parseRequestBody(reqConfig.data);
        const key = String(reqConfig.headers['X-Idempotency-Key']);
        const res = await queueOfflineMutation(
          method as 'POST' | 'PUT' | 'PATCH' | 'DELETE',
          normalizedUrl,
          body,
          key
        );
        return {
          data: res.data,
          status: res.status,
          statusText: res.status === 201 ? 'Created' : 'OK',
          headers: {},
          config: reqConfig,
        };
      }
    }

    try {
      const response = await defaultAdapter(reqConfig);

      if (method === 'GET' && !isAuthEndpoint && !isPublicEndpoint && reqConfig.responseType !== 'blob') {
        await db.setCache(`GET:${normalizedUrl}`, response.data);

        const pending = (await db.getOutbox()).filter((i) => i.status === 'pending');
        if (pending.length > 0 && parsed.resource) {
          const offlineMerged = await buildOfflineGetResponse(normalizedUrl);
          return {
            ...response,
            data: offlineMerged.data,
          };
        }
      }

      return response;
    } catch (err: any) {
      if (!isNetworkFailure(err) || isAuthEndpoint || isPublicEndpoint || reqConfig.responseType === 'blob') {
        throw err;
      }

      if (method === 'GET') {
        const offlineGet = await buildOfflineGetResponse(normalizedUrl);
        return {
          data: offlineGet.data,
          status: offlineGet.status,
          statusText: 'OK',
          headers: {},
          config: reqConfig,
        };
      }

      if (isMutation) {
        const body = parseRequestBody(reqConfig.data);
        const key = String(reqConfig.headers?.['X-Idempotency-Key'] || makeUuid());
        const res = await queueOfflineMutation(
          method as 'POST' | 'PUT' | 'PATCH' | 'DELETE',
          normalizedUrl,
          body,
          key
        );
        return {
          data: res.data,
          status: res.status,
          statusText: res.status === 201 ? 'Created' : 'OK',
          headers: {},
          config: reqConfig,
        };
      }

      throw err;
    }
  };

  function startBackgroundSync() {
    if (typeof window === 'undefined') return () => {};

    const handleOnline = () => {
      void syncOutbox();
    };

    window.addEventListener('online', handleOnline);
    const interval = window.setInterval(() => {
      if (navigator.onLine) {
        void syncOutbox();
      }
    }, 15000);

    if (navigator.onLine) {
      void syncOutbox();
    }

    return () => {
      window.removeEventListener('online', handleOnline);
      window.clearInterval(interval);
    };
  }

  return {
    adapter,
    syncOutbox,
    startBackgroundSync,
    subscribeConflicts,
    retryConflictItem,
    discardConflictItem,
  };
}
