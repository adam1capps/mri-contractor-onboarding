/* Names the month in the page title and link preview for the MRI Mondays pages.
   Texting apps read the raw HTML and never run the page's own script, so
   without this every month's link previews with the same generic title.
   Dates follow the same rule as the page: last Monday of the month, from
   January 2027; /mondays is the next class. Keep in step with showMondays(). */
const KEYS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const YEAR = 2027;
const DAY = 86400000;
const ordinal = n => n + (n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');

function lastMonday(year, month) {
  const d = new Date(Date.UTC(year, month + 1, 0));
  return new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * DAY);
}

export function classFor(pathname, now = new Date()) {
  const m = pathname.match(/^\/mondays(?:-([a-z]{3}))?\/?$/i);
  if (!m) return null;
  if (m[1]) {
    const i = KEYS.indexOf(m[1].toLowerCase());
    return i < 0 ? null : lastMonday(YEAR, i);
  }
  /* Six hours back approximates Nashville's calendar day. */
  const today = new Date(now.getTime() - 6 * 3600000);
  let d = lastMonday(YEAR, 0);
  for (let i = 1; today.getTime() >= d.getTime() + 2 * DAY; i++) d = lastMonday(YEAR, i);
  return d;
}

export function retitle(html, monday) {
  const label = d => NAMES[d.getUTCMonth()] + ' ' + ordinal(d.getUTCDate());
  const title = 'MRI Training / ' + NAMES[monday.getUTCMonth()];
  const text = 'Monday, ' + label(monday) + ' and Tuesday, ' + label(new Date(monday.getTime() + DAY)) + '. Nashville, TN.';
  return html
    .replace(/<title>[^<]*<\/title>/, '<title>' + title + '</title>')
    .replace(/(<meta name="description" content=")[^"]*/, '$1' + text)
    .replace(/(<meta property="og:title" content=")[^"]*/, '$1' + title)
    .replace(/(<meta property="og:description" content=")[^"]*/, '$1' + text);
}

export default async (request, context) => {
  const response = await context.next();
  const monday = classFor(new URL(request.url).pathname);
  if (!monday || response.status !== 200 || !(response.headers.get('content-type') || '').includes('text/html')) return response;
  const headers = new Headers(response.headers);
  ['content-length', 'content-encoding', 'etag'].forEach(h => headers.delete(h));
  return new Response(retitle(await response.text(), monday), { status: 200, headers });
};

export const config = {
  path: ['/mondays', ...KEYS.map(k => '/mondays-' + k)],
  /* If this ever fails, serve the page with its generic title. */
  onError: 'bypass'
};
