function plural(n, forms) { const a = n % 100, b = n % 10; return forms[a >= 11 && a <= 14 ? 2 : b === 1 ? 0 : b >= 2 && b <= 4 ? 1 : 2]; }
export function formatDuration(value) {
  const minutes = Math.max(0, Math.floor(Number.parseFloat(value) || 0));
  const h = Math.floor(minutes / 60), m = minutes % 60;
  const parts = [];
  if (h) parts.push(`${h} ${plural(h, ['час', 'часа', 'часов'])}`);
  if (m || !h) parts.push(`${m} ${plural(m, ['минута', 'минуты', 'минут'])}`);
  return parts.join(' ');
}

export function formatPlaybackTime(value) {
  const seconds = Number.isFinite(Number(value)) ? Math.max(0, Math.floor(Number(value))) : 0;
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map(n => String(n).padStart(2, '0')).join(':');
}
