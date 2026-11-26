import { API_BASE_URL } from '../config.js';

export function apiUrl(route) {
  const base = API_BASE_URL.trim().replace(/\/$/, '');
  if (!base && typeof location !== 'undefined' && /(^|\.)github\.io$/i.test(location.hostname)) {
    throw new Error('Для просмотра требуется подключить сервер видео. GitHub Pages размещает только интерфейс.');
  }
  if (base && !/^https?:\/\//i.test(base)) throw new Error('Некорректный адрес сервера видео');
  return base + route;
}

export async function fetchApi(route, { signal, timeout = 35000 } = {}) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, timeout);
  try {
    const response = await fetch(apiUrl(route), { signal: controller.signal });
    if (response.status === 404) throw new Error('Сервер видео не найден. Локально откройте http://localhost:8080 после запуска node server.js. Для опубликованного сайта укажите API_BASE_URL.');
    if (!(response.headers.get('content-type') || '').includes('application/json')) throw new Error('Сервер видео ещё запускается или указан неверный адрес. Повторите попытку.');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `Ошибка сервера: HTTP ${response.status}`);
    return data;
  } catch (error) {
    if (controller.signal.aborted) throw new Error(signal?.aborted ? 'Загрузка отменена' : 'Сервер видео не ответил за 35 секунд. Повторите попытку.');
    if (error instanceof TypeError) throw new Error('Нет соединения с сервером видео. Проверьте, что node server.js запущен и доступен.');
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}
