/* Dates in words, always with the ordinal ending: January 25th, never
   January 25. (Adam's rule, Dec 2026.) */
export function ordinal(n) {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return n + (teen ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
}

/* 'Monday, January 25th, 2027' from a YYYY-MM-DD string, or from the Date the
   database driver may hand back for a date column. */
export function longDate(value, missing) {
  const text = value instanceof Date && !isNaN(value) ? value.toISOString() : String(value || '');
  const m = text.slice(0, 10).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return missing;
  const d = new Date(m[0] + 'T12:00:00Z');
  const part = opts => d.toLocaleDateString('en-US', { ...opts, timeZone: 'UTC' });
  return part({ weekday: 'long' }) + ', ' + part({ month: 'long' }) + ' ' + ordinal(d.getUTCDate()) + ', ' + m[1];
}
