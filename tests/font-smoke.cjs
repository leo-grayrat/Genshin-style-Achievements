const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium, firefox } = require('playwright');

const root = path.resolve(__dirname, '..');
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.ttf': 'font/ttf' };
const server = http.createServer(async (req, res) => {
  const file = path.resolve(root, '.' + new URL(req.url, 'http://localhost').pathname);
  if (!file.startsWith(root + path.sep)) { res.writeHead(403).end(); return; }
  try {
    const body = await fs.readFile(file);
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404).end(); }
});

async function verify(browserType, url) {
  const browser = await browserType.launch();
  try {
    const page = await browser.newPage({ acceptDownloads: true });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    await page.waitForFunction(() => ['true', 'error'].includes(document.documentElement.dataset.ready), { timeout: 30000 });
    assert.equal(await page.locator('html').getAttribute('data-ready'), 'true', await page.locator('#loading').textContent());
    const fonts = await page.evaluate(async () => {
      await document.fonts.ready;
      const selectors = ['body', '.brand', '#title', '#download', '#iconMenu button span', '#customIcon'];
      const names = selectors.map(selector => [selector, getComputedStyle(document.querySelector(selector)).fontFamily]);
      names.push(['file picker', getComputedStyle(document.querySelector('#customIcon'), '::file-selector-button').fontFamily]);
      return {
        loaded: [...document.fonts].some(font => font.family === 'Achievement' && font.status === 'loaded'),
        names
      };
    });
    assert.ok(fonts.loaded, 'Achievement font must be loaded');
    for (const [selector, font] of fonts.names) assert.match(font, /^["']?Achievement["']?(?:,|$)/, selector);
    await page.locator('#openPreview').click();
    await page.locator('.viewer-container').waitFor({ state: 'visible' });
    assert.match(await page.locator('.viewer-container').evaluate(el => getComputedStyle(el).fontFamily), /^["']?Achievement["']?(?:,|$)/);
    await page.keyboard.press('Escape');
    await page.locator('.viewer-container').waitFor({ state: 'hidden' });
    await page.locator('#title').fill('字体统一测试');
    for (const [scale, width, height] of [['0.5', 968, 280], ['1', 1936, 560]]) {
      await page.locator('#scale').selectOption(scale);
      const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#download').click()]);
      const bytes = await fs.readFile(await download.path());
      assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
      assert.equal(bytes.readUInt32BE(16), width);
      assert.equal(bytes.readUInt32BE(20), height);
    }
    assert.deepEqual(errors, []);
    console.log(browserType.name() + ': ' + url + ' OK');
  } finally { await browser.close(); }
}

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const urls = ['http://127.0.0.1:' + server.address().port + '/index.html', pathToFileURL(path.join(root, 'index.html')).href];
    for (const browser of [chromium, firefox]) for (const url of urls) await verify(browser, url);
  } finally { server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
