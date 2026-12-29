import { randomUUID } from 'node:crypto';
import { getSql, json, clientMeta, publicHandler } from '../lib/db.mjs';
import { NASHVILLE_TERMS_VERSION } from '../lib/terms.mjs';
import { buildAgreementPdf } from '../lib/pdf.mjs';
import { sendEmail, notifyRecipients } from '../lib/email.mjs';
import { longDate } from '../lib/dates.mjs';
import { addDays, classDay, closesOn, monthName, signupOpen } from '../lib/mondays.mjs';

/* Sign-up from a public month page (/mondays-jan and so on).

   A private link starts with a training staff created. Here the contractor
   brings the company, so signing creates the training and its agreement
   together, and from then on it is an ordinary training: same token page, same
   crew waivers, same row in /admin/. */

const EMAIL_RE = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;
const LINK_RE = /https?:|www\.|:\/\//i;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;
const MAX_SIG_BYTES = 2_000_000;
const MAX_TYPED_SIG = 120;
/* A person signs once, an office a few times. The daily ceiling is above a full
   class of 20 and keeps a flood from becoming a flood of email. */
const MAX_PER_IP_PER_DAY = 5;
const MAX_PER_DAY = 40;

function siteBase() {
  return (process.env.SITE_BASE_URL || process.env.URL || 'https://onboarding.roof-mri.com')
    .replace(/\/$/, '');
}

/* Previews carry the live site's database and mail settings, so a practice
   signature there would be a real record and a real email. Only the production
   deploy may write; everything else runs the same checks and hands the PDF
   straight back. */
function isLive(req, context) {
  const deploy = context?.deploy?.context;
  if (deploy) return deploy === 'production';
  try {
    return new URL(req.url).host === new URL(siteBase()).host;
  } catch {
    return false;
  }
}

/* These values are printed in emails sent from a ReDry address, so they have to
   read like a name and never like an advert. */
function plain(value, max) {
  const text = String(value || '').trim();
  return text.length >= 2 && text.length <= max && !CONTROL_RE.test(text) && !LINK_RE.test(text)
    ? text : null;
}

