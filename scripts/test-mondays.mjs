/* Class dates and the sign-up window for the month pages.
   Run: npm test */
import { readFileSync } from 'node:fs';
import {
  FIRST_CLASS, CLOSES_DAYS_BEFORE, classDay, closesOn, lastMonday, monthName, nashvilleToday, signupOpen,
} from '../netlify/lib/mondays.mjs';
import { classFor } from '../netlify/edge-functions/mondays-title.mjs';

let pass = 0, fail = 0;
const check = (name, cond) => { if (cond) pass++; else { fail++; console.error('FAIL ' + name); } };

const days = ['01-25', '02-22', '03-29', '04-26', '05-31', '06-28', '07-26', '08-30', '09-27', '10-25', '11-29', '12-27'];
const keys = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
days.forEach((d, i) => {
  const day = '2027-' + d;
  check(`${keys[i]} is ${day}`, lastMonday(2027, i) === day);
  check(`${day} is accepted`, classDay(day) === day);
  check(`${keys[i]} link title is the same class`, classFor('/mondays-' + keys[i]).toISOString().slice(0, 10) === day);
});
check('January by name', monthName('2027-01-25') === 'January');
check('December by name', monthName('2027-12-27') === 'December');

['2027-01-26', '2027-01-18', '2026-12-28', '2027-13-29', '2027-1-25', '', null, undefined, "2027-01-25'--"].forEach(v =>
  check(`${v} is refused`, classDay(v) === null));

check('January closes on the 22nd', closesOn('2027-01-25') === '2027-01-22');
check('open on the last day', signupOpen('2027-01-25', '2027-01-22'));
check('closed the day after', !signupOpen('2027-01-25', '2027-01-23'));
check('March closes on the 26th', closesOn('2027-03-29') === '2027-03-26');
/* 11:30 PM Friday in Nashville is already Saturday in UTC. */
check('the day is Nashville\'s', nashvilleToday(new Date('2027-01-23T05:30:00Z')) === '2027-01-22');
check('midnight closes it', nashvilleToday(new Date('2027-01-23T06:00:00Z')) === '2027-01-23');
check('summer time too', nashvilleToday(new Date('2027-07-24T04:30:00Z')) === '2027-07-23');

const page = readFileSync(new URL('../training/index.html', import.meta.url), 'utf8');
check('page and server share the first class', page.includes(`FIRST_MONDAYS_CLASS = '${FIRST_CLASS}'`));
check('page and server share the cutoff', page.includes(`today > back(${CLOSES_DAYS_BEFORE})`));

console.log(`mondays: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
