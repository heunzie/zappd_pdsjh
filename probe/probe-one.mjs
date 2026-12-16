// 시험용: NS 상품 한 개 페이지가 불러오는 데이터 전부 저장 (probe 브랜치 전용)
import fs from 'fs';
import { chromium } from 'playwright';
const code = process.env.CODE || '36056220';
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const out = `probe/one/${code}`; fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch();
const ctx = await b.newContext({ userAgent: UA, viewport: { width: 390, height: 844 }, isMobile: true, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
const p = await ctx.newPage(); const reqs = []; let n = 0;
p.on('response', async r => { try { const u = r.url(); if (!/nsmall\.com/.test(u)) return; const ct = r.headers()['content-type'] || ''; if (!/json/.test(ct)) return; const t = await r.text(); const f = `${String(++n).padStart(2, '0')}.json`; fs.writeFileSync(`${out}/${f}`, t); reqs.push({ f, u, method: r.request().method(), post: r.request().postData()?.slice(0, 300), bytes: t.length }); } catch (e) {} });
await p.goto(`https://m.nsmall.com/goods/${code}`, { waitUntil: 'networkidle', timeout: 45000 }).catch(e => console.log('goto', e.message));
await p.waitForTimeout(4000);
for (let y = 0; y < 12; y++) { await p.mouse.wheel(0, 900); await p.waitForTimeout(500); }
// 혜택/카드/할인 관련 버튼 눌러보기
for (const t of ['혜택', '카드', '할인', '무이자', '구매하기', '방송중 구매가능', '상품정보', '상품구성']) {
  try { const el = p.getByText(t, { exact: false }).first(); if (await el.isVisible({ timeout: 800 })) { await el.click({ timeout: 1500 }); await p.waitForTimeout(1500); fs.writeFileSync(`${out}/text-after-${t}.txt`, await p.evaluate(() => document.body.innerText)); } } catch (e) {}
}
fs.writeFileSync(`${out}/page.txt`, await p.evaluate(() => document.body.innerText));
fs.writeFileSync(`${out}/page.html`, await p.content());
await p.screenshot({ path: `${out}/top.png`, fullPage: false }).catch(() => {});
fs.writeFileSync(`${out}/requests.json`, JSON.stringify(reqs, null, 1));
await b.close(); console.log(reqs.length, 'json responses');
