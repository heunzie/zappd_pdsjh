// NS 상품 구성 — NS 상품 페이지 '상품정보' 탭의 '방송 상품 구성항목'(본상품구성·특별구성)과 사은품을
// NS 데이터 주소(mapi.nsmall.com)에서 받아 NS홈쇼핑·NS Shop+ 방송에 **새 칸 nc로 덧붙인다.** (기존 칸은 하나도 안 바꿈)
//
//   nc = { b: 본상품구성 원문, s: 특별구성 원문(없으면 없음), g: [사은품], q: 정규화, br: NS에 등록된 브랜드명 }
//   q  = { n: 총 수량, u: 단위, nb: 본 수량, ns: 특별(추가) 수량, e: 한 개 규격('1kg', '30ml×10포'),
//          w: 총 무게(g)·v: 총 용량(ml) — 계산될 때만, m: 총 개월분 — 있을 때만, k: 'ok' | 'guess' }
//   (화면에서 판매가 ÷ n = 단위당 가격)
//
// 받은 원문은 data/ns-goods.json에 상품 번호별로 저장해 새 상품만 받는다. 정규화 규칙(NORM_VERSION)을 고치면
// 저장된 원문으로 다시 계산되므로 다시 받을 필요 없다.
//
//   node scripts/ns-goods.mjs attach  [data]                 수집 직후: data/의 NS 방송에 nc 붙이기 (새 상품만 받음)
//   node scripts/ns-goods.mjs backfill <from> <to> [archive]  지난 날짜: NS 공식 편성으로 archive에 NS 방송 채우기 + nc
//   node scripts/ns-goods.mjs check [data]                   받지 않고 정규화 결과만 출력
import fs from 'node:fs';
import path from 'node:path';

export const NORM_VERSION = 1;
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const HDR = { 'user-agent': UA, accept: 'application/json', referer: 'https://m.nsmall.com/', origin: 'https://m.nsmall.com', 'accept-language': 'ko-KR,ko;q=0.9' };
const NS_CH = new Set(['nsmall', 'nsmallplus']);
const API = 'https://mapi.nsmall.com/md/api/v1';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

// ---------------------------------------------------------------- 정규화
// 셀 때 쓰는 단위(포장) — 앞쪽일수록 '바깥 포장'
const PACK = ['박스', '세트', '상자', '통', '팩', '병', '봉', '망', '캔', '롤', '켤레', '족', '벌', '장', '매', '미', '마리', '개', '포', '환', '정', '캡슐', '종', 'p', '구', '판', '단', '줄', '입'];
const UNIT_RX = '(?:개월분|개월|주분|' + PACK.join('|') + '|P|set|SET|Set|ea|EA|kg|KG|Kg|g|G|ml|mL|ML|L|l)';
const ALIAS = { P: 'p', set: '세트', SET: '세트', Set: '세트', ea: '개', EA: '개', 상자: '박스', KG: 'kg', Kg: 'kg', G: 'g', mL: 'ml', ML: 'ml', l: 'L', 개월: '개월분' };
const unitOf = u => ALIAS[u] || u;
const isMeasure = u => /^(kg|g|ml|L)$/.test(u);
const isPeriod = u => /^(개월분|주분)$/.test(u);
const rank = u => { const i = PACK.indexOf(u); return i < 0 ? 99 : i; };
const num = s => parseFloat(String(s).replace(/,/g, ''));
const EMPTY = /^(?:-|–|없음|해당\s*없음|해당사항\s*없음|null|undefined|\.|0)?$/i;

export function clean(t) {
  return String(t || '')
    .replace(/\r?\n/g, ' / ').replace(/[■●◆◇★☆※▶·]/g, ' ').replace(/[{［]/g, '(').replace(/[}］]/g, ')')
    .replace(/[＊*✕✖×]/g, '×').replace(/(\d|\)|[가-힣a-zA-Z])\s*[xX]\s*(?=\(|\d)/g, '$1×')
    .replace(/＋/g, '+').replace(/\s+/g, ' ').trim();
}
const isEmpty = t => EMPTY.test(clean(t));

