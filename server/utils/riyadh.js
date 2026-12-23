// Riyadh time in SQL and JS (AYK-554). The site's days and hours are Riyadh's, whatever time zone the database server runs in.
//
// Two kinds of column hold times here:
//  - TIMESTAMPTZ values and CURRENT_TIMESTAMP: `x AT TIME ZONE 'Asia/Riyadh'` gives the Riyadh wall time (RIYADH_TODAY is that, as a date).
//  - plain TIMESTAMP columns (started_at, created_at …) hold the database session's wall time. `col AT TIME ZONE 'Asia/Riyadh'` on them
//    reads the stored time as if it were already Riyadh's, which is wrong by the zone's offset: a visit at 00:28 Riyadh was shown at 18:00
//    of the day before. riyadhTime(col) first says which zone the stored time is in, then converts.
const RIYADH_TODAY = "(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Riyadh')::date";
const riyadhTime = column => `((${column} AT TIME ZONE current_setting('TimeZone')) AT TIME ZONE 'Asia/Riyadh')`;
const riyadhDate = column => `${riyadhTime(column)}::date`;
const riyadhDay = (date = new Date()) => date.toLocaleDateString('en-CA', { timeZone: 'Asia/Riyadh' });

module.exports = { RIYADH_TODAY, riyadhTime, riyadhDate, riyadhDay };
