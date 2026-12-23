// 홈앤·공영 여러 날짜 예외 확인 (읽기 전용)
//  홈앤: 편성표 화면의 날짜 버튼(clickDate)을 실제로 눌러 그날 편성을 읽고, 상품 페이지의 '방송중에만 주문가능'(button.btnDisabled) / '방송 종료 후 배송'(p.txt) 확인
//  공영: 편성표 화면 코드와 같은 요청(POST /tvshopping/selectScheduleSub.do, brcStdDate) + 상품정보(/goods/getGoodsUnitInfo.do, 첫 화면 요청 모양 그대로)
import fs from 'node:fs';
import { chromium } from 'playwright';
const MARK = /방송\s*(에서만|중에만|중\s*(구매|특가|한정|할인|\d|에)|시간에만|한정)|방송한정|생방송\s*(중|에서만|한정)|라이브\s*(에서만|한정)/;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const kstNow = () => new Date(Date.now() + 9 * 3600e3);
const ymdK = k => new Date(Date.now() + 9 * 3600e3 + k * 864e5).toISOString().slice(0, 10).replace(/-/g, '');
const SITE = process.env.SITE || 'all';
const DEADLINE = Date.now() + (+(process.env.MINUTES || 30)) * 60e3; // 이 시간이 지나면 남은 상품은 건너뛰고 결과를 쓴다
const browser = await chromium.launch();
const ctx = await browser.newContext({ locale: 'ko-KR', timezoneId: 'Asia/Seoul', userAgent: UA });
fs.mkdirSync('probe/deep', { recursive: true });