// 글 하나에서 '몇 개(단위)'를 찾는다: {n, u, e, how}
// 여러 상품을 + 나 / 로 이어 쓴 경우 첫 상품 부분 ('동태&알 400g×8팩 + 육수 250g×8팩' → 앞부분)
function firstSeg(t) {
  let depth = 0;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (c === '(') depth++; else if (c === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0 && (c === '+' || (c === '/' && t[i - 1] === ' ' && t[i + 1] === ' '))) {
      const prev = t.slice(0, i).trimEnd(), next = t.slice(i + 1).trimStart();
      if (/\d$/.test(prev) && /^\d/.test(next)) continue;          // 9+6박스 는 그대로
      const head = prev.trim();
      if (head && new RegExp('\\d\\s*' + UNIT_RX).test(head)) return head;
      return t;
    }
  }
  return t;
}
export function countIn(text, main = true) {
  const full = clean(text);
  if (!full) return null;
  const t = firstSeg(full);
  let m;
  // 1) 총 N단위 (여러 개면 바깥 포장 단위 우선)
  const tot = [...full.matchAll(new RegExp('총\\s*([\\d,.]+)\\s*' + UNIT_RX, 'g'))].map(x => ({ n: num(x[1]), u: unitOf(x[0].replace(/^총\s*[\d,.]+\s*/, '')) }));
  // 2) a+b(+c)단위
  const plus = (m = t.match(new RegExp('(\\d+)\\s*\\+\\s*(\\d+)(?:\\s*\\+\\s*(\\d+))?\\s*' + UNIT_RX + '(?![가-힣])')));
  // 3) (규격) × N단위  /  규격 × N단위  — 맨 뒤의 곱하기
  const muls = [...t.matchAll(new RegExp('×\\s*([\\d,.]+)\\s*(' + UNIT_RX.slice(3, -1) + ')?', 'g'))];
  // 4) 그냥 N단위 (마지막 포장 단위)
  const plain = [...t.matchAll(new RegExp('([\\d,.]+)\\s*(' + UNIT_RX.slice(3, -1) + ')(?![가-힣a-zA-Z])', 'g'))].map(x => ({ n: num(x[1]), u: unitOf(x[2]), i: x.index }));

  const packTot = tot.filter(x => !isMeasure(x.u)).sort((a, b) => rank(a.u) - rank(b.u))[0];
  if (packTot && !isPeriod(packTot.u)) return { n: packTot.n, u: packTot.u, e: specOf(t, true), how: 'total' };
  if (plus) {
    const parts = [plus[1], plus[2], plus[3]].filter(Boolean).map(Number);
    const u = unitOf(plus[0].replace(/^[\d+\s]+/, ''));
    if (!isMeasure(u)) return { n: parts.reduce((a, b) => a + b, 0), u, parts, e: specOf(t, true), how: 'plus' };
  }
  if (muls.length) {
    const last = muls[muls.length - 1];
    const u = last[2] ? unitOf(last[2]) : '';
    if (!isMeasure(u) && !isPeriod(u)) {
      const n1 = num(last[1]);
      if (n1 === 1 && main && /^(팩|세트|개)$/.test(u)) {   // '30롤×1팩' → 30롤
        const inner = plain.filter(x => x.i < last.index && !isMeasure(x.u) && !isPeriod(x.u) && x.n > 1).pop();
        if (inner) return { n: inner.n, u: inner.u, e: specOf(t.slice(0, inner.i)), how: 'mul' };
      }
      const gu = u || guessUnit(t, last.index);
      return { n: n1, u: gu || '개', e: specOf(t.slice(0, last.index)), how: 'mul', ...(gu ? {} : { dflt: 1 }) };
    }
  }
  const packs = plain.filter(x => !isMeasure(x.u) && !isPeriod(x.u) && x.n > 0 && x.n < 1000);
  if (packs.length && !(packs.every(x => x.n === 1) && (t.match(/,/g) || []).length >= 2)) {   // '본체, 뚜껑, 필터(1매)…' 같은 부품 목록은 세지 않음
    // 바깥 포장 단위 중 먼저 나온 것 ('12종(9종+3종)' → 12종)
    const best = packs.slice().sort((a, b) => rank(a.u) - rank(b.u) || a.i - b.i)[0];
    return { n: best.n, u: best.u, e: specOf(t.slice(0, best.i)), how: 'plain' };
  }
  if (packTot && isPeriod(packTot.u)) return { n: packTot.n, u: packTot.u, how: 'total' };
  return null;
}
// 곱하기 앞 괄호 안쪽 단위로 단위를 추정 ('(…1박스) × 9' → 박스)
function guessUnit(t, i) {
  const before = t.slice(0, i);
  const m = [...before.matchAll(new RegExp('1\\s*(' + UNIT_RX.slice(3, -1) + ')', 'g'))].pop();
  return m ? unitOf(m[1]) : '';
}
// 한 개 규격: '1kg', '150g', '32.86ml×10포'
function specOf(t, first = false) {
  const all = [...t.matchAll(/(\d[\d,.]*\s*(?:kg|g|ml|L)(?![a-zA-Z])(?:\s*×\s*\d+\s*(?:포|정|캡슐|병|봉|개|매|입|환))?)/gi)];
  const m = first ? all[0] : all.pop();
  return m ? m[1].replace(/\s+/g, '').replace(/ML|mL/g, 'ml').replace(/KG|Kg/g, 'kg') : '';
}
// '총 1.3kg' 같은 총 무게·용량 (g / ml)
function measureTotal(t) {
  const m = clean(t).match(/총\s*([\d,.]+)\s*(kg|g|ml|L)(?![a-zA-Z])/i); if (!m) return null;
  const v = num(m[1]), u = m[2].toLowerCase();
  return u === 'kg' ? { w: v * 1000 } : u === 'g' ? { w: v } : u === 'ml' ? { v } : { v: v * 1000 };
}
// '방송중 2팩 더', '3팩 더!' → 2 (단위 u일 때)
function moreOf(t, u) {
  const m = clean(t).match(new RegExp('(\\d+)\\s*' + u + '\\s*(?:더|추가|무료)')); return m ? +m[1] : 0;
}
const months = t => { const m = clean(t).match(/(?:총\s*)?(\d+)\s*개월\s*분?/); return m ? +m[1] : 0; };

