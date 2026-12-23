// 홈앤·공영 2차 (읽기 전용). 1차에서 화면이 실제로 부른 주소만 쓴다.
//  홈앤: 편성 조각 /gen/areaCacheView/gca/60000059/8005369 (편성표 화면이 부름) · 상품 /display/goods.do?goods_code= (편성표에서 눌러서 확인)
//  공영: 상품 정보 /goods/getGoodsUnitInfo.do (첫 화면이 부름, 보낸 본문 모양 그대로) · 편성표 화면은 첫 화면 HTML·JS에서 주소를 찾아서 연다
//  + 각 사이트 자바스크립트 파일에서 관련 칸 이름이 쓰이는 코드 부분을 그대로 뽑는다
import fs from 'node:fs';
import { chromium } from 'playwright';
const MARK = /방송\s*(에서만|중에만|중\s*(구매|특가|한정|할인|\d|에)|시간에만|한정)|방송한정|생방송\s*(중|에서만|한정)|라이브\s*(에서만|한정)/;
const SECRET = /tel|phone|mobile|mail|addr|zip|ceo|rprs|mngr|manager|staff|^md|cust_?(no|id|name)|mem_?id|sabun|birth|담당|전화|연락|주소|이메일|책임자/i;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const kst = k => new Date(Date.now() + 9 * 3600e3 + k * 864e5).toISOString().slice(0, 10);
fs.mkdirSync('probe/deep', { recursive: true });
async function get(url, opt = {}) { for (let t = 0; t < 3; t++) { try { const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'ko-KR,ko;q=0.9', ...(opt.headers || {}) }, signal: AbortSignal.timeout(25000), ...opt }); return { status: r.status, text: await r.text() }; } catch (e) { await sleep(1500); } } return { status: 0, text: '' }; }
// 스크립트 안 "이름: '값'" / 이름 = "값" / var 이름 = 숫자
function scriptVars(html) {
  const out = {};
  for (const m of html.matchAll(/(?:var|let|const)?\s*["']?([A-Za-z_]\w{2,40})["']?\s*[:=]\s*(?:["']([^"'\n<]{0,60})["']|(-?\d+(?:\.\d+)?|true|false|null)\b)/g)) {
    const k = m[1], v = m[2] ?? m[3]; if (SECRET.test(k)) continue; if (!(k in out)) out[k] = v;
  }
  return out;
}
const hiddenInputs = html => Object.fromEntries([...html.matchAll(/<input[^>]*type=["']?hidden["']?[^>]*>/gi)].map(t => { const n = (t[0].match(/\b(?:name|id)=["']([^"']+)/i) || [])[1]; const v = (t[0].match(/\bvalue=["']([^"']*)/i) || [])[1] ?? ''; return [n, v]; }).filter(([n]) => n && !SECRET.test(n)));
const textOf = html => html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
// 자바스크립트 파일에서 키워드가 쓰인 코드 조각
async function jsHunt(base, srcs, keys) {
  const hits = {}, files = [];
  for (const s of [...new Set(srcs)].slice(0, 60)) {
    const u = new URL(s, base); if (!u.hostname.includes(new URL(base).hostname.replace(/^www\./, ''))) continue;
    const r = await get(u.href); files.push({ path: u.pathname, status: r.status, bytes: r.text.length });
    for (const k of keys) { let i = -1, n = 0; while ((i = r.text.indexOf(k, i + 1)) >= 0 && n < 4) { (hits[k] = hits[k] || []).push({ file: u.pathname, code: r.text.slice(Math.max(0, i - 220), i + 260).replace(/\s+/g, ' ') }); n++; } }
    await sleep(150);
  }
  return { files, hits };
}
const dist = (rows, f) => { const m = new Map(); for (const r of rows) { const v = f(r); m.set(v, (m.get(v) || 0) + 1); } return [...m].sort((a, b) => b[1] - a[1]); };

const browser = await chromium.launch();
const ctx = await browser.newContext({ locale: 'ko-KR', timezoneId: 'Asia/Seoul', userAgent: UA });

// ============================== 홈앤 ==============================
{
  const R = { site: '홈앤', at: new Date().toISOString() };
  // a) 편성 조각 (편성표 화면이 부른 주소). 날짜 바꾸는 법은 화면의 날짜 버튼에서 찾는다
  const page = await ctx.newPage();
  const seen = [];
  page.on('request', q => { const u = new URL(q.url()); if (u.hostname.endsWith('hnsmall.com') && /areaCacheView|schedule/i.test(u.pathname)) seen.push({ method: q.method(), path: u.pathname, params: Object.fromEntries(u.searchParams), post: q.postData() || '' }); });
  await page.goto('https://www.hnsmall.com/display/tvschedule', { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
  await sleep(2000);
  // 날짜 버튼 모양 기록 (내일 누르기)
  R.dateButtons = await page.evaluate(() => [...document.querySelectorAll('[onclick], a')].filter(e => /\d{1,2}\.\d{1,2}|\d{8}|내일|오늘/.test((e.textContent || '') + (e.getAttribute('onclick') || ''))).slice(0, 15).map(e => ({ text: (e.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 20), onclick: (e.getAttribute('onclick') || '').slice(0, 100) })));
  R.scheduleRequests = seen.slice();
  const fragHtml = await page.evaluate(async () => (await fetch('/gen/areaCacheView/gca/60000059/8005369')).text());
  R.fragBytes = fragHtml.length;
  // 편성 조각 안 상품 요소: 요소와 조상(방송 칸까지)의 모든 속성
  await page.setContent(fragHtml, { waitUntil: 'domcontentloaded' });
  R.slots = await page.evaluate(() => {
    const out = [];
    for (const li of document.querySelectorAll('li.item')) {
      const t = li.querySelector('.live-time'); if (!t) continue;
      const liAttrs = Object.fromEntries([...li.attributes].map(a => [a.name, a.value.slice(0, 80)]));
      const prods = []; const seen = new Set();
      for (const el of li.querySelectorAll('[onclick*="goGoods("]')) {
        const m = el.getAttribute('onclick').match(/goGoods\('(\d+)'\s*,\s*'([^']*)'/); if (!m || seen.has(m[1])) continue; seen.add(m[1]);
        const chain = []; let e = el; while (e && e !== li) { chain.push({ tag: e.tagName.toLowerCase(), attrs: Object.fromEntries([...e.attributes].filter(a => a.name !== 'onclick' && a.name !== 'src').map(a => [a.name, a.value.slice(0, 60)])) }); e = e.parentElement; }
        const card = el.closest('.prd-box, .sub-prd') || el.parentElement;
        prods.push({ code: m[1], arg2: m[2], box: el.closest('.sub-prd') ? 'sub-prd' : el.closest('.prd-box') ? 'prd-box' : '(기타)', name: (card.querySelector('.tit, .name, .prd-name, p, strong') || card).textContent.replace(/\s+/g, ' ').trim().slice(0, 140), cardText: card.textContent.replace(/\s+/g, ' ').trim().slice(0, 200), chain });
      }
      out.push({ time: t.textContent.replace(/\s+/g, ' ').trim().slice(0, 40), liAttrs, prods });
    }
    return out;
  });
  R.goGoodsArg2 = dist(R.slots.flatMap(s => s.prods), p => p.arg2).slice(0, 10);
  // b) 상품 페이지 전부 (편성표에서 눌러서 확인한 주소 /display/goods.do?goods_code=)
  const KEYS = ['multiBroadYn', 'seqFrameNo', 'firstBdDate', 'btnLiveShow', 'onAirBroadBdEtimeSecond', 'cardPromoYn', 'cardImmediateYn', 'orderPrice', 'nowDateStr', 'sourcing_media', 'channel_code', 'lgroup_name', 'brand_name', 'entp_name'];
  const MSG = ['방송중에만 주문가능', '본 상품은 방송 종료 후 배송', '[TV상품]', '방송알림', '쇼핑특별가', 'ARS', '상담'];
  const prods = R.slots.flatMap(s => s.prods.map((p, i) => ({ ...p, time: s.time, idx: i, slotN: s.prods.length })));
  const allVarNames = new Map(); let firstHtml = '';
  R.products = [];
  const pp = await ctx.newPage(); const scriptSrcs = new Set();
  pp.on('request', q => { if (q.resourceType() === 'script') scriptSrcs.add(q.url()); });
  for (const p of prods) {
    let r = { status: 0, text: '' };
    try { const resp = await pp.goto(`https://www.hnsmall.com/display/goods.do?goods_code=${p.code}`, { waitUntil: 'domcontentloaded', timeout: 45000 }); await sleep(1200); r = { status: resp ? resp.status() : 0, text: await pp.content() }; } catch (e) { r = { status: -1, text: '' }; }
    if (!firstHtml && r.status === 200) firstHtml = r.text;
    const vars = scriptVars(r.text), hid = hiddenInputs(r.text), txt = textOf(r.text);
    for (const k of Object.keys(vars)) allVarNames.set(k, (allVarNames.get(k) || 0) + 1);
    const title = (r.text.match(/<title>([^<]*)/) || [])[1] || '';
    R.products.push({ code: p.code, time: p.time, idx: p.idx, slotN: p.slotN, box: p.box, arg2: p.arg2, listName: p.name, title: title.replace(/\s+/g, ' ').trim().slice(0, 140), status: r.status,
      markedList: MARK.test(p.name), markedTitle: MARK.test(title),
      vars: Object.fromEntries(KEYS.map(k => [k, vars[k] ?? '(없음)'])), dcAmtAPM: hid.dcAmtAPM ?? '(없음)', msg: Object.fromEntries(MSG.map(m => [m, txt.includes(m)])) });
    await sleep(200);
  }
  R.varNames = [...allVarNames].sort((a, b) => b[1] - a[1]);
  // c) 표: 칸 값 × (자리, 문구, '방송중에만 주문가능')
  const P = R.products.filter(p => p.status === 200);
  const cross = f => ({ 전체: dist(P, f), '자리=prd-box': dist(P.filter(p => p.box === 'prd-box'), f), '자리=sub-prd': dist(P.filter(p => p.box === 'sub-prd'), f), '상품명 문구 있음': dist(P.filter(p => p.markedTitle), f), '방송중에만주문가능 있음': dist(P.filter(p => p.msg['방송중에만 주문가능']), f), '방송중에만주문가능 없음': dist(P.filter(p => !p.msg['방송중에만 주문가능']), f) });
  R.cross = Object.fromEntries([...KEYS.map(k => [k, cross(p => p.vars[k])]), ['dcAmtAPM>0', cross(p => +p.dcAmtAPM > 0 ? 'Y' : 'N')], ...MSG.map(m => ['글자:' + m, cross(p => p.msg[m] ? '있음' : '없음')])]);
  // d) 자바스크립트: 상품 페이지가 불러오는 js 파일에서 관련 이름이 쓰인 코드
  await pp.close();
  const srcs = [...scriptSrcs, ...[...firstHtml.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)].map(m => m[1])];
  const inline = [...firstHtml.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]).join('\n');
  const keys = ['btnLiveShow', 'multiBroadYn', 'onAirBroadBdEtimeSecond', 'seqFrameNo', 'firstBdDate', '방송중에만', 'dcAmtAPM', 'cardPromoYn', 'goGoods'];
  R.js = await jsHunt('https://www.hnsmall.com/', srcs, keys);
  R.inlineHits = Object.fromEntries(keys.map(k => { const out = []; let i = -1; while ((i = inline.indexOf(k, i + 1)) >= 0 && out.length < 4) out.push(inline.slice(Math.max(0, i - 220), i + 260).replace(/\s+/g, ' ')); return [k, out]; }));
  // 편성 조각 HTML에서 goGoods 정의
  await page.goto('https://www.hnsmall.com/display/tvschedule', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
  R.goGoodsSource = await page.evaluate(() => typeof window.goGoods === 'function' ? String(window.goGoods).slice(0, 1500) : '(없음)');
  await page.close();
  fs.writeFileSync('probe/deep/hns2.json', JSON.stringify(R, null, 1));
  console.log('홈앤', R.slots.length, '칸', R.products.length, '상품');
}

// ============================== 공영 ==============================
{
  const R = { site: '공영', at: new Date().toISOString() };
  const page = await ctx.newPage();
  const reqs = [];
  page.on('request', q => { const u = new URL(q.url()); if (u.hostname.endsWith('gongyoungshop.kr') && ['xhr', 'fetch', 'document'].includes(q.resourceType())) reqs.push({ type: q.resourceType(), method: q.method(), path: u.pathname, params: [...u.searchParams.keys()], post: (q.postData() || '').slice(0, 300) }); });
  await page.goto('https://www.gongyoungshop.kr/', { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
  await sleep(2000);
  // 편성표로 가는 길: 첫 화면 요소 중 글자·이미지 설명·주소에 편성/schedule/tvshopping 이 든 것
  R.scheduleEntrances = await page.evaluate(() => [...document.querySelectorAll('a, button, [onclick]')].map(e => ({ text: (e.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 30), alt: e.querySelector('img')?.alt || '', href: e.getAttribute('href') || '', onclick: (e.getAttribute('onclick') || '').slice(0, 120) })).filter(x => /편성|schedule|tvshopping|brcSchd|tvSchd/i.test(x.text + x.alt + x.href + x.onclick)).slice(0, 20));
  const ent = R.scheduleEntrances.find(x => /^(TV)?편성표$/.test(x.text) && x.href && !/^#|^javascript/i.test(x.href));
  R.entranceUsed = ent || null;
  reqs.length = 0;
  const prdListReqs = [];
  page.on('response', async r => { try { const u = new URL(r.url()); if (!u.hostname.endsWith('gongyoungshop.kr')) return; const t = await r.text(); if (t.includes('<prdList>')) prdListReqs.push({ method: r.request().method(), path: u.pathname, params: [...u.searchParams.keys()], post: (r.request().postData() || '').slice(0, 300), bytes: t.length }); } catch {} });
  if (ent) await page.goto(new URL(ent.href, 'https://www.gongyoungshop.kr/').href, { waitUntil: 'networkidle', timeout: 60000 }).catch(() => {});
  else if (R.scheduleEntrances[0]) { await page.evaluate(txt => { const e = [...document.querySelectorAll('a, button, [onclick]')].find(e => (e.textContent || '').includes(txt)); e && e.click(); }, R.scheduleEntrances[0].text).catch(() => {}); await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {}); }
  await sleep(2500);
  R.schedulePage = { path: new URL(page.url()).pathname, params: [...new URL(page.url()).searchParams.keys()], title: await page.title() };
  R.scheduleRequests = reqs.slice();
  // 편성 데이터 요청 (화면이 부른 것 중 prdList XML / JSON)
  R.prdListRequests = prdListReqs.slice();
  let schedReq = prdListReqs[0];
  R.scheduleSource = schedReq ? { ...schedReq, from: '편성표 화면이 부른 요청' } : null;
  // 화면에서 못 찾으면: 수집 코드(collect.mjs)가 쓰고 있고 실제로 응답이 오는 주소 (12/23 수집 로그 slots 25)
  if (!schedReq) { schedReq = { path: '/tvshopping/selectScheduleSub.do', method: 'POST', post: 'brcStdDate=00000000' }; R.scheduleSource = { ...schedReq, from: 'collect.mjs 주소 (화면에서 못 찾음)' }; }
  let rows = [];
  if (schedReq) {
    const body = schedReq.post.replace(/(brcStdDate=)\d{8}/, '$1' + kst(0).replace(/-/g, ''));
    const x = await page.evaluate(async ({ path, body }) => (await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }, body })).text(), { path: schedReq.path, body });
    R.scheduleBytes = x.length; R.scheduleHead = x.slice(0, 300);
    rows = [...x.matchAll(/<prdList>([\s\S]*?)<\/prdList>/g)].map(m => Object.fromEntries([...m[1].matchAll(/<([A-Za-z0-9_]+)>([\s\S]*?)<\/\1>/g)].map(t => [t[1], t[2].replace(/<!\[CDATA\[|\]\]>/g, '').trim()])));
  }
  R.rows = rows.length;
  R.scheduleFields = Object.fromEntries([...new Set(rows.flatMap(Object.keys))].map(k => [k, SECRET.test(k) ? '(가림)' : dist(rows, r => (r[k] ?? '(없음)').slice(0, 40)).slice(0, 6)]));
  // 방송 칸 묶음 후보
  R.groupBy = ['brcBgnDtm', 'brcPgmSchdgId', 'brcPgmId'].filter(k => rows.some(r => k in r)).map(k => { const g = new Map(); for (const r of rows) g.set(r[k], (g.get(r[k]) || 0) + 1); return { 칸: k, 묶음수: g.size, 묶음당상품수: dist([...g.values()], n => n) }; });
  // 상품 정보 데이터 (첫 화면이 보낸 본문 모양 그대로, 상품번호만 편성표 것으로)
  const unitReq = reqs.find(r => /getGoodsUnitInfo/.test(r.path)) || R.scheduleRequests.find(r => /getGoodsUnitInfo/.test(r.path));
  R.unitInfoBodySeen = unitReq ? unitReq.post : '(첫 화면 요청 기록에서 다시 찾음)';
  const ids = [...new Set(rows.map(r => r.prdId).filter(Boolean))];
  const unit = {};
  for (const flag of [true, false]) {
    for (let i = 0; i < ids.length; i += 20) {
      const body = JSON.stringify({ isSearchYn: false, includeBrdCstTgtPrd: flag, isSlStsCd130: false, prdInfoList: ids.slice(i, i + 20).map((id, j) => ({ idx: j, prdId: +id })) });
      const j = await page.evaluate(async body => { const r = await fetch('/goods/getGoodsUnitInfo.do', { method: 'POST', headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body }); try { return await r.json(); } catch { return { err: r.status }; } }, body);
      for (const g of j.goodsUnitInfoList || []) (unit[g.prdId] = unit[g.prdId] || {})[flag ? 'with' : 'without'] = g;
      await sleep(300);
    }
  }
  R.unitCount = Object.keys(unit).length;
  // 표: 편성표 순번(prdBrcSeq) × 상품정보 칸 값 × 상품명 문구
  const P = rows.map(r => { const u = (unit[r.prdId] || {}).with || {}; return { prdId: r.prdId, seq: r.prdBrcSeq, sched: r, u, name: u.prdNm || r.prdNm || '', marked: MARK.test(u.prdNm || r.prdNm || '') }; });
  const ukeys = [...new Set(P.flatMap(p => Object.keys(p.u)))].filter(k => !SECRET.test(k) && !/img|Url|cach|currentDtm|prdNm|assmt|avg|ordQty|prdId$|untId|suppId|imgLb/i.test(k));
  const cross = f => ({ 전체: dist(P, f).slice(0, 6), 'seq=1': dist(P.filter(p => p.seq === '1'), f).slice(0, 6), 'seq≠1': dist(P.filter(p => p.seq !== '1'), f).slice(0, 6), '상품명 문구 있음': dist(P.filter(p => p.marked), f).slice(0, 6) });
  R.cross = Object.fromEntries(ukeys.map(k => [k, cross(p => { const v = p.u[k]; return v === null ? 'null' : typeof v === 'object' ? (Array.isArray(v) ? `[배열 ${v.length}]` : '{객체}') : String(v).slice(0, 30); })]));
  // includeBrdCstTgtPrd true/false 차이
  R.flagDiff = ids.slice(0, 60).map(id => { const a = (unit[id] || {}).with || {}, b = (unit[id] || {}).without || {}; const diff = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter(k => !/cach|currentDtm/.test(k) && JSON.stringify(a[k]) !== JSON.stringify(b[k])); return diff.length ? { id, diff: diff.map(k => k + ': ' + JSON.stringify(b[k]).slice(0, 60) + ' → ' + JSON.stringify(a[k]).slice(0, 200)) } : null; }).filter(Boolean).slice(0, 20);
  // brdCstTgtPrdList 안 모양
  R.brdCstSample = P.filter(p => Array.isArray(p.u.brdCstTgtPrdList) && p.u.brdCstTgtPrdList.length).slice(0, 4).map(p => ({ prdId: p.prdId, seq: p.seq, name: p.name.slice(0, 60), list: p.u.brdCstTgtPrdList.slice(0, 6).map(x => Object.fromEntries(Object.entries(x).filter(([k, v]) => v !== null && v !== '' && !SECRET.test(k) && !/img|Url/i.test(k)).map(([k, v]) => [k, String(v).slice(0, 50)]))) }));
  // 칸별 예: 방송 칸 하나씩 (순번 순서대로 이름·주요 칸)
  const byT = new Map(); for (const p of P) { const k = p.sched.brcBgnDtm; if (!byT.has(k)) byT.set(k, []); byT.get(k).push(p); }
  R.slotSamples = [...byT].slice(0, 14).map(([t, ps]) => ({ t, items: ps.map(p => `${p.seq} · ${p.name.slice(0, 50)} · tvPrdYn=${p.u.tvPrdYn} brcExptOrdPssYn=${p.u.brcExptOrdPssYn} dlgPrdId=${p.u.dlgPrdId} prdBrcType=${p.u.prdBrcType} isOnAir=${p.u.isOnAir} brdCst=${Array.isArray(p.u.brdCstTgtPrdList) ? p.u.brdCstTgtPrdList.length : p.u.brdCstTgtPrdList}`) }));
  // 자바스크립트: 공영 화면 js에서 관련 이름이 쓰인 코드
  const html = await page.content();
  const srcs = [...html.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)].map(m => m[1]);
  const keys = ['includeBrdCstTgtPrd', 'brdCstTgtPrdList', 'brcExptOrdPssYn', 'dlgPrdId', 'prdBrcType', 'prdBrcStatus', 'isOnAir', 'prdBrcSeq', 'tvPrdYn', 'selectScheduleSub', 'getGoodsUnitInfo'];
  R.js = await jsHunt('https://www.gongyoungshop.kr/', srcs, keys);
  const inline = [...html.matchAll(/<script(?![^>]*src)[^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]).join('\n');
  R.inlineHits = Object.fromEntries(keys.map(k => { const out = []; let i = -1; while ((i = inline.indexOf(k, i + 1)) >= 0 && out.length < 4) out.push(inline.slice(Math.max(0, i - 220), i + 260).replace(/\s+/g, ' ')); return [k, out]; }));
  await page.close();
  fs.writeFileSync('probe/deep/gong2.json', JSON.stringify(R, null, 1));
  console.log('공영', rows.length, '행', R.unitCount, '상품정보');
}
await browser.close();
