import assert from 'node:assert/strict';
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE);
const browser = await chromium.launch({ headless: true, channel: 'msedge' });
try {
  for (const [motion, asset] of [['reduce', 'totem-cover.webp'], ['no-preference', 'totem.webp']]) {
    const page = await browser.newPage({ reducedMotion: motion });
    await page.goto(process.env.SITE_URL || 'http://127.0.0.1:7645/');
    const model = page.locator('#models picture img');
    await model.scrollIntoViewIfNeeded();
    await model.evaluate(image => image.decode());
    assert.ok(await model.evaluate((image, name) => image.currentSrc.endsWith('/' + name), asset));
    assert.equal(await model.evaluate(image => image.naturalWidth), 720);
    await page.close();
  }
  console.log('Verified animated and reduced-motion model artwork.');
} finally {
  await browser.close();
}
