const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium, firefox } = require('playwright');

const root = path.resolve(process.env.PROJECT_ROOT || path.resolve(__dirname, '..'));
const feature = process.env.FEATURE || '';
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
    const page = await browser.newPage({ acceptDownloads: true, offline: url.startsWith('file:') });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const requests=[];
    page.on('request',req=>requests.push(req.url()));
    await page.addInitScript(()=>{
      window.pngCalls={blob:0,data:0};
      window.failHD=false;
      window.importDisabledAtAssetLoad=null;
      const append=document.head ? document.head.append : Element.prototype.append;
      Element.prototype.append=function(...nodes){
        if(nodes.some(node=>node instanceof HTMLScriptElement && node.src.endsWith('/assets.js')))
          window.importDisabledAtAssetLoad=document.querySelector('#customIcon')?.disabled;
        return append.apply(this,nodes);
      };
      for(const [method,key] of [['toBlob','blob'],['toDataURL','data']]){
        const original=HTMLCanvasElement.prototype[method];
        HTMLCanvasElement.prototype[method]=function(...args){window.pngCalls[key]++;if(method==='toBlob' && window.failHD && this.width===1936){queueMicrotask(()=>args[0](null));return;}return original.apply(this,args);};
      }
    });
    await page.goto(url);
    await page.waitForFunction(() => ['true', 'error'].includes(document.documentElement.dataset.ready), null, { timeout: 30000 });
    assert.equal(await page.locator('html').getAttribute('data-ready'), 'true', await page.locator('#loading').textContent());
    assert.ok(await page.evaluate(() => [...document.fonts].some(font => font.family === 'Achievement' && font.status === 'loaded')), 'Achievement font must be loaded');
    await page.waitForFunction(()=>document.querySelector('#previewImage').naturalWidth>0);
    if(feature==='font'){
      const fonts=await page.evaluate(()=>['body','.brand','#title','#download','#iconMenu button span','#customIcon'].map(s=>getComputedStyle(document.querySelector(s)).fontFamily));
      for(const font of fonts)assert.match(font,/^["']?Achievement["']?(?:,|$)/);
    }
    if(feature==='assets'){
      assert.equal(await page.locator('#customIcon').isEnabled(),true);
      if(url.startsWith('file:'))
        assert.equal(await page.evaluate(()=>window.importDisabledAtAssetLoad),true);
    }
    if(feature==='assets'&&url.startsWith('http')){
      assert.ok(!requests.some(u=>/\/assets\.js(?:\?|$)/.test(u)));
      assert.ok(requests.some(u=>/hk4e_zh-cn\.woff2$/.test(u)));
      assert.ok(!requests.some(u=>/hk4e_zh-cn\.ttf$/.test(u)));
      // Simulate rollback or an unavailable compressed font. The original font
      // must still load, without using the old bundle for normal online startup.
      await page.route('**/hk4e_zh-cn.woff2',route=>route.abort());
      const fallbackRequests=[];
      page.on('request',req=>fallbackRequests.push(req.url()));
      await page.reload();
      await page.waitForFunction(()=>['true','error'].includes(document.documentElement.dataset.ready));
      assert.equal(await page.locator('html').getAttribute('data-ready'),'true');
      assert.ok(fallbackRequests.some(u=>/hk4e_zh-cn\.ttf$/.test(u)));
      await page.unroute('**/hk4e_zh-cn.woff2');
      // Cached new HTML, rolled-back old script and missing online entry.
      await page.route('**/app-online.js',route=>route.fulfill({status:404,body:'Not found'}));
      await page.route('**/app.js',async route=>route.fulfill({
        contentType:'text/javascript',
        body:await fs.readFile(path.join(process.env.PREVIOUS_ROOT,'app.js'))
      }));
      await page.reload();
      await page.waitForFunction(()=>['true','error'].includes(document.documentElement.dataset.ready));
      assert.equal(await page.locator('html').getAttribute('data-ready'),'true');
      assert.equal(await page.evaluate(()=>!!window.ACHIEVEMENT_ASSETS),true);
      await page.unroute('**/app-online.js');
      await page.unroute('**/app.js');
      await page.reload();
      await page.waitForFunction(()=>document.documentElement.dataset.ready==='true');
    }
    if(feature==='preview'){
      await page.waitForFunction(()=>window.achievementStudio.getDragFile());
      await page.evaluate(()=>{window.pngCalls={blob:0,data:0};});
      const src=await page.locator('#previewImage').getAttribute('src');
      await page.locator('#title').fill('单次编码测试');
      await page.waitForFunction(src=>document.querySelector('#previewImage').src!==src&&window.achievementStudio.getDragFile()?.name==='单次编码测试.png',src);
      assert.deepEqual(await page.evaluate(()=>window.pngCalls),{blob:1,data:0});
      await page.evaluate(()=>{window.pngCalls={blob:0,data:0};});
      const old=await page.locator('#previewImage').getAttribute('src');
      await page.locator('#hdPreview').check();
      await page.waitForFunction(old=>document.querySelector('#previewImage').src!==old,old);
      assert.deepEqual(await page.evaluate(()=>window.pngCalls),{blob:2,data:0});
      await page.evaluate(()=>{window.failHD=true;});
      const [download]=await Promise.all([page.waitForEvent('download'),page.locator('#download').click()]);
      const bytes=await fs.readFile(await download.path());
      assert.equal(bytes.readUInt32BE(16),968);
      assert.equal(bytes.readUInt32BE(20),280);
      await page.waitForFunction(()=>document.querySelector('#previewImage').naturalWidth===968);
      assert.match(await page.locator('#warning').textContent(),/高清预览生成失败/);
      await page.evaluate(()=>{window.failHD=false;});
      await page.locator('#hdPreview').uncheck();
    }
    if(feature==='icons'&&url.startsWith('http')){
      const image=await fs.readFile(path.join(root,'assets','icon-jiaoda.png'));
      const input=page.locator('#customIcon');
      await input.setInputFiles({name:'自定义测试.png',mimeType:'image/png',buffer:image});
      await page.waitForFunction(()=>document.querySelectorAll('[data-icon^="custom-"]').length===1 && !document.querySelector('#customIcon').disabled);
      const card=page.locator('[data-icon^="custom-"]');
      const id=await card.getAttribute('data-icon');
      await input.setInputFiles({name:'重复.png',mimeType:'image/png',buffer:image});
      await page.waitForFunction(()=>document.querySelector('#uploadStatus').textContent.includes('相同'));
      assert.equal(await card.count(),1);
      page.once('dialog',dialog=>dialog.accept('新名称'));
      await page.locator('#renameIcon').click();
      await page.waitForFunction(()=>document.querySelector('[data-icon^="custom-"] span').textContent==='新名称');
      await page.reload();
      await page.waitForFunction(()=>document.documentElement.dataset.ready==='true');
      assert.equal(await card.getAttribute('data-icon'),id);
      assert.equal(await card.locator('span').textContent(),'新名称');
      page.once('dialog',dialog=>dialog.accept());
      await page.locator('#deleteIcon').click();
      await page.waitForFunction(()=>document.querySelectorAll('[data-icon^="custom-"]').length===0 && window.achievementStudio.getState().icon==='original');
      await page.reload();
      await page.waitForFunction(()=>document.documentElement.dataset.ready==='true');
      assert.equal(await card.count(),0);
      assert.equal(await page.evaluate(()=>window.achievementStudio.getState().icon),'original');
    }
    await page.locator('#openPreview').click();
    await page.locator('.viewer-container').waitFor({ state: 'visible' });
    await page.keyboard.press('Escape');
    await page.locator('.viewer-container').waitFor({ state: 'hidden' });
    const before = await page.locator('#previewImage').getAttribute('src');
    await page.locator('#title').fill('图片生成测试');
    await page.waitForFunction(before => document.querySelector('#previewImage').src !== before, before);
    await page.locator('[data-icon="jiaoda"]').click();
    await page.waitForFunction(() => window.achievementStudio.getState().icon === 'jiaoda');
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
    const urls = ['http://127.0.0.1:' + server.address().port + '/index.html', pathToFileURL(path.join(process.env.OFFLINE_ROOT || root, 'index.html')).href];
    for (const browser of [chromium, firefox]) for (const url of urls) await verify(browser, url);
  } finally { server.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