export default publicHandler(async (req, context) => {
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);

  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'invalid JSON body' }, 400);
  }
  if (!body || typeof body !== 'object') return json({ error: 'invalid JSON body' }, 400);

  /* A field people never see. Only a form-filling script completes it. */
  if (body.extra) return json({ error: 'sign-up could not be completed' }, 400);

  const company = plain(body.company, 120);
  const signerName = plain(body.signer_name, 100);
  const signerTitle = plain(body.signer_title, 80);
  const signerEmail = String(body.signer_email || '').trim();
  const sigType = body.sig_type === 'type' ? 'type' : 'draw';
  const sigData = String(body.sig_data || '');

  if (!company || !signerName || !signerTitle) {
    return json({ error: 'company, full name and title are required, in plain text with no web links' }, 400);
  }
  if (signerEmail.length > 200 || !EMAIL_RE.test(signerEmail)) {
    return json({ error: 'a valid email is required' }, 400);
  }
  if (body.consent_electronic !== true || body.consent_terms !== true) {
    return json({ error: 'both boxes must be checked to sign' }, 400);
  }
  if (sigType === 'draw'
    ? (sigData.length > MAX_SIG_BYTES || !sigData.startsWith('data:image/png;base64,'))
    : !plain(sigData, MAX_TYPED_SIG)) {
    return json({ error: 'missing or oversized signature' }, 400);
  }

  const day = classDay(body.class_date);
  if (!day) return json({ error: 'that is not a class date, reload the page and try again' }, 409);
  const month = monthName(day);
  if (!signupOpen(day)) {
    return json({ error: `sign-up for the ${month} class closed on ${longDate(closesOn(day))}`, closed: true }, 409);
  }
  const version = NASHVILLE_TERMS_VERSION;
  if (body.terms_version !== version) {
    return json({ error: 'the agreement has been updated, reload the page to read the current one' }, 409);
  }

  const { ip, userAgent } = clientMeta(req, context);
  const signer = { name: signerName, title: signerTitle, email: signerEmail };
  const training = {
    token: randomUUID().replaceAll('-', '').slice(0, 12),
    company,
    training_date: day,
    meet_location: '8:00 AM, ABC Supply off Elm Hill',
    trainer: 'Adam Capps',
    package: '',
    format: 'nashville',
  };
  const pdfFor = signedAt => buildAgreementPdf({
    training, signer, sigType, sigData, signedAt, ip, userAgent, termsVersion: version,
  });

  if (!isLive(req, context)) {
    const signedAt = new Date().toISOString();
    const pdf = await pdfFor(signedAt);
    return json({
      ok: true,
      preview: true,
      signed_at: signedAt,
      terms_version: version,
      pdf: Buffer.from(pdf).toString('base64'),
    });
  }

  const sql = getSql();
  if (!sql) return json({ error: 'database not configured' }, 503);

  const [{ from_ip: fromIp, total }] = await sql`
    select count(*) filter (where a.ip = ${ip})::int as from_ip, count(*)::int as total
      from agreements a join trainings t on t.id = a.training_id
     where t.format = 'nashville' and a.signed_at > now() - interval '1 day'`;
  if ((ip && fromIp >= MAX_PER_IP_PER_DAY) || total >= MAX_PER_DAY) {
    console.warn(`mondays sign-up refused by limit: ${fromIp} from this address, ${total} today`);
    return json({ error: 'too many sign-ups right now, please email us and we will get you in' }, 429);
  }

  /* One statement writes both rows, so there is never a training without its
     signature. The lock makes a double click or a second tab wait its turn and
     then find the first sign-up, instead of both going in. */
  const [, created] = await sql.transaction([
    sql`select pg_advisory_xact_lock(hashtext('mondays-signup'))`,
    sql`
      with t as (
        insert into trainings
          (token, company, contact_name, contact_email, training_date, meet_location,
           trainer, package, format, status)
        select ${training.token}, ${company}, ${signerName}, ${signerEmail}, ${day}::date,
               ${training.meet_location}, ${training.trainer}, ${training.package}, 'nashville', 'agreement_signed'
         where not exists (
           select 1 from trainings
            where lower(contact_email) = lower(${signerEmail})
              and training_date = ${day}::date
              and status <> 'cancelled')
        returning id
      )
      insert into agreements
        (training_id, signer_name, signer_title, signer_email, sig_type, sig_data, ip, user_agent, terms_version)
      select id, ${signerName}, ${signerTitle}, ${signerEmail}, ${sigType}, ${sigData}, ${ip}, ${userAgent}, ${version}
        from t
      returning training_id, signed_at`,
  ]);
  const agreement = created[0];
  if (!agreement) {
    /* The link itself is not returned: anyone can type someone else's email. */
    return json({
      error: `there is already a ${month} sign-up under this email. Use the private link in your email from Roof MRI`,
      duplicate: true,
    }, 409);
  }

  /* The signature is stored. Everything below is best effort, and each piece
     stands alone so one failure cannot silence the others. */
  const signedAt = new Date(agreement.signed_at).toISOString();
  const dates = `${longDate(day)} and ${longDate(addDays(day, 1))}`;
  const pageLink = `${siteBase()}/training/${training.token}`;

  let attachments = [];
  try {
    attachments = [{
      filename: `Roof-MRI-Training-Agreement-${month}-${training.token}.pdf`,
      content: await pdfFor(signedAt),
    }];
  } catch (err) {
    console.error('sign-up PDF failed', err);
  }

  let emailed = false;
  try {
    emailed = await sendEmail({
      to: signerEmail,
      subject: `${month} MRI Training: your signed agreement (${company})`,
      text:
        `Hi ${signerName},\n\n` +
        `You signed the Roof MRI Training Agreement for ${company}, for the ${month} class.\n\n` +
        `Class: ${dates}, Nashville, TN\n\n` +
        (attachments.length
          ? `A PDF copy is attached for your records.\n\n`
          : `We could not attach your PDF copy. Reply to this email and we will send it.\n\n`) +
        `Next step: add your crew so each person can sign their field waiver ` +
        `before class. Do that on your own training page:\n\n` +
        `${pageLink}\n\n` +
        `Field rule: no signed waiver, no roof.\n\n` +
        `Wrong month, or anything else to fix? Just reply to this email.\n\n` +
        `Roof MRI / ReDry LLC`,
      attachments,
    }) && attachments.length > 0;
  } catch (err) {
    console.error('sign-up email failed', err);
  }

  try {
    const [{ same }] = await sql`
      select count(*)::int as same from trainings
       where lower(company) = lower(${company}) and training_date = ${day}::date
         and status <> 'cancelled' and id <> ${agreement.training_id}`;
    await sendEmail({
      to: notifyRecipients(),
      subject: `${month} class sign-up: ${company}`,
      text:
        `${signerName} (${signerTitle}, ${signerEmail}) signed up ${company} for the ${month} class ` +
        `and signed the Training Agreement on the public page.\n\n` +
        `Class: ${dates}\n` +
        `Payment: none taken here. This is a signed agreement, not a paid seat.\n` +
        (same ? `Check this one: ${company} already has another ${month} training on file.\n` : '') +
        (emailed ? '' : `Their copy did not go out by email. Please send it to them.\n`) +
        `\nTheir page: ${pageLink}\n\n` +
        `Signed at: ${signedAt}\nTerms version: ${version}\nIP: ${ip || 'unavailable'}`,
      attachments,
    });
  } catch (err) {
    console.error('sign-up notice failed', err);
  }

  return json({
    ok: true,
    token: training.token,
    signed_at: agreement.signed_at,
    terms_version: version,
    emailed,
  }, 201);
});

export const config = {
  path: '/api/mondays/signup',
  /* Stops hammering before it reaches the database. */
  rateLimit: { windowLimit: 10, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