// 본상품구성·특별구성·상품명 → q
export function normalize(b, s, name) {
  if (/상조|보험|렌탈|상담\s*(?:후|상품|신청)|가입|여행|크루즈|승선권|항공|호텔|숙박/.test(String(name || '')) || /상조|보험|렌탈/.test(String(b || ''))) return null;   // 서비스 상품은 세지 않음
  const B = countIn(b), hasS = s && !isEmpty(s), other = hasS && /\[\s*상품\s*\d|별도\s*상품/.test(s);
  const S = hasS && !other ? countIn(s, false) : null, N = countIn(name);
  let q = null, src = null;
  if (B) {
    src = B; q = { n: B.n, u: B.u, nb: B.n, e: B.e || '', k: 'ok' };
    if (S && S.u && (S.u === B.u || !B.u)) {
      if (S.how === 'total' && S.n > B.n) { q.n = S.n; q.ns = S.n - B.n; }   // 특별구성이 '총 N'을 다시 적은 경우
      else { q.ns = S.n; q.n = B.n + S.n; }
      if (!q.u) q.u = S.u;
    } else if (S && S.u && S.u !== B.u) q.k = 'guess';                          // 특별구성 단위가 다름
    if (other) q.k = 'guess';                                                    // 특별구성이 다른 상품
    if (B.how === 'plus' && B.parts && !hasS) { q.nb = B.parts[0]; q.ns = B.n - B.parts[0]; }
    if (!q.u && N && N.u) q.u = N.u;
    if (B.dflt && N && N.n === B.n && N.u) q.u = N.u;   // '(…) × 12' 단위 없음 → 상품명 '12박스'
    if (N && N.u === q.u && N.n !== q.n) {   // 상품명의 '총 N'·'a+b'와 맞춰 보기
      if (N.how === 'total' || N.how === 'plus') {
        if (!q.ns && N.n > q.n) q.ns = N.n - q.n;
        q.n = N.n; if (N.how === 'plus' && N.parts && !q.ns) { q.nb = N.parts[0]; q.ns = N.n - N.parts[0]; }
      } else q.k = 'guess';
    }
    if (!q.e && N && N.u === q.u && N.e) { q.e = N.e; src = N; }
    // 상품명이 더 바깥 포장으로 셌으면 그쪽 ('6박스(84병)' vs 구성 '32g×14병 / 6박스')
    if (N && N.u && !isMeasure(N.u) && !isPeriod(N.u) && rank(N.u) < rank(q.u) && N.n > 0) {
      q.n = N.n; q.u = N.u; delete q.ns; q.nb = N.n; if (N.how === 'plus' && N.parts) { q.nb = N.parts[0]; q.ns = N.n - N.parts[0]; }
      const ratio = B.n / N.n;
      if (Number.isInteger(ratio) && ratio > 1) { delete q.e; src = null; }          // 구성 쪽이 전체 개수 → 한 개 규격은 모름
      else { if (q.e && !q.e.includes('×') && B.n > 1) q.e = `${q.e}×${B.n}${B.u}`; src = { how: 'mul' }; }   // 구성 쪽이 한 포장 안 개수
      q.k = 'guess';
    }
    // 같은 단위인데 상품명 쪽이 더 많고 방송 추가가 안 잡혔으면 → 차이를 방송 추가로 (추정)
    if (N && N.u === q.u && N.n > q.n && !q.ns && (N.how === 'mul' || N.how === 'plain')) { q.ns = N.n - q.n; q.n = N.n; q.k = 'guess'; }
  } else if (N) { src = N; q = { n: N.n, u: N.u, nb: N.how === 'plus' && N.parts ? N.parts[0] : N.n, e: N.e || '', k: 'guess' }; if (N.how === 'plus' && N.parts) q.ns = N.n - N.parts[0]; }
  // 셀 단위가 없고 무게만 있는 상품 ('꿀고구마 4.5kg+4.5kg (총 9kg)') → kg 기준
  if (!q) {
    const mt = measureTotal(b) || measureTotal(name);
    if (mt && mt.w) return { n: mt.w / 1000, u: 'kg', w: mt.w, k: 'ok' };
    if (mt && mt.v) return { n: mt.v / 1000, u: 'L', v: mt.v, k: 'ok' };
    // 무게·용량 하나만 적힌 상품 ('포기김치 9kg', '골드바 35g')
    const one = [...clean(b || name).matchAll(/([\d,.]+)\s*(kg|g|ml|L)(?![a-zA-Z])/gi)];
    if (one.length === 1) { const v = num(one[0][1]), u = one[0][2].toLowerCase();
      if ((u === 'kg' && v > 60) || (u === 'l' && v > 30)) return null;   // 냉장고 905L 같은 크기 표시는 빼기
      const g = u === 'kg' ? v * 1000 : u === 'g' ? v : 0, ml = u === 'ml' ? v : u === 'l' ? v * 1000 : 0;
      if (g) return g >= 1000 ? { n: g / 1000, u: 'kg', w: g, k: 'ok' } : { n: g, u: 'g', w: g, k: 'ok' };
      if (ml) return ml >= 1000 ? { n: ml / 1000, u: 'L', v: ml, k: 'ok' } : { n: ml, u: 'ml', v: ml, k: 'ok' }; }
    return null;
  }
  if (!q.u || !(q.n > 0)) return null;
  if (firstSeg(clean(b)) !== clean(b) || (B && B.how === 'plain' && /\+|,/.test(clean(b)) && !N)) q.k = 'guess';   // 여러 상품·부품 목록 → 추정   // 여러 상품을 이어 쓴 구성 → 추정
  if (!q.ns) { const more = moreOf(b, q.u) || (!hasS ? moreOf(name, q.u) : 0); if (more && more < q.n) q.ns = more; }
  if (q.ns && q.nb + q.ns !== q.n) q.nb = q.n - q.ns;
  if (!q.ns) { delete q.ns; q.nb = q.n; }
  if (q.nb === q.n) delete q.nb;
  // 총 무게·용량: '규격 × N단위'처럼 바로 곱해진 경우만 (규격 안쪽 단위로 센 경우는 안쪽 한 개 기준)
  const mt = measureTotal(name) || measureTotal(b);
  if (mt) Object.assign(q, mt);
  else if (q.e && src && src.how === 'mul') {
    const em = q.e.match(/^([\d,.]+)(kg|g|ml|L)(?:×(\d+)(\S+))?/i);
    if (em) {
      const inner = em[3] && unitOf(em[4]) !== q.u ? +em[3] : 1;
      const v = num(em[1]) * inner * q.n, u = em[2].toLowerCase();
      if (u === 'kg') q.w = v * 1000; else if (u === 'g') q.w = v; else if (u === 'ml') q.v = v; else q.v = v * 1000;
    }
  }
  if (q.w) q.w = Math.round(q.w); if (q.v) q.v = Math.round(q.v);
  const mo = months(name) || months(b);
  if (mo) q.m = mo;
  if (!q.e) delete q.e;
  return q;
}

// ---------------------------------------------------------------- 받기
async function getJson(url, tries = 3) {
  for (let i = 0; i < tries; i++) {
    const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), 15000);
    try { const r = await fetch(url, { headers: HDR, signal: ac.signal }); if (r.ok) return await r.json(); if (r.status === 404) return null; }
    catch {} finally { clearTimeout(tm); }
    await sleep(800 * (i + 1));
  }
  throw new Error('fetch failed ' + url);
}
export async function fetchGoods(code) {
  const d = await getJson(`${API}/product/info/description/${code}?deviceChnId=MOBIL`);
  const rd = d?.data?.resultData || {};
  const items = rd.brdctGoodsCmpstItemList || [];
  const pick = re => { const x = items.find(i => re.test(i.goodsSpecsItemNm || '')); return x ? String(x.specsInputVal ?? '').trim() : ''; };
  let gifts = [], br = '';
  try {
    const f = await getJson(`${API}/product/info/${code}?deviceChnId=MOBIL`);
    gifts = (f?.data?.resultData?.giftInfo?.giftBnftList || []).map(g => String(g.giftTitle || g.giftNm || '').trim()).filter(Boolean);
    br = String(f?.data?.resultData?.detailInfo?.brandNm || '').trim();
  } catch {}
  return { b: pick(/본\s*상품\s*구성/), s: pick(/특별\s*구성|추가\s*구성/), g: [...new Set(gifts)], br, at: new Date().toISOString().slice(0, 10) };
}
// 여러 상품을 4개씩 나눠 받기 (새 상품만), limit개까지
export async function fillCache(cache, codes, limit = 600) {
  const todo = [...new Set(codes.map(String))].filter(c => /^\d{6,10}$/.test(c) && (!cache[c] || cache[c].br === undefined)).slice(0, limit);   // br(브랜드) 없이 저장된 옛 상품도 다시 받음
  let ok = 0, fail = 0;
  for (let i = 0; i < todo.length; i += 4) {
    await Promise.all(todo.slice(i, i + 4).map(async c => {
      try { const g = await fetchGoods(c); if (g.b || g.s || g.g.length) { cache[c] = g; ok++; } else { cache[c] = { ...g, none: 1 }; ok++; } } catch { fail++; }
    }));
    await sleep(250);
  }
  return { asked: todo.length, ok, fail };
}
const ncOf = (g, name) => {
  if (!g) return null;
  if (g.none) return g.br ? { br: g.br } : null;
  const nc = { b: g.b };
  if (g.s && !isEmpty(g.s)) nc.s = g.s;
  if (g.g && g.g.length) nc.g = g.g;
  const q = normalize(g.b, g.s, name); if (q) nc.q = q;
  if (g.br) nc.br = g.br;
  return nc;
};
const codeOf = it => String(it.c || ((() => { try { return decodeURIComponent(String(it.u || '')); } catch { return String(it.u || ''); } })().match(/goods\/(\d{6,10})|target=\/goods\/(\d{6,10})/) || []).slice(1).find(Boolean) || '');

