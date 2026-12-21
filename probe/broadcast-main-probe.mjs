// 방송 대표상품 표시 찾기 (읽기 전용). Node 22+, Playwright(HTML 파싱용, 페이지 JS는 끔).
// 상품명/문구는 판단에 쓰지 않음. 각 방송 칸에서 "딱 한 상품에만 붙은" 필드·클래스·data 속성을 원본에서 찾는다.
// 사용: node broadcast-main-probe.mjs [YYYY-MM-DD]   → broadcast-main-probe.json
import fs from 'node:fs';
const kst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
const D = process.argv.find(a => /^\d{4}-\d{2}-\d{2}$/.test(a)) || kst();
const Y = D.replaceAll('-', ''), S = D.replaceAll('-', '/');
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function get(url, opt = {}) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(20000), headers: { 'User-Agent': UA, 'Accept-Language': 'ko-KR,ko;q=0.9', Accept: '*/*' }, ...opt });
    const t = await r.text();
    return { ok: r.ok, http: r.status, t };
  } catch (e) { return { ok: false, http: 0, err: e.name + ':' + (e.cause?.code || '') }; }
}
const hm = ms => new Date(Number(ms) + 9 * 3600e3).toISOString().slice(11, 16);
const SKIPF = /(nm|name|title|img|image|url|link|txt|text|cntn|desc|copy|msg|path|html|vod|video|Str$|^ga|alarm|price|prc|amt|rate|cnt|count|qty|score|scrg|eval|review|sell|dtm|date|time|dt$|^d$|^s$|^e$)/i;
const scal = o => Object.fromEntries(Object.entries(o || {}).filter(([k, v]) => ['string', 'number', 'boolean'].includes(typeof v) && !SKIPF.test(k) && String(v).length <= 24).map(([k, v]) => [k, String(v)]));
const item = (o, src, code, name) => ({ code: String(code ?? ''), name: String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 30), src, f: scal(o) });

