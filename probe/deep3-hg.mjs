// 홈앤·공영 3차 (읽기 전용)
//  공영: 화면 자바스크립트에서 관련 함수 전체 코드 → 화면과 같은 방식으로 상품정보 받기 → brcExptOrdPssYn 등 × 편성 순번 × 상품명 문구
//  홈앤: 상품 페이지의 '방송중에만 주문가능' / '방송 종료 후 배송' 글자가 들어 있는 요소 구조, 못 연 페이지 다시, 방송 시각과의 관계
import fs from 'node:fs';
import { chromium } from 'playwright';
const MARK = /방송\s*(에서만|중에만|중\s*(구매|특가|한정|할인|\d|에)|시간에만|한정)|방송한정|생방송\s*(중|에서만|한정)|라이브\s*(에서만|한정)/;
const SECRET = /tel|phone|mobile|mail|addr|zip|ceo|rprs|mngr|manager|staff|^md|cust_?(no|id|name)|mem_?id|sabun|birth|담당|전화|연락|주소|이메일|책임자/i;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const nowKst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
const dist = (rows, f) => { const m = new Map(); for (const r of rows) { const v = f(r); m.set(v, (m.get(v) || 0) + 1); } return [...m].sort((a, b) => b[1] - a[1]); };
// 이름이 나온 곳부터 중괄호 짝이 맞을 때까지 (함수 전체)
function grabBlock(text, name, max = 7000) {
  const out = []; let i = -1;
  while ((i = text.indexOf(name, i + 1)) >= 0 && out.length < 3) {
    const open = text.indexOf('{', i); if (open < 0 || open - i > 200) continue;
    let d = 0, j = open; for (; j < text.length && j - open < max; j++) { if (text[j] === '{') d++; else if (text[j] === '}') { d--; if (!d) break; } }
    out.push(text.slice(Math.max(0, i - 120), j + 1));
  }
  return out;
}
fs.mkdirSync('probe/deep', { recursive: true });
const browser = await chromium.launch();
const ctx = await browser.newContext({ locale: 'ko-KR', timezoneId: 'Asia/Seoul', userAgent: UA });