// ============================== 공영 ==============================
if (SITE === 'all' || SITE === 'gong') {
  const R = { at: kstNow().toISOString().slice(0, 16), days: {} };
  const page = await ctx.newPage();
  const unitReqs = []; page.on('request', q => { if (/getGoodsUnitInfo/.test(q.url())) unitReqs.push({ headers: q.headers(), post: q.postData() || '' }); });
  await page.goto('https://www.gongyoungshop.kr/', { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {}); await sleep(2000);
  const seen = unitReqs.find(u => /prdInfoList/.test(u.post)); const base = seen ? JSON.parse(seen.post) : null;
  const H = seen ? { 'Content-Type': seen.headers['content-type'], 'X-Requested-With': 'XMLHttpRequest', Accept: seen.headers['accept'] } : null;
  const all = [];
  for (let k = -7; k <= 6; k++) {
    const d = ymdK(k);
    const j = await page.evaluate(async d => { const r = await fetch('/tvshopping/selectScheduleSub.do', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json, text/javascript, */*; q=0.01' }, body: 'brcStdDate=' + d }); try { return await r.json(); } catch { return { err: r.status }; } }, d);
    const rows = j.prdList || [];
    const unit = {};
    if (base) for (let i = 0; i < rows.length; i += 8) {
      const body = JSON.stringify({ ...base, includeBrdCstTgtPrd: false, prdInfoList: rows.slice(i, i + 8).map((r, x) => ({ idx: x, prdId: +r.prdId })) });
      const u = await page.evaluate(async ({ body, H }) => { const r = await fetch('/goods/getGoodsUnitInfo.do', { method: 'POST', headers: H, body }); try { return await r.json(); } catch { return {}; } }, { body, H });
      for (const g of u.goodsUnitInfoList || []) unit[g.prdId] = g;
      await sleep(250);
    }
    R.days[d] = { rows: rows.length, unit: Object.keys(unit).length };
    for (const r of rows) all.push({ d, t: r.brcBgnDtm, end: r.brcEndDtm, pgm: r.brcPgmNm, seq: +r.prdBrcSeq, prdId: r.prdId, name: r.prdNm || '', tvPrdYn: r.tvPrdYn, goodsSctCd: r.goodsSctCd, uTv: (unit[r.prdId] || {}).tvPrdYn, uSct: (unit[r.prdId] || {}).goodsSctCd, expt: (unit[r.prdId] || {}).brcExptOrdPssYn ?? '(못받음)' });
    await sleep(400);
  }
  // 검사
  const slots = new Map(); for (const x of all) { const key = x.d + '|' + x.t; if (!slots.has(key)) slots.set(key, []); slots.get(key).push(x); }
  const ex = { 첫상품이_seq1아님: [], seq1이_여러개: [], seq50이상인데_TV상품: [], seq50미만인데_TV아님: [], 편성과_상품정보_tvPrdYn다름: [], goodsSctCd_예외: [], 방송전용_N: [], 상품명문구: [] };
  for (const [key, ps] of slots) {
    if (ps[0].seq !== 1) ex.첫상품이_seq1아님.push(key + ' ' + ps.map(p => p.seq).join(','));
    if (ps.filter(p => p.seq === 1).length > 1) ex.seq1이_여러개.push(key);
  }
  for (const x of all) {
    const tag = `${x.d} ${x.t.slice(8)} seq${x.seq} ${x.name.slice(0, 40)}`;
    if (x.seq >= 50 && x.tvPrdYn === 'Y') ex.seq50이상인데_TV상품.push(tag);
    if (x.seq < 50 && x.tvPrdYn !== 'Y') ex.seq50미만인데_TV아님.push(tag + ' tv=' + x.tvPrdYn);
    if (x.uTv && x.uTv !== x.tvPrdYn) ex.편성과_상품정보_tvPrdYn다름.push(tag + ` 편성=${x.tvPrdYn} 상품정보=${x.uTv}`);
    if ((x.seq < 50) !== (x.goodsSctCd === '100')) ex.goodsSctCd_예외.push(tag + ' sct=' + x.goodsSctCd);
    if (x.expt === 'N') ex.방송전용_N.push(tag + ` (${x.pgm})`);
    if (MARK.test(x.name)) ex.상품명문구.push(tag + ' expt=' + x.expt);
  }
  R.total = { 상품: all.length, 방송칸: slots.size, 상품정보못받음: all.filter(x => x.expt === '(못받음)').length };
  R.exceptions = Object.fromEntries(Object.entries(ex).map(([k, v]) => [k, { n: v.length, ex: v.slice(0, 25) }]));
  R.seqDist = [...all.reduce((m, x) => m.set(x.seq >= 50 ? '50+' : String(x.seq), (m.get(x.seq >= 50 ? '50+' : String(x.seq)) || 0) + 1), new Map())];
  await page.close();
  fs.writeFileSync('probe/deep/gong5.json', JSON.stringify(R, null, 1));
  console.log('공영', JSON.stringify(R.total));
}

// ============================== 홈앤 ==============================
if (SITE === 'all' || SITE === 'hns') {
  const R = { at: kstNow().toISOString().slice(0, 16), days: {}, dateRequests: [] };
  const page = await ctx.newPage();
  const reqLog = []; page.on('request', q => { const u = new URL(q.url()); if (u.hostname.endsWith('hnsmall.com') && ['xhr', 'fetch', 'document'].includes(q.resourceType())) reqLog.push(q.method() + ' ' + u.pathname + ' ' + [...u.searchParams.keys()].join(',') + ' ' + (q.postData() || '').replace(/=[^&]*/g, '=…').slice(0, 120)); });
  await page.goto('https://www.hnsmall.com/display/tvschedule', { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {}); await sleep(1500);
  const dates = await page.evaluate(() => [...document.querySelectorAll('[onclick*="clickDate("]')].map(e => (e.getAttribute('onclick').match(/clickDate\(this,\s*'(\d{8})'/) || [])[1]).filter(Boolean));
  const today = ymdK(0);
  const FROM = +(process.env.HNS_FROM ?? -7), TO = +(process.env.HNS_TO ?? 3);
  const want = dates.filter(d => d >= ymdK(FROM) && d <= ymdK(TO) && d !== today);
  R.datesOnScreen = dates; R.datesChecked = want;
  const parse = () => [...document.querySelectorAll('li.item')].filter(li => li.querySelector('.live-time')).map(li => {
    const seen = new Set(), prods = [];
    for (const el of li.querySelectorAll('[onclick*="goGoods("]')) { const m = el.getAttribute('onclick').match(/goGoods\('(\d+)'/); if (!m || seen.has(m[1])) continue; seen.add(m[1]); prods.push({ code: m[1], box: el.closest('.sub-prd') ? 'sub-prd' : el.closest('.prd-box') ? 'prd-box' : '(기타)' }); }
    return { time: li.querySelector('.live-time').textContent.replace(/\s+/g, ' ').trim().slice(0, 40), prods };
  }).filter(s => s.prods.length);
  const sched = {};
  for (const d of want) {
    reqLog.length = 0;
    await page.evaluate(d => { const e = [...document.querySelectorAll('[onclick*="clickDate("]')].find(e => e.getAttribute('onclick').includes("'" + d + "'")); e && e.click(); }, d);
    await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {}); await sleep(2500);
    sched[d] = await page.evaluate(parse);
    R.dateRequests.push({ d, reqs: [...new Set(reqLog)].slice(0, 6) });
  }
  // 상품 페이지 (칸당 앞 8개) — 두 탭으로
  const jobs = [];
  for (const [d, slots] of Object.entries(sched)) for (const s of slots) s.prods.slice(0, 8).forEach((p, i) => jobs.push({ d, time: s.time, idx: i, slotN: s.prods.length, ...p }));
  R.jobs = jobs.length; const jobsTotal = jobs.length;
  const cache = new Map();
  const worker = async () => {
    const pg = await ctx.newPage();
    while (jobs.length && Date.now() < DEADLINE) {
      const j = jobs.shift();
      if (!cache.has(j.code)) {
        let info = null;
        for (let t = 0; t < 2 && !info; t++) {
          try {
            await pg.goto(`https://www.hnsmall.com/display/goods.do?goods_code=${j.code}`, { waitUntil: 'domcontentloaded', timeout: 40000 });
            await pg.waitForFunction(() => document.title && document.title.length > 3, { timeout: 12000 }).catch(() => {});
            await sleep(500);
            info = await pg.evaluate(() => ({ title: document.title.replace(/ - HOME&SHOPPING$/, ''), only: !!document.querySelector('button.btnDisabled') && [...document.querySelectorAll('button.btnDisabled')].some(b => b.textContent.includes('방송중에만 주문가능')), after: [...document.querySelectorAll('p.txt')].some(p => p.textContent.includes('방송 종료 후 배송')), soldout: /품절|판매종료|판매가 종료/.test(document.body.innerText.slice(0, 4000)) }));
            if (!info.title || info.title.length < 3) info = null;
          } catch {}
        }
        cache.set(j.code, info);
      }
      j.info = cache.get(j.code);
      (R.rows = R.rows || []).push(j);
      await sleep(200);
    }
    await pg.close();
  };
  await Promise.all([worker(), worker()]);
  R.skippedByDeadline = jobs.length;
  R.rows = R.rows || [];
  // 검사
  const P = R.rows.filter(r => r.info);
  const flag = r => r.info.only || r.info.after;
  const slotKey = r => r.d + ' ' + r.time;
  const slots = new Map(); for (const r of P) { if (!slotKey(r)) continue; if (!slots.has(slotKey(r))) slots.set(slotKey(r), []); slots.get(slotKey(r)).push(r); }
  const ex = { 문구있는데_표시없음: [], NS형_메인상시_서브전용: [], 첫상품이_prdbox아님: [], 지난방송인데_종료후배송만: [], 다가올방송인데_방송중에만만: [], 품절등: [] };
  const nowStr = kstNow().toISOString().slice(0, 10).replace(/-/g, '') + kstNow().toISOString().slice(11, 16).replace(':', '');
  for (const [k, ps] of slots) {
    ps.sort((a, b) => a.idx - b.idx);
    if (ps[0].box !== 'prd-box') ex.첫상품이_prdbox아님.push(k);
    const m = ps.find(p => p.box === 'prd-box');
    if (m && !flag(m) && ps.some(p => p.box === 'sub-prd' && flag(p))) ex.NS형_메인상시_서브전용.push(k + ' | 메인: ' + m.info.title.slice(0, 40) + ' | 서브전용: ' + ps.filter(p => p.box === 'sub-prd' && flag(p)).map(p => p.info.title.slice(0, 30)).join(' / '));
  }
  for (const r of P) {
    const tag = `${r.d} ${r.time.slice(0, 13)} ${r.idx} ${r.box} ${r.info.title.slice(0, 50)}`;
    if (MARK.test(r.info.title) && !flag(r)) ex.문구있는데_표시없음.push(tag);
    const tm = r.time.match(/(\d{2}):(\d{2})\s*~\s*(\d{2}):(\d{2})/);
    if (tm) { const start = r.d + tm[1] + tm[2]; const past = start < nowStr; if (past && r.info.after && !r.info.only) ex.지난방송인데_종료후배송만.push(tag); if (!past && r.info.only && !r.info.after) ex.다가올방송인데_방송중에만만.push(tag); }
    if (r.info.soldout) ex.품절등.push(tag);
  }
  const cnt = f => P.filter(f).length;
  R.summary = { 날짜: want.length, 방송칸: slots.size, 상품: P.length, 못연페이지: R.rows.length - P.length, 방송전용표시: cnt(flag), 메인: cnt(r => r.box === 'prd-box'), 메인중방송전용: cnt(r => r.box === 'prd-box' && flag(r)), 서브: cnt(r => r.box === 'sub-prd'), 서브중방송전용: cnt(r => r.box === 'sub-prd' && flag(r)), 문구상품: cnt(r => MARK.test(r.info.title)), 문구상품중표시: cnt(r => MARK.test(r.info.title) && flag(r)) };
  R.byDay = Object.fromEntries(want.map(d => [d, { 칸: (sched[d] || []).length, 상품: P.filter(r => r.d === d).length, 표시: P.filter(r => r.d === d && flag(r)).length }]));
  R.exceptions = Object.fromEntries(Object.entries(ex).map(([k, v]) => [k, { n: v.length, ex: v.slice(0, 25) }]));
  R.list = P.map(r => `${r.d} ${r.time.slice(0, 13)} ${r.idx}/${r.slotN} ${r.box} ${r.info.only ? '[방송중에만]' : ''}${r.info.after ? '[종료후배송]' : ''} ${r.info.title.slice(0, 60)}`);
  delete R.rows;
  await page.close();
  fs.writeFileSync(`probe/deep/hns5_${process.env.HNS_FROM ?? -7}_${process.env.HNS_TO ?? 3}.json`, JSON.stringify(R, null, 1));
  console.log('홈앤', JSON.stringify(R.summary));
}
await browser.close();