// ---------------------------------------------------------------- NS 공식 편성 (지난 날짜 채우기용)
async function nsOfficialDay(ch, d) {
  const ymd = d.replace(/-/g, '');
  const urls = ch === 'nsmall' ? [`${API}/display/media/schedule/tv/${ymd}?formDate=${ymd}&cnnlCd=TV`]
    : ['shopplus', 'tv'].map(k => `${API}/display/media/schedule/${k}/${ymd}?formDate=${ymd}&cnnlCd=CTCOM`);
  for (const u of urls) {
    const j = await getJson(u).catch(() => null);
    const rd = j?.data?.resultData || {};
    const list = rd.totalOrgan || rd.ctcomOrgan || rd.shopPlusOrgan || rd.organList || [];
    const rows = [];
    for (const o of list) {
      const a = String(o.startDtm || ''), z = String(o.endDtm || '');
      if (a.length < 12 || z.length < 12) continue;
      const g = (o.goods && typeof o.goods === 'object') ? o.goods : o;
      const n = String(g.productNm || g.goodsNm || '').trim(); if (!n) continue;
      const c = String(g.goodsCd || g.partNumber || '').trim();
      const p = +g.salePrice || 0, dc = +g.dcPrice || 0;
      rows.push({ ch, d: `${a.slice(0, 4)}-${a.slice(4, 6)}-${a.slice(6, 8)}`, s: `${a.slice(8, 10)}:${a.slice(10, 12)}`, e: `${z.slice(8, 10)}:${z.slice(10, 12)}`,
        n, b: String(g.brandNm || '').trim(), c1: /보험|상조|렌탈|여행|상담/.test(n) ? '서비스/금융' : '', c2: /보험/.test(n) ? '보험' : '', c3: '', p, sp: dc && dc < p ? dc : p, u: c ? `https://m.nsmall.com/goods/${c}` : '', c });
    }
    if (rows.length) return rows.filter(r => r.d === d);
  }
  return [];
}