// ---------- JSON 소스: 방송 칸 → 상품 목록 ----------
const nsSlots = j => (j?.data?.resultData?.totalOrgan || j?.data?.resultData?.ctcomOrgan || j?.data?.resultData?.shopPlusOrgan || []).map(o => {
  const items = [], g = o.goods || {};
  items.push(item(g, 'goods', g.partNumber || g.goodsCd, g.productNm || g.goodsNm));
  for (const [k, v] of Object.entries(o)) if (Array.isArray(v)) for (const s of v) { const x = s?.goods || s; if (x && (x.productNm || x.goodsNm)) items.push(item(x, k, x.partNumber || x.goodsCd, x.productNm || x.goodsNm)); }
  return { time: String(o.startDtm || '').slice(8, 12), items };
});
const cjSlots = j => (j?.result?.programList || []).map(p => ({ time: hm(p.bdStrDtm), items: (p.itemList || []).map(x => item(x, 'itemList', x.itemCd, x.itemNm)) }));
const lotteSlots = j => (j?.body?.prod || []).map(p => ({ time: p.stime, items: [item(p, 'prod', p.goodsNo, p.name), ...(p.related || []).map(x => item(x, 'related', x.goodsNo, x.name)), ...(p.relatedAdd || []).map(x => item(x, 'relatedAdd', x.goodsNo, x.name))] }));
const ktSlots = j => (j?.data?.tvScheduleList || []).map(x => ({ time: String(x.brdBgnDtm || '').slice(11, 16), items: (x.productList || []).map(p => item(p, 'productList', p.prdId, p.prdNm)) }));
function hyundaiSlots(list) {
  const m = new Map();
  for (const b of list) {
    const k = b.bfmtNo || (b.brodChnlNm + b.brodStrtDtmParam);
    if (!m.has(k)) m.set(k, { time: `${b.brodChnlNm} ${b.brodStrtDtm}`, items: [] });
    const s = m.get(k);
    s.items.push(item(b, 'broadItemList', b.slitmCd, b.slitmNm));
    for (const w of b.withItemList || []) s.items.push(item(w, 'withItemList', w.slitmCd, w.slitmNm));
  }
  return [...m.values()];
}
function gongSlots(x) {
  const tag = (b, t) => (b.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`)) || [])[1] || '';
  const m = new Map();
  for (const [, b] of x.matchAll(/<prdList>([\s\S]*?)<\/prdList>/g)) {
    const k = tag(b, 'brcBgnDtm'); if (!m.has(k)) m.set(k, { time: k.slice(8, 12), items: [] });
    const o = Object.fromEntries([...b.matchAll(/<(\w+)>([^<]{0,40})<\/\1>/g)].map(r => [r[1], r[2]]));
    m.get(k).items.push(item(o, 'prdList', o.prdId || o.prdCd, o.prdNm));
  }
  return [...m.values()];
}

// ---------- HTML 소스: 방송 칸 요소 → 상품 요소 ----------
// slot: 방송 칸 요소, prod: 상품 요소, code: 상품코드 꺼내는 법
const HTML = {
  gs: { slot: '.prd-group-wrap', prod: 'article[data-prdcd]', code: 'attr:data-prdcd', time: '[data-broadStartDate]|data-broadStartDate' },
  ssg: { slot: 'dl', need: '._time', prod: '[data-gtm-item-id]', code: 'attr:data-gtm-item-id', time: '._time' },
  hns: { slot: 'li.item', need: '.live-time', prod: '[onclick*="goGoods("]', code: /goGoods\('(\d+)'/, time: '.live-time' },
  sk: { slotFrom: '.timebox', until: '.product_tbl', prod: '[onclick*="goGoodsDetail("], [p-id]', code: /^(\d{6,})$|goGoodsDetail\('(\d+)/, time: '.timebox' },
  w: { slotFrom: '.schedule_left', until: '.schedule_right', prod: '[onclick*="goods"], a[href*="/display/goods/"]', code: /(?:display\/goods\/|goodsCode['"=:,\s(]+|goGoods\w*\(\s*['"]?)(\d{6,})/, time: '.time' },
};
let browser = null;
async function htmlSlots(html, cfg) {
  if (!browser) { const { chromium } = await import('playwright'); browser = await chromium.launch(); }
  const ctx = await browser.newContext({ javaScriptEnabled: false });
  const page = await ctx.newPage();
  await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const out = await page.evaluate(cfg => {
    const re = cfg.code instanceof Object && cfg.code.src ? new RegExp(cfg.code.src) : null;
    const codeOf = el => {
      if (typeof cfg.code === 'string') return el.getAttribute(cfg.code.slice(5)) || '';
      const s = [...el.attributes].map(a => a.value).join(' ');
      const m = [...el.attributes].map(a => a.value.match(re)).find(Boolean); return m ? (m[1] || m[2] || '') : '';
    };
    let slots = [];
    if (cfg.slot) slots = [...document.querySelectorAll(cfg.slot)].filter(s => !cfg.need || s.querySelector(cfg.need));
    else slots = [...document.querySelectorAll(cfg.slotFrom)].map(t => { let e = t; while (e.parentElement && !(e.querySelector(cfg.until) && e.querySelector(cfg.slotFrom) === t && e.querySelectorAll(cfg.slotFrom).length === 1)) e = e.parentElement; return e; });
    const tok = el => { const t = []; for (const c of el.classList) t.push('class:' + c); for (const a of el.attributes) if (a.name.startsWith('data-') && !/prdcd|item-id|item-name|item-brand|item-price|item-categ|item-variant|item-index|src|img|url|date|time|pgminfo/i.test(a.name) && a.value.length <= 14) t.push(a.name + '=' + a.value); return t; };
    return slots.map(s => {
      let time = '';
      const [sel, attr] = cfg.time.split('|'); const te = s.matches(sel) ? s : s.querySelector(sel);
      if (te) time = attr ? te.getAttribute(attr) || '' : (te.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 14);
      const seen = new Map();
      for (const el of s.querySelectorAll(cfg.prod)) {
        const c = codeOf(el); if (!c || seen.has(c)) continue;
        const path = []; let e = el; while (e && e !== s) { path.push(...tok(e)); e = e.parentElement; }
        const nm = el.getAttribute('data-gtm-item-name') || el.querySelector('img')?.getAttribute('alt') || el.textContent || '';
        seen.set(c, { code: c, name: nm.replace(/\s+/g, ' ').trim().slice(0, 30), src: 'dom', tokens: [...new Set(path)] });
      }
      return { time, items: [...seen.values()] };
    }).filter(x => x.items.length);
  }, { ...cfg, code: cfg.code instanceof RegExp ? { src: cfg.code.source } : cfg.code });
  await ctx.close();
  return out;
}

// ---------- 분석: 칸마다 딱 한 상품에만 있는 표시 ----------
function analyze(slots) {
  for (const sl of slots) { const seen = new Set(); sl.items = sl.items.filter(it => it.code && !seen.has(it.code) && seen.add(it.code)); }
  const multi = slots.filter(s => s.items.length >= 2);
  const tally = new Map(); const srcU = new Map();
  for (const s of multi) {
    const toks = s.items.map(it => it.tokens ? it.tokens : Object.entries(it.f).map(([k, v]) => k + '=' + v));
    const cnt = new Map(); toks.forEach(ts => new Set(ts).forEach(t => cnt.set(t, (cnt.get(t) || 0) + 1)));
    for (const [t, n] of cnt) if (n === 1) { const i = toks.findIndex(ts => ts.includes(t)); const r = tally.get(t) || { slots: 0, first: 0 }; r.slots++; if (i === 0) r.first++; tally.set(t, r); }
    const sc = new Map(); s.items.forEach(it => sc.set(it.src, (sc.get(it.src) || 0) + 1));
    for (const [k, n] of sc) if (n === 1) { const i = s.items.findIndex(it => it.src === k); const r = srcU.get(k) || { slots: 0, first: 0 }; r.slots++; if (i === 0) r.first++; srcU.set(k, r); }
  }
  const pct = n => Math.round(100 * n / (multi.length || 1));
  const cand = [...tally].map(([t, r]) => ({ mark: t, slotsPct: pct(r.slots), firstPct: Math.round(100 * r.first / r.slots) })).filter(x => x.slotsPct >= 60).sort((a, b) => b.slotsPct - a.slotsPct).slice(0, 8);
  const struct = [...srcU].map(([k, r]) => ({ array: k, slotsPct: pct(r.slots), firstPct: Math.round(100 * r.first / r.slots) })).filter(x => x.slotsPct >= 60);
  const vals = new Map();
  for (const sl of slots) sl.items.forEach((it, i) => { const ent = it.tokens ? it.tokens.map(t => t.includes('=') ? t.split('=') : [t, '있음']) : Object.entries(it.f); for (const [k, v] of ent) { if (!vals.has(k)) vals.set(k, new Map()); const m = vals.get(k); if (!m.has(v)) m.set(v, { n: 0, first: 0, ex: [] }); const r = m.get(v); r.n++; if (i === 0) r.first++; if (r.ex.length < 3) r.ex.push(it.name); } });
  const values = {};
  for (const [k, m] of vals) if (m.size >= 2 && m.size <= 5 && !/Cd$|Id$|No$|Seq$/.test(k) || /prdBrcSeq|bitmExpsOrdg|smexGrpNo/.test(k)) values[k] = Object.fromEntries([...m].slice(0, 6).map(([v, r]) => [v, { 개수: r.n, 칸첫째: r.first, 예: r.ex }]));
  return { slots: slots.length, multiItemSlots: multi.length, uniqueMarks: cand, uniqueArray: struct, values };
}

const SRC = [
  ['NS TV', 'json', `https://mapi.nsmall.com/md/api/v1/display/media/schedule/tv/${Y}?formDate=${Y}&cnnlCd=TV`, nsSlots],
  ['NS Shop+', 'json', `https://mapi.nsmall.com/md/api/v1/display/media/schedule/shopplus/${Y}?formDate=${Y}&cnnlCd=CTCOM`, nsSlots],
  ['CJ TV', 'json', `https://display.cjonstyle.com/c/rest/tv/tvSchedule?bdDt=${Y}&isMobile=false&broadType=live&isEmployee=false`, cjSlots],
  ['CJ+', 'json', `https://display.cjonstyle.com/c/rest/tv/tvSchedule?bdDt=${Y}&isMobile=false&broadType=plus&isEmployee=false`, cjSlots],
  ['롯데 TV', 'json', `https://www.lotteimall.com/main/scheduleLive.lotte?bdDate=${Y}&date=${D}`, lotteSlots],
  ['롯데 OneTV', 'json', `https://www.lotteimall.com/main/scheduleOne.lotte?bdDate=${Y}&date=${D}`, lotteSlots],
  ['현대 TV/+Shop', 'hyundai', `https://www.hmall.com/api/hf/dp/v1/main-tv-new/tv-list?brodDt=${Y}&deviceInfo=pc&brodPrrgPage=`, hyundaiSlots],
  ['KT알파', 'json', `https://www.kshop.co.kr/display/web/emc/display/broadcast?broadcastType=tv&dateValue=${Y}`, ktSlots],
  ['공영', 'gong', 'https://www.gongyoungshop.kr/tvshopping/selectScheduleSub.do', gongSlots],
  ['GS SHOP', 'html', `https://www.gsshop.com/main/broadSchedule/${Y}?broadType=LIVE`, HTML.gs],
  ['GS MY SHOP', 'html', `https://www.gsshop.com/main/broadSchedule/${Y}?broadType=DATA`, HTML.gs],
  ['신세계', 'html', `https://www.shinsegaetvshopping.com/broadcast/tvschedule-ajax?fromDate=${S}`, HTML.ssg],
  ['홈앤', 'html', `https://www.hnsmall.com/display/tvschedule-list?categoryCode=60000059&areaCode=8005369&broadDay=${Y}`, HTML.hns],
  ['SK스토아', 'html', `https://www.skstoa.com/broadcast/scdGoodsList?date=${Y}`, HTML.sk],
  ['W쇼핑', 'html', `https://www.w-shopping.co.kr/broadcast/main/?fromDate=${S}`, HTML.w],
];
const only = process.env.ONLY ? new RegExp(process.env.ONLY) : null;
const result = { date: D, at: new Date().toISOString(), note: '상품명·문구는 판단에 쓰지 않음. uniqueMarks = 여러 상품이 걸린 방송 칸 중 몇 %에서 "딱 한 상품에만" 붙은 표시인지(slotsPct), 그 상품이 목록 첫째였던 비율(firstPct).', sources: [] };
for (const [name, type, url, fn] of SRC) {
  if (only && !only.test(name)) continue;
  const row = { name, url };
  try {
    let slots;
    if (type === 'hyundai') {
      let all = []; for (let p = 1; p <= 20; p++) { const r = await get(url + p); row.http = r.http; if (!r.ok) { row.err = r.err; break; } const l = JSON.parse(r.t)?.respData?.broadItemList || []; if (!l.length) break; all = all.concat(l); await sleep(300); }
      slots = hyundaiSlots(all);
    } else {
      const r = type === 'gong' ? await get(url, { method: 'POST', body: new URLSearchParams({ brcStdDate: Y }) }) : await get(url);
      row.http = r.http; if (!r.ok) { row.err = r.err || 'http ' + r.http; result.sources.push(row); console.log(name, row.http, row.err); continue; }
      slots = type === 'json' ? fn(JSON.parse(r.t)) : type === 'gong' ? fn(r.t) : await htmlSlots(r.t, fn);
    }
    row.summary = analyze(slots);
    row.sample = slots.filter(s => s.items.length >= 2).slice(0, 3).map(s => ({ time: s.time, items: s.items.slice(0, 5).map(it => ({ code: it.code, name: it.name, src: it.src, marks: it.tokens || Object.entries(it.f).map(([k, v]) => k + '=' + v).slice(0, 40) })) }));
    console.log(name, row.http, JSON.stringify(row.summary));
  } catch (e) { row.err = String(e).slice(0, 200); console.log(name, 'ERR', row.err); }
  result.sources.push(row); await sleep(700);
}
if (browser) await browser.close();
fs.writeFileSync('broadcast-main-probe.json', JSON.stringify(result, null, 1));
console.log('저장: broadcast-main-probe.json');
