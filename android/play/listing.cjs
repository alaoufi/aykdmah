// AYK-577 (the owner: «مشكلة البحث في قوقل بلاي أي خدمة بالهمزة ما تظهر مع البحث حلها»): sets the Arabic store
// listing's wording from listing-ar.json with PLAY_SERVICE_ACCOUNT_JSON: the name «أي خدمة», the short description
// with the other way it is written, and one closing line in the full description (added once). Prints the listing
// before and after. Nothing else in the store changes. Usage: node android/play/listing.cjs [--dry-run]
const fs = require('fs');
const path = require('path');
const { accessToken, withEdit } = require('./play-api.cjs');

const wanted = JSON.parse(fs.readFileSync(path.join(__dirname, 'listing-ar.json'), 'utf8'));
const dryRun = process.argv.includes('--dry-run');

(async () => {
  const packageName = process.env.PLAY_PACKAGE || 'sa.aykdmh.app';
  if ([...wanted.title].length > 30) throw new Error('title over 30 characters');
  if ([...wanted.shortDescription].length > 80) throw new Error('short description over 80 characters');
  const { token, email } = await accessToken();
  console.log(`Signed in to Google as ${email}`);
  const result = await withEdit(token, packageName, async edit => {
    const { listings = [] } = await edit.call('GET', '/listings');
    console.log(`Listings: ${listings.map(l => l.language).join(' ') || 'none'}`);
    const current = listings.find(l => l.language === wanted.language) || listings.find(l => String(l.language).startsWith(wanted.language));
    if (!current) throw new Error(`no ${wanted.language} listing in the store`);
    console.log(`Before (${current.language}): title «${current.title}»; short «${current.shortDescription}»`);
    // An earlier wording of the closing line (listed in «replaces») is taken out, so the line is never there twice.
    let full = String(current.fullDescription || '');
    const original = full;
    for (const line of wanted.replaces || []) full = full.split(line).join('').replace(/\n{3,}/g, '\n\n').trimEnd();
    const next = {
      title: wanted.title,
      shortDescription: wanted.shortDescription,
      fullDescription: full.includes(wanted.appendToFull) ? full : `${full.trimEnd()}\n\n${wanted.appendToFull}`,
    };
    if ([...next.fullDescription].length > 4000) throw new Error('full description would be over 4000 characters');
    const same = next.title === current.title && next.shortDescription === current.shortDescription && next.fullDescription === original;
    if (same) { console.log('Already as wanted: nothing to change'); return false; }
    console.log(`After: title «${next.title}»; short «${next.shortDescription}»; full ends «…${next.fullDescription.slice(-90)}»`);
    if (dryRun) { console.log('Dry run: not saved'); return false; }
    await edit.call('PATCH', `/listings/${current.language}`, next);
    return true;
  });
  console.log(result ? 'OK: the listing was changed and sent to Google (it shows after Google reviews it)' : 'OK: nothing was saved');
})().catch(err => { console.error(`NOT OK: ${err.message}`); process.exit(1); });
