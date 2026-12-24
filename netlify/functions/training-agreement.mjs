import { getSql, json, clientMeta, publicHandler } from '../lib/db.mjs';
import { termsVersion } from '../lib/terms.mjs';
import { buildAgreementPdf } from '../lib/pdf.mjs';
import { sendEmail, notifyRecipients } from '../lib/email.mjs';

const EMAIL_RE = /.+@.+\..+/;
const MAX_SIG_BYTES = 2_000_000;

function siteBase() {
  return (process.env.SITE_BASE_URL || process.env.URL || 'https://onboarding.roof-mri.com')
    .replace(/\/$/, '');
}

export default publicHandler(async (req, context) => {
  if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
  const sql = getSql();
  if (!sql) return json({ error: 'database not configured' }, 503);

  const { token } = context.params;
  let body;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'invalid JSON body' }, 400);
  }

  const signerName = String(body.signer_name || '').trim();
  const signerTitle = String(body.signer_title || '').trim();
  const signerEmail = String(body.signer_email || '').trim();
  const sigType = body.sig_type === 'type' ? 'type' : 'draw';
  const sigData = String(body.sig_data || '');

  if (signerName.length < 2 || signerTitle.length < 2 || !EMAIL_RE.test(signerEmail)) {
    return json({ error: 'signer name, title, and a valid email are required' }, 400);
  }
  if (!sigData || sigData.length > MAX_SIG_BYTES) {
    return json({ error: 'missing or oversized signature' }, 400);
  }
  if (sigType === 'draw' && !sigData.startsWith('data:image/png;base64,')) {
    return json({ error: 'drawn signature must be a PNG data URL' }, 400);
  }
  const [training] = await sql`select * from trainings where token = ${token}`;
  if (!training) return json({ error: 'training not found' }, 404);

  /* The terms depend on the format, so the version is checked once the
     training is known. */
  const version = termsVersion(training.format);
  if (body.terms_version !== version) {
    return json({ error: 'terms version mismatch, reload the page to get the current agreement' }, 409);
  }

  /* One executed agreement per training. Without this, two officers at the
     contractor (or one person who signs again before hydration lands) produce
     two agreement rows, two executed PDFs, and two notification emails for a
     single training, and it is ambiguous which row is the legal artifact. */
  const [existing] = await sql`
    select signer_name, signed_at from agreements
     where training_id = ${training.id} order by signed_at limit 1`;
  if (existing) {
    return json({
      error: `This agreement was already executed by ${existing.signer_name}. `
           + 'Reload the page to see the executed record.',
      already_signed: true,
    }, 409);
  }

  const { ip, userAgent } = clientMeta(req, context);

  const [agreement] = await sql`
    insert into agreements
      (training_id, signer_name, signer_title, signer_email, sig_type, sig_data, ip, user_agent, terms_version)
    values
      (${training.id}, ${signerName}, ${signerTitle}, ${signerEmail}, ${sigType}, ${sigData}, ${ip}, ${userAgent}, ${version})
    returning id, signed_at`;
  await sql`update trainings set status = 'agreement_signed' where id = ${training.id}`;

  /* PDF + emails are best effort: the signature record above is the legal
     artifact and must not be rolled back if mail delivery hiccups. */
  let emailed = false;
  try {
    const signedAt = new Date(agreement.signed_at).toISOString();
    const pdfBytes = await buildAgreementPdf({
      training,
      signer: { name: signerName, title: signerTitle, email: signerEmail },
      sigType,
      sigData,
      signedAt,
      ip,
      userAgent,
      termsVersion: version,
    });
    const dateLabel = training.training_date
      ? String(training.training_date).slice(0, 10)
      : 'your scheduled date';
    const pageLink = `${siteBase()}/training/${token}`;
    emailed = await sendEmail({
      to: signerEmail,
      subject: `Your executed Roof MRI Training Agreement (${training.company})`,
      text:
        `Hi ${signerName},\n\n` +
        `Your Roof MRI Training Agreement for ${training.company} is executed. ` +
        `A PDF copy is attached for your records.\n\n` +
        `Training date: ${dateLabel}\nTrainer: ${training.trainer || 'ReDry'}\n\n` +
        `Next step: add your crew so each person can sign their field waiver ` +
        `before training day. Do that right on your training page:\n\n` +
        `${pageLink}\n\n` +
        `Field rule: no signed waiver, no roof.\n\n` +
        `Roof MRI / ReDry LLC`,
      attachments: [{
        filename: `Roof-MRI-Training-Agreement-${token}.pdf`,
        content: pdfBytes,
      }],
    });
    await sendEmail({
      to: notifyRecipients(),
      subject: `Agreement signed: ${training.company} (${dateLabel})`,
      text:
        `${signerName} (${signerTitle}, ${signerEmail}) executed the Training Agreement ` +
        `for ${training.company}.\n\nSigned at: ${signedAt}\nTerms version: ${version}\n` +
        `IP: ${ip || 'unavailable'}\nToken: ${token}`,
    });
  } catch (err) {
    console.error('agreement PDF/email failed', err);
  }

  return json({
    ok: true,
    signed_at: agreement.signed_at,
    terms_version: version,
    emailed,
  });
});

export const config = { path: '/api/training/:token/agreement' };
