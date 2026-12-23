// 수집 코드가 읽는 외부 응답 칸이 실제로 있는지 검증 (읽기 전용, 데이터 저장 안 함)
// 출력: probe/audit/report.json, probe/audit/report.md
import fs from 'node:fs';
import { chromium } from 'playwright';

const kstYmd = k => new Date(Date.now() + 9 * 3600e3 + k * 864e5).toISOString().slice(0, 10);
const DAYS = [kstYmd(0), kstYmd(1)];
const ymd = d => d.replace(/-/g, '');
const UA = { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131 Safari/537.36', Accept: 'application/json, text/plain, */*' };

// ---- 코드가 읽는 칸 (collect.mjs / ns-goods.mjs 기준) ----
const READS = {
  'hsmoa 방송': {
    where: 'collect.mjs HSMOA_EXTRACT (메인 s)',
    fields: ['pdid', 'start_datetime', 'end_datetime', 'tv_channel', 'name', 'brand', 'price', 'sale_price', 'url',
      'site_pid', 'goods_no', 'goodsNo', 'item_cd', 'prd_id',
      'review_count', 'review_cnt', 'eval_count', 'review_info.review_count', 'review_info.count',
      'price_info.max_discount_price', 'price_info.total_discount_rate', 'price_info.card_discount_infos[].card_name', 'price_info.card_discount_infos[].discount_rate',
      'interest_free_info.card_infos[].period', 'promotion_info.promotion_price', 'promotion_info.promotion_price_word',
      'launching_price', 'category1', 'category2', 'category3', 'show_program_info.display_name',
      'live_order', 'live_only', 'is_live_only', 'buy_only_live', 'live_buy_only', 'on_air_only',
      'same_time_products', 'same_time_products_count'],
  },
  'hsmoa 같은시간 상품': {
    where: 'collect.mjs HSMOA_EXTRACT (same_time_products[] → op)',
    fields: ['name', 'brand', 'price', 'sale_price', 'url', 'site_pid', 'goods_no', 'goodsNo', 'item_cd', 'prd_id',
      'review_count', 'review_cnt', 'eval_count', 'review_info.review_count', 'review_info.count',
      'promotion_info.promotion_price', 'promotion_info.promotion_price_word', 'price_info.max_discount_price',
      'recent_broadcast_start_datetime', 'live_order', 'live_only', 'is_live_only', 'buy_only_live', 'live_buy_only', 'on_air_only'],
  },
  'NS 편성 칸': {
    where: 'collect.mjs parseNsOfficial (totalOrgan[])',
    fields: ['startDtm', 'endDtm', 'pgmNm', 'goods', 'goodsCd', 'brdctLimitYn', 'relTotalOrgan', 'liveCd', 'brdctOrd'],
  },
  'NS 편성 메인 goods': {
    where: 'collect.mjs parseNsOfficial pushGoods(o.goods)',
    fields: ['productNm', 'itncatentrynm', 'goodsNm', 'partNumber', 'goodsCd', 'catentryId', 'brandNm', 'mmftNm', 'reviewCnt', 'goodsEvalCnt',
      'brdctLimitYn', 'liveLimitYn', 'liveBuyYn', 'onAirOnlyYn', 'brcOnlyYn', 'liveOnlyYn', 'ordYn', 'headCopy', 'promNm',
      'salePrice', 'price', 'dcPrice', 'promPrice', 'brdctLimitGoodsYn'],
  },
  'NS 편성 서브 (relTotalOrgan[])': {
    where: 'collect.mjs parseNsOfficial (서브 바깥 칸)',
    fields: ['goods', 'goodsCd', 'relGbn', 'broadProdYn', 'brdctPrgrsYn', 'orderYn'],
  },
  'NS 편성 서브 goods': {
    where: 'collect.mjs parseNsOfficial pushGoods(sub.goods)',
    fields: ['productNm', 'goodsCd', 'brandNm', 'reviewCnt', 'brdctLimitYn', 'liveLimitYn', 'liveBuyYn', 'onAirOnlyYn', 'brcOnlyYn', 'liveOnlyYn', 'ordYn',
      'headCopy', 'promNm', 'salePrice', 'price', 'dcPrice', 'promPrice', 'brdctLimitGoodsYn'],
  },
  'NS 상품정보 /product/info': {
    where: 'ns-goods.mjs (+ 시트 Rows.gs 비교용)',
    fields: ['giftInfo.giftBnftList[].giftTitle', 'giftInfo.giftBnftList[].giftNm', 'detailInfo.brandNm', 'detailInfo.salePrice', 'detailInfo.dcPrice',
      'brdctInfo.brdctLimitYn', 'promotionInfo.iefrInstmMnmnt', 'promotionInfo.cpBnftList[].bnftVal', 'promotionInfo.cardBnftList[].cardBnftVal', 'promotionInfo.lspAmt'],
  },
  'NS 상품설명 /description': {
    where: 'ns-goods.mjs',
    fields: ['brdctGoodsCmpstItemList[].goodsSpecsItemNm', 'brdctGoodsCmpstItemList[].specsInputVal'],
  },
  'CJ 편성 방송': {
    where: 'collect.mjs OFFICIAL.cjmall (programList[])',
    fields: ['bdStrDtm', 'bdEndDtm', 'pgmNm', 'itemList'],
  },
  'CJ 편성 상품': {
    where: 'collect.mjs OFFICIAL.cjmall (itemList[])',
    fields: ['itemNm', 'itemCd', 'salePrice', 'hpSalePrice', 'broadOnlyYn', 'liveOnlyYn', 'onAirOnlyYn', 'mainYn'],
  },
  '공영 편성 상품': {
    where: 'collect.mjs OFFICIAL.immall (<prdList>)',
    fields: ['brcBgnDtm', 'brcEndDtm', 'prdNm', 'prdPrc', 'salePrc', 'brcPgmNm', 'prdId', 'prdCd', 'brcOnlyYn', 'onAirSlYn', 'mainPrdYn', 'prdBrcSeq'],
  },
  '롯데 편성 상품': {
    where: 'collect.mjs OFFICIAL.lotteimall (body.prod[])',
    fields: ['name', 'stime', 'etime', 'price_orig', 'price_disc', 'goods_no', 'goodsNo', 'main_yn', 'live_only_yn', 'onair_only_yn', 'broad_only_yn', 'badge'],
  },
  'KT 편성 방송': {
    where: 'collect.mjs OFFICIAL.kshop (tvScheduleList[])',
    fields: ['brdBgnDtm', 'brdClDtm', 'schdNm', 'productList'],
  },
  'KT 편성 상품': {
    where: 'collect.mjs OFFICIAL.kshop (productList[])',
    fields: ['prdNm', 'prdId', 'priceSummary.ecMktSlPc', 'priceSummary.ecSlPc', 'onAirSlYn', 'brdOnlyYn', 'dlgPrdYn'],
  },
};

// ---- 도우미 ----
const vals = (o, path) => {
  let cur = [o];
  for (const part of path.split('.')) {
    const arr = part.endsWith('[]'), k = arr ? part.slice(0, -2) : part;
    const next = [];
    for (const c of cur) {
      if (!c || typeof c !== 'object' || !(k in c)) continue;
      const v = c[k];
      if (arr) { if (Array.isArray(v)) next.push(...v); } else next.push(v);
    }
    cur = next;
  }
  return cur;
};
const SECRET = /md|emp|tel|phone|mail|chrg|charge|mngr|manager|staff|person|addr|bizr|ceo|rprs/i; // 공개 저장소: 담당자·연락처 값은 남기지 않음
const show = v => v === null ? 'null' : Array.isArray(v) ? `[배열 ${v.length}]` : typeof v === 'object' ? '{객체}' : String(v).slice(0, 40);
function audit(objs, fields) {
  const out = {};
  for (const f of fields) {
    let present = 0, filled = 0; const dist = new Map();
    for (const o of objs) {
      const vs = vals(o, f);
      if (!vs.length) continue;
      present++;
      for (const v of vs) {
        const empty = v === '' || v === null || v === undefined || (Array.isArray(v) && !v.length);
        if (!empty) filled++;
        const k = SECRET.test(f) ? '(가림)' : show(v); dist.set(k, (dist.get(k) || 0) + 1);
      }
    }
    const top = [...dist.entries()].sort((a, b) => b[1] - a[1]);
    out[f] = { n: objs.length, present, filled, distinct: top.length, top: top.slice(0, 6) };
  }
  return out;
}
function inventory(objs) { // 실제로 들어 있는 칸 전부 (코드가 안 읽는 것 포함)
  const m = new Map();
  for (const o of objs) for (const [k, v] of Object.entries(o || {})) {
    const e = m.get(k) || { n: 0, d: new Map() }; e.n++;
    const s = SECRET.test(k) ? '(가림)' : show(v); e.d.set(s, (e.d.get(s) || 0) + 1); m.set(k, e);
  }
  return Object.fromEntries([...m.entries()].map(([k, e]) => [k, { n: e.n, distinct: e.d.size, top: [...e.d.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4) }]));
}
const xmlObjs = (x, tag) => [...x.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))].map(m => {
  const o = {}; for (const t of m[1].matchAll(/<([A-Za-z0-9_]+)>([\s\S]*?)<\/\1>/g)) o[t[1]] = t[2].replace(/<!\[CDATA\[|\]\]>/g, '').trim(); return o;
});
async function get(url, opt = {}) {
  const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(25000), ...opt });
  const t = await r.text();
  return { status: r.status, text: t };
}

const OBJS = Object.fromEntries(Object.keys(READS).map(k => [k, []]));
const LOG = [];

// ---- NS (TV + Shop+) ----
const nsCodes = new Set();
for (const D of DAYS) for (const [kind, cnnl] of [['tv', 'TV'], ['shopplus', 'CTCOM']]) {
  try {
    const r = await get(`https://mapi.nsmall.com/md/api/v1/display/media/schedule/${kind}/${ymd(D)}?formDate=${ymd(D)}&cnnlCd=${cnnl}`);
    const rd = JSON.parse(r.text)?.data?.resultData || {};
    LOG.push(`NS ${kind} ${D} ${r.status} resultData keys: ${Object.keys(rd).join(',')}`);
    for (const o of rd.totalOrgan || []) {
      OBJS['NS 편성 칸'].push(o);
      if (o.goods) { OBJS['NS 편성 메인 goods'].push(o.goods); nsCodes.add(String(o.goods.goodsCd || o.goodsCd)); }
      for (const s of o.relTotalOrgan || []) {
        OBJS['NS 편성 서브 (relTotalOrgan[])'].push(s);
        if (s.goods) { OBJS['NS 편성 서브 goods'].push(s.goods); if (nsCodes.size < 400) nsCodes.add(String(s.goods.goodsCd || s.goodsCd)); }
      }
      for (const [k, v] of Object.entries(o)) if (Array.isArray(v) && k !== 'relTotalOrgan' && v.length) LOG.push(`NS 칸 안 다른 배열: ${k} (${v.length})`);
    }
  } catch (e) { LOG.push(`NS ${kind} ${D} 실패 ${e.message}`); }
}
// 상품정보: 오늘 칸 코드 중 최대 60개
for (const c of [...nsCodes].filter(c => /^\d+$/.test(c)).slice(0, 60)) {
  try {
    const a = JSON.parse((await get(`https://mapi.nsmall.com/md/api/v1/product/info/${c}?deviceChnId=MOBIL`)).text)?.data?.resultData;
    if (a) OBJS['NS 상품정보 /product/info'].push(a);
    const b = JSON.parse((await get(`https://mapi.nsmall.com/md/api/v1/product/info/description/${c}?deviceChnId=MOBIL`)).text)?.data?.resultData;
    if (b) OBJS['NS 상품설명 /description'].push(b);
  } catch (e) { LOG.push(`NS 상품 ${c} 실패 ${e.message}`); }
  await new Promise(r => setTimeout(r, 150));
}

// ---- CJ ----
for (const D of DAYS) {
  try {
    const r = await get(`https://display.cjonstyle.com/c/rest/tv/tvSchedule?bdDt=${ymd(D)}&isMobile=false&broadType=live&isEmployee=false`);
    const j = JSON.parse(r.text);
    LOG.push(`CJ ${D} ${r.status} top keys: ${Object.keys(j).join(',')} result keys: ${Object.keys(j.result || {}).join(',')}`);
    for (const p of j.result?.programList || []) { OBJS['CJ 편성 방송'].push(p); OBJS['CJ 편성 상품'].push(...(p.itemList || [])); }
  } catch (e) { LOG.push(`CJ ${D} 실패 ${e.message}`); }
}

// ---- 공영 ----
for (const D of DAYS) {
  try {
    const r = await get('https://www.gongyoungshop.kr/tvshopping/selectScheduleSub.do', { method: 'POST', headers: { ...UA, 'Content-Type': 'application/x-www-form-urlencoded' }, body: `brcStdDate=${ymd(D)}` });
    const list = xmlObjs(r.text, 'prdList');
    LOG.push(`공영 ${D} ${r.status} prdList ${list.length}`);
    OBJS['공영 편성 상품'].push(...list);
  } catch (e) { LOG.push(`공영 ${D} 실패 ${e.message}`); }
}

// ---- 롯데 / KT (해외 서버에서 막힐 수 있음) ----
for (const D of DAYS) {
  try {
    const r = await get(`https://www.lotteimall.com/main/scheduleLive.lotte?bdDate=${ymd(D)}&date=${D}`);
    let j = null; try { j = JSON.parse(r.text); } catch {}
    LOG.push(`롯데 ${D} ${r.status} ${j ? 'JSON' : 'JSON 아님: ' + r.text.slice(0, 80).replace(/\s+/g, ' ')}`);
    if (j) OBJS['롯데 편성 상품'].push(...(j.body?.prod || []));
  } catch (e) { LOG.push(`롯데 ${D} 실패 ${e.message}`); }
  try {
    const r = await get(`https://www.kshop.co.kr/display/web/emc/display/broadcast?broadcastType=tv&dateValue=${ymd(D)}`);
    let j = null; try { j = JSON.parse(r.text); } catch {}
    LOG.push(`KT ${D} ${r.status} ${j ? 'JSON' : 'JSON 아님: ' + r.text.slice(0, 80).replace(/\s+/g, ' ')}`);
    if (j) for (const x of j.data?.tvScheduleList || []) { OBJS['KT 편성 방송'].push(x); OBJS['KT 편성 상품'].push(...(x.productList || [])); }
  } catch (e) { LOG.push(`KT ${D} 실패 ${e.message}`); }
}

// ---- 홈쇼핑모아 (수집 코드와 같은 방식으로 화면 안 데이터 읽기) ----
{
  const browser = await chromium.launch();
  const page = await browser.newPage({ locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  for (const D of DAYS) {
    const prev = new Date(Date.parse(D + 'T00:00:00Z') - 864e5).toISOString().slice(0, 10);
    const url = `https://hsmoa.com/?date=${+D.slice(8, 10)}&time=${D}T03%3A00%3A00.000Z&time_size=24&direction=down&base_hour_datetime=${prev}T23%3A59%3A00%2B09%3A00`;
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
      let got = [], last = -1;
      for (let k = 0; k < 15; k++) {
        await page.waitForTimeout(2000);
        got = await page.evaluate((D) => {
          const rootEl = document.getElementById('__next');
          const key = Object.keys(rootEl).find(k => k.startsWith('__reactContainer') || k.startsWith('__reactFiber'));
          let root = rootEl[key]; while (root.return) root = root.return;
          const map = new Map(); const seen = new WeakSet();
          const visit = (v, d) => {
            if (!v || typeof v !== 'object' || d > 6 || seen.has(v)) return; seen.add(v);
            if (Array.isArray(v)) { v.forEach(x => visit(x, d + 1)); return; }
            if (v.pdid && v.start_datetime) { map.set(v.pdid + '|' + v.start_datetime, v); return; }
            for (const k of ['schedules', 'before_live', 'live', 'after_live', 'payload', 'response', 'data', 'beforeLive']) if (v[k]) visit(v[k], d + 1);
          };
          const stack = [root];
          while (stack.length) { const f = stack.pop(); const p = f.memoizedProps; if (p && typeof p === 'object') for (const k in p) { if (k !== 'children') visit(p[k], 0); } if (f.child) stack.push(f.child); if (f.sibling) stack.push(f.sibling); }
          return JSON.parse(JSON.stringify([...map.values()].filter(s => String(s.start_datetime).startsWith(D))));
        }, D).catch(() => []);
        if (got.length && got.length === last) break; last = got.length;
      }
      LOG.push(`hsmoa ${D} 방송 ${got.length}`);
      for (const s of got) { OBJS['hsmoa 방송'].push(s); OBJS['hsmoa 같은시간 상품'].push(...(s.same_time_products || [])); }
    } catch (e) { LOG.push(`hsmoa ${D} 실패 ${e.message}`); }
  }
  await browser.close();
}

// hsmoa live_order 실제 분포 (방송 칸 안 값 조합)
const loCombos = new Map();
for (const s of OBJS['hsmoa 방송']) {
  const all = [s, ...(s.same_time_products || [])].map(z => z.live_order);
  const k = `메인=${show(s.live_order)} / 칸 안 값: ${[...new Set(all.map(show))].sort().join(',')}`;
  loCombos.set(k, (loCombos.get(k) || 0) + 1);
}

// ---- 결과 ----
const report = { at: new Date().toISOString(), days: DAYS, log: LOG, liveOrderCombos: [...loCombos.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20), sources: {} };
for (const [name, def] of Object.entries(READS)) {
  const objs = OBJS[name];
  report.sources[name] = { where: def.where, objects: objs.length, reads: audit(objs, def.fields), actualKeys: inventory(objs) };
  if (name.startsWith('NS 상품정보')) for (const sub of ['brdctInfo', 'detailInfo', 'promotionInfo', 'giftInfo']) report.sources[name]['actualKeys.' + sub] = inventory(objs.map(o => o[sub]).filter(Boolean));
}
fs.mkdirSync('probe/audit', { recursive: true });
fs.writeFileSync('probe/audit/report.json', JSON.stringify(report, null, 1));
let md = `# 칸 검증 ${report.at}\n\n## 로그\n${LOG.map(l => '- ' + l).join('\n')}\n\n## hsmoa live_order 조합\n${report.liveOrderCombos.map(([k, n]) => `- ${n} · ${k}`).join('\n')}\n`;
for (const [name, s] of Object.entries(report.sources)) {
  md += `\n## ${name} (${s.objects}개) — ${s.where}\n| 칸 | 있음 | 값 있음 | 값 예 |\n|---|---|---|---|\n`;
  for (const [f, a] of Object.entries(s.reads)) md += `| ${a.present ? '' : '❌ '}${f} | ${a.present}/${a.n} | ${a.filled} | ${a.top.map(([v, n]) => `${v}×${n}`).join(', ').replace(/\|/g, '/')} |\n`;
  for (const [kk, inv] of Object.entries(s).filter(([kk]) => kk.startsWith('actualKeys.'))) md += `\n실제 칸 ${kk.slice(11)}: ${Object.entries(inv).map(([k, e]) => `${k}(${e.distinct === 1 ? e.top[0][0] : e.distinct + '종'})`).join(', ').replace(/\|/g, '/')}\n`;
  md += `\n실제 칸: ${Object.entries(s.actualKeys).map(([k, e]) => `${k}(${e.distinct === 1 ? e.top[0][0] : e.distinct + '종'})`).join(', ').replace(/\|/g, '/')}\n`;
}
fs.writeFileSync('probe/audit/report.md', md);
console.log(md.slice(0, 3000));
