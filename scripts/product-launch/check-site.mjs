import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE);
const base = process.env.SITE_URL || 'http://127.0.0.1:7645/';
const browser = await chromium.launch({ headless: true, channel: 'msedge' });
const results = [];
await mkdir('artifacts/product-launch', { recursive: true });

async function checkScreens(page) {
  const buttons = page.locator('[data-shot]');
  assert.equal(await buttons.count(), 5);
  for (const button of await buttons.all()) {
    await button.click();
    assert.equal(await button.getAttribute('aria-pressed'), 'true');
    assert.equal(await buttons.evaluateAll(nodes => nodes.filter(node => node.getAttribute('aria-pressed') === 'true').length), 1);
    const image = page.locator('#showcase-image');
    await page.waitForFunction(src => document.querySelector('#showcase-image').getAttribute('src') === src, await button.getAttribute('data-shot'));
    await image.evaluate(node => node.decode());
    assert.equal(await image.getAttribute('src'), await button.getAttribute('data-shot'));
    assert.equal(await image.getAttribute('alt'), await page.locator('#showcase-caption').textContent());
  }
}


try {
  for (const width of [1440, 768, 390, 320]) {
    const page = await browser.newPage({ viewport: { width, height: width < 700 ? 844 : 940 }, reducedMotion: width === 1440 ? 'no-preference' : 'reduce' });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('response', response => { if (response.status() >= 400) errors.push(response.status() + ' ' + response.url()); });
    await page.goto(base, { waitUntil: 'networkidle' });
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await page.locator('h1').count(), 1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Horizontal overflow at ' + width);
    assert.equal(await page.locator('video, a[href="#film"], a[href$=".mp4"]').count(), 0);
    await page.locator('img').evaluateAll(images => Promise.all(images.map(image => {
      image.loading = 'eager';
      return image.decode();
    })));
    await checkScreens(page);
    const beforeStart = page.locator('.before-start');
    assert.ok(await beforeStart.locator('p').first().isVisible());
    assert.equal(await beforeStart.locator('summary').count(), 0);
    assert.doesNotMatch(await page.locator('body').innerText(), /[↗↘↓]|Windows 桌面应用/);
    await page.locator('[data-shot]').evaluateAll(buttons => {
      for (const index of [1, 3, 2]) buttons[index].click();
    });
    await page.waitForFunction(() => document.querySelector('#showcase-image').getAttribute('src') === document.querySelector('[data-shot][aria-pressed="true"]').dataset.shot);
    const feature = page.locator('.feature-table details').nth(2);
    await feature.locator('summary').click();
    assert.ok(await feature.evaluate(node => node.open));
    if (width === 1440) {
      assert.ok(await feature.evaluate(node => getComputedStyle(node, '::details-content').transitionProperty.includes('block-size')));
    }
    await feature.locator('summary').click();
    assert.equal(await feature.evaluate(node => node.open), false);
    await page.getByRole('link', { name: '返回顶部' }).click();
    await page.waitForFunction(() => window.scrollY === 0);
    await page.locator('.back-to-top').waitFor({ state: 'hidden' });
    await page.screenshot({ animations: 'disabled', path: 'artifacts/product-launch/website-' + width + '.png', fullPage: true });
    await page.screenshot({ animations: 'disabled', path: 'artifacts/product-launch/website-' + width + '-hero.png' });
    assert.deepEqual(errors, []);
    results.push({ width, screens: true, features: true, errors });
    await page.close();
  }
  await writeFile('artifacts/product-launch/site-verification.json', JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results));
} finally {
  await browser.close();
}