// ---------------------------------------------------------------- 실행
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  const [cmd = 'attach', ...args] = process.argv.slice(2);
  if (cmd === 'attach' || cmd === 'check') {
    const DATA = path.resolve(args[0] || 'data');
    const cacheFile = path.resolve(process.env.NS_GOODS_CACHE || path.join(DATA, 'ns-goods.json'));
    const cache = readJson(cacheFile) || {};
    const files = fs.readdirSync(DATA).filter(f => /^(t-)?\d{4}-\d\d(-\d\d)?\.json$/.test(f));
    const docs = files.map(f => [f, readJson(path.join(DATA, f))]).filter(([, d]) => d && Array.isArray(d.items));
    // NS 공식 편성(data/ns-main)의 메인 상품 — 화면에 보이는 메인 1개(편성표 순서로 m의 첫 상품)
    const nsDir = path.join(DATA, 'ns-main');
    const nsDocs = fs.existsSync(nsDir) ? fs.readdirSync(nsDir).filter(f => /^\d{4}-\d\d-\d\d\.json$/.test(f)).map(f => [f, readJson(path.join(nsDir, f))]).filter(([, d]) => d && Array.isArray(d.slots)) : [];
    const shownMain = sl => { const m = new Set((sl.m || []).map(String)); return (sl.g || []).find(x => m.has(String(x.c))) || (sl.g || [])[0]; };
    const nsCodes = nsDocs.flatMap(([, d]) => d.slots.map(shownMain)).filter(Boolean).map(x => String(x.c));
    const codes = [...nsCodes, ...docs.flatMap(([, d]) => d.items.filter(i => NS_CH.has(i.ch)).map(codeOf))].filter(Boolean);   // 공식 편성 메인을 먼저
    if (cmd === 'attach') console.log('NS 구성 받기', await fillCache(cache, codes, +(process.env.NS_GOODS_LIMIT || 600)));
    let changed = 0;
    for (const [f, doc] of docs) {
      let dirty = false;
      for (const it of doc.items) {
        if (!NS_CH.has(it.ch)) continue;
        const nc = ncOf(cache[codeOf(it)], it.n);
        if (cmd === 'check') { console.log(`${it.d} ${it.ch === 'nsmall' ? 'TV' : 'S+'} ${it.n.slice(0, 50)}\t${nc ? (nc.b || '').replace(/\s+/g, ' ').slice(0, 90) : '(구성 없음)'}\t${nc && nc.s ? nc.s.replace(/\s+/g, ' ').slice(0, 60) : ''}\t${nc && nc.q ? `${nc.q.n}${nc.q.u}${nc.q.ns ? ` (본${nc.q.nb}+특${nc.q.ns})` : ''}${nc.q.e ? ' ' + nc.q.e : ''}${nc.q.w ? ' ' + nc.q.w + 'g' : ''}${nc.q.v ? ' ' + nc.q.v + 'ml' : ''} ${nc.q.k}` : '-'}`); continue; }
        const before = JSON.stringify(it.nc || null), after = JSON.stringify(nc);
        if (before !== after) { if (nc) it.nc = nc; else delete it.nc; dirty = true; }
      }
      if (dirty && cmd === 'attach') { fs.writeFileSync(path.join(DATA, f), JSON.stringify(doc)); changed++; }
    }
    // data/ns-main 메인 상품에 NS 상품정보 원문만 붙임 (nc = {b 본상품구성, s 특별구성, g 사은품}; 정규화 q는 안 붙임)
    let nsChanged = 0;
    for (const [f, doc] of nsDocs) {
      let dirty = false;
      for (const sl of doc.slots) {
        const w = shownMain(sl); if (!w) continue;
        const g = cache[String(w.c)];
        const nc = g && !g.none ? Object.fromEntries(Object.entries({ b: g.b || '', s: g.s && !isEmpty(g.s) ? g.s : '', g: g.g && g.g.length ? g.g : null }).filter(([, v]) => v && v.length)) : null;
        const after = nc && Object.keys(nc).length ? nc : null;
        if (JSON.stringify(w.nc || null) !== JSON.stringify(after)) { if (after) w.nc = after; else delete w.nc; dirty = true; }
      }
      if (dirty && cmd === 'attach') { fs.writeFileSync(path.join(nsDir, f), JSON.stringify(doc)); nsChanged++; }
    }
    if (cmd === 'attach') console.log(`NS 공식 편성 메인에 구성 붙인 파일 ${nsChanged}개`);
    if (cmd === 'attach') { fs.writeFileSync(cacheFile, JSON.stringify(cache)); console.log(`NS 구성 붙인 파일 ${changed}개, 저장된 상품 ${Object.keys(cache).length}개`); }
  } else if (cmd === 'backfill') {
    const [from, to, outDir = 'archive', dataDir = 'data'] = args;
    const OUT = path.resolve(outDir), cacheFile = path.join(path.resolve(dataDir), 'ns-goods.json');
    const cache = readJson(cacheFile) || {};
    let total = 0;
    for (let t = Date.parse(from + 'T00:00:00Z'); t <= Date.parse(to + 'T00:00:00Z'); t += 864e5) {
      const d = new Date(t).toISOString().slice(0, 10), mo = d.slice(0, 7), file = path.join(OUT, mo + '.json');
      const doc = readJson(file) || { month: mo, items: [] };
      const rows = [];
      for (const ch of NS_CH) {
        if (doc.items.some(i => i.d === d && i.ch === ch)) continue;   // 이미 있는 날짜·채널은 그대로
        rows.push(...await nsOfficialDay(ch, d)); await sleep(300);
      }
      if (!rows.length) continue;
      await fillCache(cache, rows.map(r => r.c), 2000);
      for (const r of rows) { const nc = ncOf(cache[r.c], r.n); delete r.c; if (nc) r.nc = nc; }
      doc.items.push(...rows); doc.items.sort((a, b) => (a.d + a.s).localeCompare(b.d + b.s));
      fs.writeFileSync(file, JSON.stringify(doc)); total += rows.length;
      console.log(d, 'NS 방송', rows.length);
    }
    // archive에 이미 있던 NS 방송에도 nc 붙이기
    let added = 0;
    for (const f of fs.readdirSync(OUT).filter(f => /^\d{4}-\d\d\.json$/.test(f))) {
      const doc = readJson(path.join(OUT, f)); if (!doc) continue;
      const ns = doc.items.filter(i => NS_CH.has(i.ch));
      await fillCache(cache, ns.map(codeOf), 3000);
      let dirty = false;
      for (const it of ns) { const nc = ncOf(cache[codeOf(it)], it.n); if (JSON.stringify(it.nc || null) !== JSON.stringify(nc)) { if (nc) it.nc = nc; else delete it.nc; dirty = true; added++; } }
      if (dirty) fs.writeFileSync(path.join(OUT, f), JSON.stringify(doc));
    }
    fs.writeFileSync(cacheFile, JSON.stringify(cache));
    console.log('채운 NS 방송', total, '· nc 붙인 archive 방송', added, '· 저장된 상품', Object.keys(cache).length);
  }
}
