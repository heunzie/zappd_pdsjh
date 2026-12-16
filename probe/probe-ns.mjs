// 시험용(실제 보드와 무관): NS 상품 페이지가 불러오는 데이터 주소와 '상품정보' 탭 내용을 기록
import fs from 'fs';
import { chromium } from 'playwright';
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const KST = new Date(Date.now() + 9 * 3600e3); KST.setUTCDate(KST.getUTCDate() + 1);
const day = KST.toISOString().slice(0, 10);
const load = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')).items || []; } catch (e) { return []; } };
const items = [...load(`data/${day}.json`), ...load(`data/t-${day}.json`)].filter(i => (i.ch === 'nsmall' || i.ch === 'nsmallplus') && i.c && !/보험|렌탈|상담/.test(i.n));
const hot = items.filter(i => /방송에서만|방송중|더|총\s*\d|\+/.test(i.n));
const pick = [...hot.slice(0, 3), ...items.filter(i => !hot.includes(i)).slice(0, 1)];
fs.mkdirSync('probe/ns', { recursive: true });
const browser = await chromium.launch();
const ctx = await browser.newContext({ userAgent: UA, viewport: { width: 390, height: 844 }, isMobile: true, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
for (const it of pick) {
  const url = `https://m.nsmall.com/goods/${it.c}`;
  const p = await ctx.newPage(); const reqs = [];
  p.on('response', async r => { try { const u = r.url(); if (!/mapi\.nsmall|nsmall\.com\/.*api|\.json/.test(u)) return; const ct = r.headers()['content-type'] || ''; if (!/json/.test(ct)) return; const t = await r.text(); reqs.push({ url: u, method: r.request().method(), post: (r.request().postData() || '').slice(0, 500), bytes: t.length, body: t.slice(0, 30000) }); } catch (e) {} });
  const out = { code: it.c, ch: it.ch, name: it.n, url, steps: [] };
  try {
    await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }); await p.waitForTimeout(5000);
    out.steps.push({ step: 'load', text: (await p.evaluate(() => document.body.innerText)).slice(0, 8000) });
    for (const tab of ['상품정보', '상품설명']) {
      const el = p.getByText(tab, { exact: true }).first();
      if (await el.count()) { await el.click({ timeout: 5000 }).catch(() => {}); await p.waitForTimeout(3000);
        for (let k = 0; k < 5; k++) { await p.mouse.wheel(0, 1200); await p.waitForTimeout(400); }
        out.steps.push({ step: tab, text: (await p.evaluate(() => document.body.innerText)).slice(0, 15000) }); }
    }
  } catch (e) { out.error = String(e).slice(0, 300); }
  out.requests = reqs;
  fs.writeFileSync(`probe/ns/${it.c}.json`, JSON.stringify(out, null, 1));
  console.log(it.c, it.n.slice(0, 40), 'reqs', reqs.length, reqs.map(r => r.url.replace(/^https:\/\/mapi\.nsmall\.com/, '').slice(0, 70)).join(' | '));
  await p.close();
}
await browser.close();
