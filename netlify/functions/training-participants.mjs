import { getSql, json, clientMeta, publicHandler } from '../lib/db.mjs';
import { sendEmail } from '../lib/email.mjs';
import { randomUUID } from 'node:crypto';

const EMAIL_RE = /.+@.+\..+/;
const MAX_CREW = 50;

/* The training link gets forwarded around a contractor's office. The roster
   only needs enough of the address to tell two people apart, so the public
   read returns a masked form rather than the crew's full contact list. */
function maskEmail(email) {
  const [user, domain] = String(email).split('@');
  if (!domain) return '';
  const head = user.slice(0, 1);
  return `${head}${'*'.repeat(Math.max(user.length - 1, 1))}@${domain}`;
}

function siteBase() {
  return (process.env.SITE_BASE_URL || process.env.URL || 'https://onboarding.roof-mri.com')
    .replace(/\/$/, '');
}

export default publicHandler(async (req, context) => {
  const sql = getSql();
  if (!sql) return json({ error: 'database not configured' }, 503);

  const { token } = context.params;
  const [training] = await sql`select * from trainings where token = ${token}`;
  if (!training) return json({ error: 'training not found' }, 404);

  if (req.method === 'GET') {
    const rows = await sql`
      select name, email, waiver_token, waiver_signed_at
      from participants where training_id = ${training.id} order by id`;
    return json({
      participants: rows.map(r => ({
        name: r.name,
        email: maskEmail(r.email),
        waiver_token: r.waiver_token,
        signed: !!r.waiver_signed_at,
        waiver_signed_at: r.waiver_signed_at,
      })),
    });
  }

  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  /* Roster only unlocks once the company agreement is executed
     (Agreement Section 5(a) drives the waiver requirement). */
  const [agreement] = await sql`
    select id from agreements where training_id = ${training.id} limit 1`;
  if (!agreement) return json({ error: 'agreement must be signed before adding participants' }, 409);

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'invalid JSON body' }, 400);
  }
  const name = String(body.name || '').trim();
  const email = String(body.email || '').trim();
  if (name.length < 2 || !EMAIL_RE.test(email)) {
    return json({ error: 'participant name and a valid email are required' }, 400);
  }
  /* The name is printed in an email from a ReDry address, and anyone can now
     reach a roster by signing up on a month page. */
  if (name.length > 100 || email.length > 200 || /https?:|www\.|:\/\//i.test(name)) {
    return json({ error: 'enter the trainee\'s name in plain text, with no web links' }, 400);
  }

  const [{ crew }] = await sql`
    select count(*)::int as crew from participants where training_id = ${training.id}`;
  if (crew >= MAX_CREW) {
    return json({ error: `This roster is capped at ${MAX_CREW} trainees. Contact ReDry if you need more.` }, 409);
  }

  /* Adding the same person twice creates a second waiver token that nobody
     will ever sign, so the crew never reads as fully signed and the "all
     waivers in" notification never fires. Return the row they already have. */
  const [existing] = await sql`
    select name, email, waiver_token, waiver_signed_at from participants
     where training_id = ${training.id} and lower(email) = lower(${email})
     limit 1`;
  if (existing) {
    return json({
      ok: true,
      already_added: true,
      participant: {
        name: existing.name,
        email: existing.email,
        waiver_token: existing.waiver_token,
        signed: Boolean(existing.waiver_signed_at),
      },
      link: `${siteBase()}/training/${token}/w/${existing.waiver_token}`,
    });
  }

  const waiverToken = randomUUID().replaceAll('-', '').slice(0, 12);
  await sql`
    insert into participants (training_id, name, email, waiver_token)
    values (${training.id}, ${name}, ${email}, ${waiverToken})`;

  const link = `${siteBase()}/training/${token}/w/${waiverToken}`;
  try {
    await sendEmail({
      to: email,
      subject: `Sign your Roof MRI field waiver (${training.company})`,
      text:
        `Hi ${name},\n\n` +
        `You're on the roster for Roof MRI Certification Training with ${training.company}. ` +
        `Before we step on a roof, every participant signs a short field waiver.\n\n` +
        `Sign yours here: ${link}\n\n` +
        `Field rule on training day: no signed waiver, no roof.\n\n` +
        `Roof MRI / ReDry LLC`,
    });
  } catch (err) {
    console.error('waiver invite email failed', err);
  }

  const { ip } = clientMeta(req, context);
  console.log(`participant added by ${ip}: ${name} <${email}> for ${token}`);

  return json({
    ok: true,
    participant: { name, email, waiver_token: waiverToken, signed: false },
    link,
  });
});

export const config = { path: '/api/training/:token/participants' };
