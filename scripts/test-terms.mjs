/* The agreement text exists twice: the page shows it and the server prints it in
   the PDF. A signer must get the words they read, so compare both formats.
   Run: npm test */
import { readFileSync } from 'node:fs';
import {
  AGREEMENT_SECTIONS, NASHVILLE_TERMS, agreementSections, termsVersion,
} from '../netlify/lib/terms.mjs';

const page = readFileSync(new URL('../training/index.html', import.meta.url), 'utf8');
let pass = 0, fail = 0;
const check = (name, cond) => { if (cond) pass++; else { fail++; console.error('FAIL ' + name); } };

for (const format of ['onsite', 'nashville']) {
  check(`${format} version is on the page`, page.includes(`"${termsVersion(format)}"`));
  for (const section of agreementSections(format)) {
    for (const block of section.body) {
      check(`${format} ${section.num} ${block.sub || ''} matches the page`, page.includes(block.text));
    }
  }
}
check('formats have different versions', termsVersion('onsite') !== termsVersion('nashville'));

const changed = agreementSections('nashville')
  .flatMap((s, i) => s.body.filter((b, j) => b.text !== AGREEMENT_SECTIONS[i].body[j].text));
const expected = Object.values(NASHVILLE_TERMS).flatMap(Object.values);
check('every Nashville passage replaces one on-site passage', changed.length === expected.length);
check('no on-site fee in the Nashville terms',
  !agreementSections('nashville').some(s => s.body.some(b => b.text.includes('$2,500'))));

console.log(`terms: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
