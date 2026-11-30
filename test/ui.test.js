const { chromium, devices } = require('playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = path.resolve(__dirname, '..');
const srv = http.createServer((q, s) => { let p = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (p.endsWith('/')) p += 'index.html';
  fs.readFile(p, (e, d) => { if (e) { s.writeHead(404); return s.end(); } const t = {'.js':'text/javascript','.html':'text/html','.css':'text/css','.webmanifest':'application/manifest+json','.png':'image/png','.woff2':'font/woff2'}[path.extname(p)]||'application/octet-stream'; s.writeHead(200,{'content-type':t+(t.startsWith('text')?'; charset=utf-8':'')}); s.end(d); }); }).listen(8765);
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ ...devices['iPhone 13'], acceptDownloads: true });
  const pg = await ctx.newPage(); const errs = [];
  pg.on('pageerror', e => errs.push(e.message)); pg.on('console', m => m.type()==='error' && errs.push(m.text()));
  await pg.goto('http://localhost:8765/');
  await pg.waitForSelector('.empty-state');
  await pg.screenshot({ path: 'shots/1-empty.png' });
  await pg.setInputFiles('#csvFile', 'sample.csv');
  await pg.waitForSelector('.card.front');
  console.log('toast:', await pg.textContent('#toast'));
  console.log('count:', await pg.textContent('#count'));
  await pg.screenshot({ path: 'shots/2-front.png' });
  await pg.click('.show');
  await pg.waitForSelector('.answers');
  console.log('buttons:', await pg.$$eval('.ans', a => a.map(x => x.innerText.replace(/\n/g,' '))));
  await pg.screenshot({ path: 'shots/3-back.png' });
  await pg.click('[data-act=editNote]'); await pg.fill('#noteEdit', 'بیشتر با bounce back می‌آید.'); await pg.click('[data-act=saveNote]');
  console.log('notes:', await pg.textContent('.notes'));
  await pg.screenshot({ path: 'shots/4-note.png' });
  await pg.click('.ans.a3'); await pg.waitForTimeout(300);
  console.log('after good count:', await pg.textContent('#count'));
  await pg.click('#undoBtn'); await pg.waitForTimeout(300); console.log('after undo count:', await pg.textContent('#count'), 'back shown:', !!(await pg.$('.answers')));
  // answer all: easy for every
  for (let i=0;i<10;i++){ if (await pg.$('.empty-state')) break; if (await pg.$('.show')) await pg.click('.show'); await pg.click('.ans.a4'); await pg.waitForTimeout(200); }
  console.log('done state:', await pg.textContent('#stage'));
  await pg.screenshot({ path: 'shots/5-done.png' });
  await pg.click('#menuBtn'); await pg.screenshot({ path: 'shots/6-menu.png' });
  const [dl] = await Promise.all([pg.waitForEvent('download'), pg.click('.panel [data-act=backup]')]);
  const bp = await dl.path(); const data = JSON.parse(fs.readFileSync(bp,'utf8'));
  console.log('backup cards', data.cards.length, 'revlog', data.revlog.length, 'note kept:', data.cards.find(c=>c.word==='resilient').notes);
  // reload persistence
  await pg.reload(); await pg.waitForTimeout(500); console.log('after reload:', await pg.textContent('#count'));
  await pg.click('#menuBtn'); await pg.click('[data-act=browse]'); await pg.waitForSelector('.li'); await pg.screenshot({ path: 'shots/7-browse.png' });
  await pg.click('.li'); await pg.screenshot({ path: 'shots/8-edit.png' });
  // dark mode check
  await pg.emulateMedia({ colorScheme: 'dark' }); await pg.keyboard.press('Escape'); await pg.screenshot({ path: 'shots/9-dark.png' });
  console.log('errors:', errs);
  await b.close(); srv.close();
})();
