// 공영 4차 (읽기 전용): 첫 화면이 실제로 보낸 상품정보 요청(/goods/getGoodsUnitInfo.do)의 머리·본문 모양 그대로, 상품번호만 오늘 편성 상품으로 바꿔 받는다.
// 그리고 brcExptOrdPssYn(코드: 'N'이면 방송 시작 전·방송 종료 1시간 뒤 주문 막음) 등을 편성 순번·방송 시각과 맞춘다. + 상품 페이지 몇 개의 주문 버튼 글자
import fs from 'node:fs';
import { chromium } from 'playwright';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const SECRET = /tel|phone|mobile|mail|addr|zip|ceo|rprs|mngr|manager|staff|^md|mbrNo|담당|전화|연락|주소|이메일|책임자/i;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const nowKst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
const ymd = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10).replace(/-/g, '');
const dist = (rows, f) => { const m = new Map(); for (const r of rows) { const v = f(r); m.set(v, (m.get(v) || 0) + 1); } return [...m].sort((a, b) => b[1] - a[1]); };
const browser = await chromium.launch();
const ctx = await browser.newContext({ locale: 'ko-KR', timezoneId: 'Asia/Seoul', userAgent: UA });
const page = await ctx.newPage();
const R = { at: nowKst() };
const unitReqs = [];
page.on('request', q => { if (/getGoodsUnitInfo/.test(q.url())) unitReqs.push({ headers: q.headers(), post: q.postData() || '' }); });
await page.goto('https://www.gongyoungshop.kr/', { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
await sleep(2500);
R.unitReqSeen = unitReqs.map(u => ({ contentType: u.headers['content-type'], xrw: u.headers['x-requested-with'] || '', accept: u.headers['accept'], post: u.post.slice(0, 300) }));
// 편성 (편성표 화면이 보낸 모양: POST brcStdDate=YYYYMMDD, 응답 JSON prdList)
const sched = await page.evaluate(async ymd => { const r = await fetch('/tvshopping/selectScheduleSub.do', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest', Accept: 'application/json, text/javascript, */*; q=0.01' }, body: 'brcStdDate=' + ymd }); return r.json(); }, ymd);
const rows = sched.prdList || [];
R.rows = rows.length;
// 상품정보: 첫 화면 요청의 머리·본문 그대로
const seen = unitReqs.find(u => /prdInfoList/.test(u.post));
const unit = {}; R.calls = [];
if (seen) {
  const base = JSON.parse(seen.post);
  const ids = [...new Set(rows.map(r => r.prdId))];
  for (const incl of [false, true]) for (let i = 0; i < ids.length; i += 8) {
    const body = JSON.stringify({ ...base, includeBrdCstTgtPrd: incl, prdInfoList: ids.slice(i, i + 8).map((id, j) => ({ idx: j, prdId: +id })) });
    const res = await page.evaluate(async ({ body, h }) => { const r = await fetch('/goods/getGoodsUnitInfo.do', { method: 'POST', headers: h, body }); const t = await r.text(); return { status: r.status, head: t.slice(0, 120), json: (() => { try { return JSON.parse(t); } catch { return null; } })() }; }, { body, h: { 'Content-Type': seen.headers['content-type'] || 'application/json', 'X-Requested-With': seen.headers['x-requested-with'] || 'XMLHttpRequest', Accept: seen.headers['accept'] || 'application/json' } });
    R.calls.push({ incl, status: res.status, n: (res.json && res.json.goodsUnitInfoList || []).length, head: res.json ? '' : res.head });
    for (const g of (res.json && res.json.goodsUnitInfoList) || []) (unit[g.prdId] = unit[g.prdId] || {})[incl ? 'with' : 'without'] = g;
    await sleep(300);
  }
}
R.unitTotal = Object.keys(unit).length;
const v = x => x === undefined ? '(없음)' : x === null ? 'null' : typeof x === 'object' ? (Array.isArray(x) ? `[배열 ${x.length}]` : '{객체}') : String(x).slice(0, 30);
const now = new Date(Date.now() + 9 * 3600e3).toISOString().replace(/\D/g, '').slice(0, 12);
const P = rows.map(r => { const u = (unit[r.prdId] || {}).without || {}; const w = (unit[r.prdId] || {}).with || {}; const when = now < r.brcBgnDtm ? '방송 전' : now < r.brcEndDtm ? '방송 중' : '방송 후'; return { r, u, w, when }; });
const groups = { 전체: P, 'seq=1': P.filter(p => String(p.r.prdBrcSeq) === '1'), 'seq 2~49': P.filter(p => +p.r.prdBrcSeq > 1 && +p.r.prdBrcSeq < 50), 'seq≥50': P.filter(p => +p.r.prdBrcSeq >= 50) };
const keys = [...new Set(P.flatMap(p => Object.keys(p.u)))].filter(k => !SECRET.test(k) && !/img|Url|cach|currentDtm|prdNm|assmt|avg|ordQty|^prdId$|untId|suppId|imgLb|Prc$|Amt$|Rt$|Rate$|Cnt$/i.test(k));
R.cross = Object.fromEntries(keys.map(k => [k, Object.fromEntries(Object.entries(groups).map(([g, l]) => [g, dist(l, p => v(p.u[k])).slice(0, 5)]))]));
// includeBrdCstTgtPrd true/false 차이 (함께하는 상품 목록)
R.withDiff = P.filter(p => JSON.stringify(p.u.brdCstTgtPrdList) !== JSON.stringify(p.w.brdCstTgtPrdList)).slice(0, 12).map(p => ({ prdId: p.r.prdId, seq: p.r.prdBrcSeq, name: (p.r.prdNm || '').slice(0, 50), list: (p.w.brdCstTgtPrdList || []).slice(0, 8).map(x => Object.fromEntries(Object.entries(x).filter(([k, val]) => val !== null && val !== '' && !SECRET.test(k) && !/img|Url|imgLb/i.test(k)).map(([k, val]) => [k, typeof val === 'object' ? '{…}' : String(val).slice(0, 40)]))) }));
// 방송 칸별 나열
const byT = new Map(); for (const p of P) { const k = p.r.brcBgnDtm.slice(8) + '~' + p.r.brcEndDtm.slice(8) + ' ' + (p.r.brcPgmNm || ''); if (!byT.has(k)) byT.set(k, []); byT.get(k).push(p); }
R.slots = [...byT].map(([t, ps]) => ({ t, when: ps[0].when, items: ps.map(p => `${p.r.prdBrcSeq} · brcExptOrdPssYn=${v(p.u.brcExptOrdPssYn)} tvPrdYn=${v(p.u.tvPrdYn)} dlgPrdId=${v(p.u.dlgPrdId)} prdBrcType=${v(p.u.prdBrcType)} prdBrcStatus=${v(p.u.prdBrcStatus)} isOnAir=${v(p.u.isOnAir)} 함께=${v(p.w.brdCstTgtPrdList)} · ${(p.r.prdNm || '').slice(0, 50)}`) }));
// 상품 페이지 주문 버튼 글자 (편성표에서 상품을 눌러 확인한 주소 쓰기: 첫 상품은 클릭)
R.pages = [];
await page.goto('https://www.gongyoungshop.kr/tvshopping/tvSchedule.do', { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
await sleep(2500);
const targets = P.filter(p => +p.r.prdBrcSeq < 50).filter((p, i, a) => a.findIndex(q => q.u.brcExptOrdPssYn === p.u.brcExptOrdPssYn && q.when === p.when) === i).slice(0, 6);
let tpl = null;
for (const p of targets) {
  try {
    if (!tpl) {
      const before = page.url();
      await page.evaluate(id => { const el = [...document.querySelectorAll('a, [onclick], [data-prdid], [data-prd-id]')].find(e => [...e.attributes].some(a => a.value.includes(id))); el && el.click(); }, String(p.r.prdId));
      await page.waitForURL(u => u.href !== before, { timeout: 15000 });
      const u = new URL(page.url()); tpl = { path: u.pathname, param: [...u.searchParams].find(([, val]) => val === String(p.r.prdId))?.[0] || null, inPath: u.pathname.includes(String(p.r.prdId)) };
      R.productUrl = tpl;
    } else {
      const url = tpl.inPath ? 'https://www.gongyoungshop.kr' + R.productUrl.path.replace(String(targets[0].r.prdId), String(p.r.prdId)) : `https://www.gongyoungshop.kr${tpl.path}?${tpl.param}=${p.r.prdId}`;
      await page.goto(url, { waitUntil: 'networkidle', timeout: 45000 });
    }
    await sleep(1500);
    const info = await page.evaluate(() => { const t = document.body.innerText.replace(/\s+/g, ' '); const around = k => { const i = t.indexOf(k); return i < 0 ? '' : t.slice(Math.max(0, i - 60), i + 80); }; const btns = [...document.querySelectorAll('button, a.btn, .btn')].map(b => b.textContent.replace(/\s+/g, ' ').trim()).filter(s => s && s.length < 30); return { title: document.title, buttons: [...new Set(btns)].slice(0, 25), 방송: around('방송'), 게릴라: around('게릴라'), 주문: around('주문 가능'), 준비중: around('상품준비중') }; });
    R.pages.push({ prdId: p.r.prdId, seq: p.r.prdBrcSeq, when: p.when, brcExptOrdPssYn: v(p.u.brcExptOrdPssYn), ...info });
  } catch (e) { R.pages.push({ prdId: p.r.prdId, err: String(e).slice(0, 120) }); }
}
await browser.close();
fs.mkdirSync('probe/deep', { recursive: true });
fs.writeFileSync('probe/deep/gong4.json', JSON.stringify(R, null, 1));
console.log('공영', R.rows, '행', R.unitTotal, '상품정보');