// ============================== 공영 ==============================
{
  const R = { site: '공영', at: nowKst() };
  const page = await ctx.newPage();
  const scripts = new Map(); const unitResp = []; const schedResp = [];
  page.on('response', async r => { try {
    const u = new URL(r.url()); if (!u.hostname.endsWith('gongyoungshop.kr')) return;
    if (r.request().resourceType() === 'script') scripts.set(u.pathname, await r.text());
    if (/getGoodsUnitInfo/.test(u.pathname)) unitResp.push({ post: r.request().postData() || '', headers: r.request().headers(), json: await r.json().catch(() => null) });
    if (/selectScheduleSub/.test(u.pathname)) schedResp.push({ post: r.request().postData() || '', headers: r.request().headers(), json: await r.json().catch(() => null) });
  } catch {} });
  // 편성표 화면 (2차에서 '편성표' 링크로 확인한 주소)
  await page.goto('https://www.gongyoungshop.kr/tvshopping/tvSchedule.do', { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
  await sleep(3000);
  const html = await page.content();
  const inline = [...html.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]).join('\n');
  const allJs = [...scripts.values()].join('\n') + '\n' + inline;
  R.jsFiles = [...scripts.keys()];
  // 함수 전체 코드
  R.code = {};
  for (const n of ['fn_isGuerrillaRestricted', 'getGoodsUnitInfoAjax', 'scheduleListAjax', 'searchDateScheduleProc', 'fn_setOrdInflUrl', 'brcSchedulledYn', 'prdCstTgtPrdList', 'prdBrcSeq', 'dlgPrdId', 'prdBrcType', 'prdBrcStatus', 'brcExptOrdPssYn', 'gpPrdId'])
    R.code[n] = grabBlock(allJs, n).map(s => s.replace(/[ \t]+/g, ' '));
  // 화면이 실제로 보낸 요청 모양 (편성표·상품정보)
  R.schedRequestSeen = schedResp.map(s => ({ post: s.post.slice(0, 200), contentType: s.headers['content-type'], keys: s.json ? Object.keys(s.json) : null }));
  R.unitRequestSeen = unitResp.map(s => ({ post: s.post.slice(0, 400), contentType: s.headers['content-type'] }));
  // 편성 JSON (화면이 받은 것)
  const sj = (schedResp.find(s => s.json) || {}).json;
  const findArr = o => { if (!o || typeof o !== 'object') return null; for (const v of Object.values(o)) { if (Array.isArray(v) && v.length && v[0] && v[0].prdId) return v; const r = findArr(v); if (r) return r; } return null; };
  const rows = findArr(sj) || [];
  R.schedJsonTop = sj ? Object.keys(sj) : null; R.rows = rows.length;
  // 화면이 받은 상품정보 응답 합치기 + 부족하면 화면과 같은 머리·본문 모양으로 더 받기
  const unit = {};
  for (const u of unitResp) for (const g of (u.json && u.json.goodsUnitInfoList) || []) unit[g.prdId] = g;
  const seen = unitResp.find(u => /prdInfoList/.test(u.post));
  R.unitFromScreen = Object.keys(unit).length;
  if (seen) {
    const base = JSON.parse(seen.post);
    const ids = [...new Set(rows.map(r => r.prdId))].filter(id => !unit[id]);
    for (let i = 0; i < ids.length; i += 10) {
      const body = JSON.stringify({ ...base, prdInfoList: ids.slice(i, i + 10).map((id, j) => ({ ...(base.prdInfoList[0] || {}), idx: j, prdId: id })) });
      const j = await page.evaluate(async ({ body, ct }) => { const r = await fetch('/goods/getGoodsUnitInfo.do', { method: 'POST', headers: { 'Content-Type': ct || 'application/json; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' }, body }); try { return await r.json(); } catch { return { err: r.status }; } }, { body, ct: seen.headers['content-type'] });
      for (const g of j.goodsUnitInfoList || []) unit[g.prdId] = g;
      if (j.err) R.unitErr = j.err;
      await sleep(300);
    }
  }
  R.unitTotal = Object.keys(unit).length;
  // 표
  const P = rows.map(r => ({ r, u: unit[r.prdId] || {}, name: r.prdNm || '', marked: MARK.test(r.prdNm || '') }));
  const v = (o, k) => { const x = o[k]; return x === undefined ? '(없음)' : x === null ? 'null' : typeof x === 'object' ? (Array.isArray(x) ? `[배열 ${x.length}]` : '{객체}') : String(x).slice(0, 30); };
  const groups = { 전체: P, 'prdBrcSeq=1': P.filter(p => String(p.r.prdBrcSeq) === '1'), 'prdBrcSeq 2~49': P.filter(p => +p.r.prdBrcSeq > 1 && +p.r.prdBrcSeq < 50), 'prdBrcSeq≥50': P.filter(p => +p.r.prdBrcSeq >= 50), '상품명 문구 있음': P.filter(p => p.marked), '상품명 문구 없음': P.filter(p => !p.marked) };
  const keysU = [...new Set(P.flatMap(p => Object.keys(p.u)))].filter(k => !SECRET.test(k) && !/img|Url|cach|currentDtm|prdNm|assmt|avg|ordQty|^prdId$|untId|suppId|imgLb|Prc|Amt|Rt$|Rate/i.test(k));
  const keysS = [...new Set(P.flatMap(p => Object.keys(p.r)))].filter(k => !SECRET.test(k) && !/img|Url|file|prdNm|Dtm$|Date|search|page|rows|^rnum|prdId|untId|goodsNo|itemNo|Prc$|ordQty|Id$|Nm$/i.test(k));
  R.crossUnit = Object.fromEntries(keysU.map(k => [k, Object.fromEntries(Object.entries(groups).map(([g, l]) => [g, dist(l, p => v(p.u, k)).slice(0, 5)]))]));
  R.crossSched = Object.fromEntries(keysS.map(k => [k, Object.fromEntries(Object.entries(groups).map(([g, l]) => [g, dist(l, p => v(p.r, k)).slice(0, 5)]))]));
  // 방송 칸별 나열 (편성 순서 그대로)
  const byT = new Map(); for (const p of P) { const k = p.r.brcBgnDtm + ' ' + (p.r.brcPgmNm || ''); if (!byT.has(k)) byT.set(k, []); byT.get(k).push(p); }
  R.slots = [...byT].map(([t, ps]) => ({ t, items: ps.map(p => ({ seq: p.r.prdBrcSeq, name: p.name.slice(0, 70), tvPrdYn: v(p.u, 'tvPrdYn'), brcExptOrdPssYn: v(p.u, 'brcExptOrdPssYn'), dlgPrdId: v(p.u, 'dlgPrdId'), prdBrcType: v(p.u, 'prdBrcType'), prdBrcStatus: v(p.u, 'prdBrcStatus'), isOnAir: v(p.u, 'isOnAir'), brcBgnDtm: v(p.u, 'brcBgnDtm'), scheduleTime: v(p.u, 'scheduleTime'), goodsSctCd: v(p.r, 'goodsSctCd'), onairYn: v(p.r, 'onairYn'), manprdPattnCd: v(p.r, 'manprdPattnCd'), schedTvPrdYn: v(p.r, 'tvPrdYn') })) }));
  await page.close();
  fs.writeFileSync('probe/deep/gong3.json', JSON.stringify(R, null, 1));
  console.log('공영', rows.length, '행', R.unitTotal, '상품정보');
}

// ============================== 홈앤 ==============================
{
  const R = { site: '홈앤', at: nowKst() };
  const prev = JSON.parse(fs.readFileSync('probe/deep/hns2.json', 'utf8'));
  const prods = prev.products.map(p => ({ code: p.code, time: p.time, idx: p.idx, box: p.box, listName: p.listName }));
  const page = await ctx.newPage();
  R.products = [];
  for (const p of prods) {
    let rec = { ...p };
    for (let t = 0; t < 2; t++) {
      try {
        await page.goto(`https://www.hnsmall.com/display/goods.do?goods_code=${p.code}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.waitForFunction(() => document.title && document.title.length > 3, { timeout: 15000 }).catch(() => {});
        await sleep(800);
        rec.info = await page.evaluate(() => {
          const find = txt => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let n; while ((n = w.nextNode())) if (n.nodeValue.includes(txt)) { const el = n.parentElement; const chain = []; let e = el; for (let k = 0; e && k < 5; k++, e = e.parentElement) chain.push(e.tagName.toLowerCase() + (e.id ? '#' + e.id : '') + (e.className && typeof e.className === 'string' ? '.' + e.className.trim().split(/\s+/).join('.') : '')); const vis = !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length); return { chain, visible: vis, outer: el.outerHTML.replace(/\s+/g, ' ').slice(0, 300) }; } return null; };
          return { title: document.title, onlyOnAir: find('방송중에만 주문가능'), afterShip: find('방송 종료 후 배송'), tvTag: find('[TV상품]'), alarm: find('방송알림'), remain: document.querySelector('#onAirRemain') ? document.querySelector('#onAirRemain').getAttribute('onAirRemainTime') : null };
        });
        if (rec.info.title && rec.info.title.length > 3) break;
      } catch (e) { rec.err = String(e).slice(0, 120); }
      await sleep(1500);
    }
    R.products.push(rec);
    await sleep(250);
  }
  // 요소 구조 모음 (같은 글자가 어떤 요소에서 나오는지)
  const P = R.products.filter(p => p.info && p.info.title);
  R.loaded = P.length;
  R.structure = { onlyOnAir: dist(P.filter(p => p.info.onlyOnAir), p => p.info.onlyOnAir.chain.join(' < ') + (p.info.onlyOnAir.visible ? ' (보임)' : ' (숨김)')), afterShip: dist(P.filter(p => p.info.afterShip), p => p.info.afterShip.chain.join(' < ') + (p.info.afterShip.visible ? ' (보임)' : ' (숨김)')) };
  R.outerSamples = { onlyOnAir: [...new Set(P.filter(p => p.info.onlyOnAir).map(p => p.info.onlyOnAir.outer))].slice(0, 4), afterShip: [...new Set(P.filter(p => p.info.afterShip).map(p => p.info.afterShip.outer))].slice(0, 4) };
  R.byProduct = P.map(p => `${p.time.slice(0, 13)} | ${p.idx} ${p.box} | 방송중에만:${p.info.onlyOnAir ? (p.info.onlyOnAir.visible ? '보임' : '숨김') : '-'} 종료후배송:${p.info.afterShip ? (p.info.afterShip.visible ? '보임' : '숨김') : '-'} | ${p.info.title.slice(0, 60)}`);
  await page.close();
  fs.writeFileSync('probe/deep/hns3.json', JSON.stringify(R, null, 1));
  console.log('홈앤', R.loaded, '/', prods.length);
}
await browser.close();
