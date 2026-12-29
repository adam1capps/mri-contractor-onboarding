/* Class dates and the sign-up window for the public MRI Mondays pages.

   Class is the last Monday of the month, starting January 25th, 2027. Sign-up
   stays open through the third day before class (Adam, Dec 23rd 2026). "Today"
   is the calendar day in Nashville, so a contractor on the west coast and one
   in New York see the same cutoff. training/index.html works out the same dates
   for display; this module is what decides. */

export const FIRST_CLASS = '2027-01-25';
export const CLOSES_DAYS_BEFORE = 3;
const DAY = 86400000;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July',
  'August', 'September', 'October', 'November', 'December'];

const iso = d => d.toISOString().slice(0, 10);
const noon = day => new Date(day + 'T12:00:00Z');

export function addDays(day, n) {
  return iso(new Date(noon(day).getTime() + n * DAY));
}

export function lastMonday(year, month) {
  const d = new Date(Date.UTC(year, month + 1, 0, 12));
  return iso(new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY));
}

export function nashvilleToday(now = new Date()) {
  return now.toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
}

/* A real class day, or null. The page sends the date it showed the signer;
   anything that is not a class we hold is refused rather than corrected, so
   nobody can end up signed for a month they did not see. */
export function classDay(value) {
  const day = String(value || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < FIRST_CLASS) return null;
  const year = Number(day.slice(0, 4));
  const month = Number(day.slice(5, 7)) - 1;
  if (month < 0 || month > 11) return null;
  return lastMonday(year, month) === day ? day : null;
}

export function closesOn(day) {
  return addDays(day, -CLOSES_DAYS_BEFORE);
}

export function signupOpen(day, today = nashvilleToday()) {
  return today <= closesOn(day);
}

export function monthName(day) {
  return MONTHS[Number(day.slice(5, 7)) - 1];
}
