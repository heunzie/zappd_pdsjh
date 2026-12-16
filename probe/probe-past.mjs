// 시험용(실제 보드와 무관): 지난 날짜(4달 전까지) NS 편성·상품 구성, 홈쇼핑모아 지난 편성을 받을 수 있는지
import fs from 'fs';
import { chromium } from 'playwright';
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const H = { 'user-agent': UA, accept: 'application/json', referer: 'https://m.nsmall.com/', origin: 'https://m.nsmall.com' };
const days = ['20260816', '20260915', '20261015', '20261115'];
const out = { ns: [], hsmoa: [] };
for (const d of days) {
  try {
    const j = await (await fetch(`https://mapi.nsmall.com/md/api/v1/display/media/schedule/tv/${d}?formDate=${d}&cnnlCd=TV`, { headers: H })).json();
    const s = JSON.stringify(j); const codes = [...new Set([...s.matchAll(/"goodsCd"\s*:\s*"?(\d{6,10})/g)].map(m => m[1]))];
    let cm = null;
    if (codes.length) { const dj = await (await fetch(`https://mapi.nsmall.com/md/api/v1/product/info/description/${codes[0]}?deviceChnId=MOBIL`, { headers: H })).json();
      cm = (dj?.data?.resultData?.brdctGoodsCmpstItemList || []).map(x => x.goodsSpecsItemNm + ': ' + String(x.specsInputVal).slice(0, 80)); }
    let okCnt = 0; for (const c of codes.slice(0, 10)) { const dj = await (await fetch(`https://mapi.nsmall.com/md/api/v1/product/info/description/${c}?deviceChnId=MOBIL`, { headers: H })).json().catch(() => null); if (dj?.data?.resultData?.brdctGoodsCmpstItemList?.length) okCnt++; }
    out.ns.push({ d, bytes: s.length, codes: codes.length, first: cm, cmpstOkOf10: okCnt, sample: s.slice(0, 300) });
  } catch (e) { out.ns.push({ d, error: String(e).slice(0, 200) }); }
}
const browser = await chromium.launch(); const p = await browser.newPage({ userAgent: UA, locale: 'ko-KR' });
for (const d of days) {
  const dd = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6)}`;
  try { await p.goto(`https://hsmoa.com/?date=${d}&time_size=24&direction=down`, { waitUntil: 'domcontentloaded', timeout: 30000 }); await p.waitForTimeout(6000);
    const t = await p.evaluate(() => document.body.innerText); out.hsmoa.push({ d, len: t.length, head: t.slice(0, 400).replace(/\s+/g, ' '), times: (t.match(/\b\d{1,2}:\d{2}\b/g) || []).length });
  } catch (e) { out.hsmoa.push({ d, error: String(e).slice(0, 200) }); }
}
await browser.close();
fs.mkdirSync('probe/ns', { recursive: true }); fs.writeFileSync('probe/ns/past-test.json', JSON.stringify(out, null, 1));
