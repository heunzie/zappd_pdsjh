// Collects home-shopping schedules (hsmoa.com + official mall APIs) and broadcast EPG
//   data/<date>.json    TV home shopping 7 channels + broadcast EPG
//   data/t-<date>.json  data home shopping (T-commerce) channels
//   data/index.json     list of available dates
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const DATA = path.resolve('data');
const KEEP_DAYS = 60;
const TV = ['nsmall', 'gsshop', 'cjmall', 'lotteimall', 'hmall', 'hnsmall', 'immall'];
const TC = ['nsmallplus', 'gsmyshop', 'cjmallplus', 'lotteonetv', 'hmallplus', 'kshop', 'kshopplus', 'bshop', 'ssgshop', 'shopnt', 'wshop'];
const MIN_TV = 80, MIN_TC = 60, MIN_EPG = 100;
const AHEAD = 7, MIN_FUTURE = 20;
const MODE = process.env.COLLECT_MODE === 'light' ? 'light' : 'full';
// 공개 저장소라 HBH 아카이브 API 주소는 코드에 넣지 않음. 쓰려면 Actions 비밀값(HBH_API_URL)으로만 넘김. 비어 있으면 HBH 힌트 없이 동작.
const HBH_API_URL = process.env.HBH_API_URL || '';
const MAIN_RESOLVER_VER = 2;

const near = d => d <= kst(1);
const minTvFor = d => near(d) ? MIN_TV : MIN_FUTURE;

const kst = (offsetDays = 0) => new Date(Date.now() + 9 * 3600e3 + offsetDays * 86400e3).toISOString().slice(0, 10);
const addDaysYmd = (d, delta) => new Date(Date.parse(d + 'T00:00:00Z') + delta * 86400e3).toISOString().slice(0, 10);
const prevDay = d => addDaysYmd(d, -1);
const nowIso = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const writeJson = (f, o) => fs.writeFileSync(f, JSON.stringify(o));
const log = (...a) => console.log(new Date().toISOString(), ...a);

// ---------- 방송중코드(다구성·세일 메인) 판별 및 상품코드 추출 유틸 ----------
function extractCodeFromUrl(url, explicit = '') {
  if (explicit && String(explicit).trim()) return String(explicit).trim();
  let u = String(url || '');
  if (!u) return '';
  try { if (u.includes('%2F') || u.includes('%3F')) u = decodeURIComponent(u); } catch {}
  const patterns = [
    /\/goods\/(\d{5,12})/i,
    /\/item\/(\d{5,12})/i,
    /[?&](?:partNumber|goodsCd|goods_no|goodsNo|prdid|prdId|prd_id|itemCd|item_cd|slitmCd|goods_code|itemId)=(\d{5,12})/i,
    /\/(\d{6,12})(?:[/?#]|$)/,
  ];
  for (const rx of patterns) {
    const m = u.match(rx);
    if (m) return m[1];
  }
  return '';
}

function mallUrlFor(ch, code) {
  if (!code || !/^\d{5,12}$/.test(String(code))) return '';
  const map = {
    nsmall: `https://m.nsmall.com/goods/${code}`,
    nsmallplus: `https://m.nsmall.com/goods/${code}`,
    cjmall: `https://display.cjonstyle.com/p/item/${code}`,
    cjmallplus: `https://display.cjonstyle.com/p/item/${code}`,
    gsshop: `https://m.gsshop.com/prd/prd.gs?prdid=${code}`,
    gsmyshop: `https://m.gsshop.com/prd/prd.gs?prdid=${code}`,
    lotteimall: `https://m.lotteimall.com/goods/viewGoodsDetail.lotte?goods_no=${code}`,
    lotteonetv: `https://m.lotteimall.com/goods/viewGoodsDetail.lotte?goods_no=${code}`,
    hmall: `https://www.hmall.com/md/pda/itemPtc?slitmCd=${code}`,
    hmallplus: `https://www.hmall.com/md/pda/itemPtc?slitmCd=${code}`,
    immall: `https://m.gongyoungshop.kr/goods/selectGoodsDetail.do?prdId=${code}`,
    kshop: `https://m.kshop.co.kr/goods/${code}`,
    kshopplus: `https://m.kshop.co.kr/goods/${code}`,
  };
  return map[ch] || '';
}

const LIVE_TEXT_RX = /방송에서만|방송\s*중\s*(?:구매|판매|특가|혜택|전용|조건)|방송시간에만|생방송\s*(?:중|전용|특가)|라이브\s*(?:전용|특가)/i;
const SALE_HEAD_RX = /(?:^|\s)[\[(【]\s*(?:\d{1,2}\s*%\s*(?:세일|할인|특가|OFF)|회차\s*세일|초특가|기획\s*특가|원데이\s*특가|세일|특가\s*세일)\b/i;
const MULTI_TAG_RX = /최다\s*구성|더블\s*구성|점보\s*구성|특별\s*구성|매진\s*구성|풀\s*세트|대용량\s*구성|\+\s*\d+\s*(?:개월|박스|통|병|팩|포|봉|세트|종|매|캔)\s*더/i;
const ACCESSORY_RX = /(?:추가\s*구매|별도\s*구매|전용\s*(?:케이스|유리포트|포트|용기|파우치|거치대|필터|채반|패드|커버)|리필\s*단품|교체용\s*필터|맛보기\s*구성|체험분\s*단품)/i;
const GENERIC_LEAD = new Set(['국내산', '국산', '유기농', '프리미엄', '특집', '신상', '최신상', '명품', '정품', '단독', '초특가', '방송', '직수입', '무료체험']);
const NORM_KEY = s => String(s || '').toLowerCase().replace(/[^0-9a-z가-힣]/g, '');
const stripLeadBrackets = s => String(s || '').replace(/^(?:\s*(?:\[[^\]]*\]|\([^)]*\)|【[^】]*】))+\s*/g, '').trim();

function extractBrandKey(name, explicitBrand = '') {
  const b = String(explicitBrand || '').trim();
  if (b.length >= 2 && !/^no\s*brand/i.test(b) && !b.startsWith('[')) return NORM_KEY(b);
  const first = (stripLeadBrackets(name).split(/[\s/·,+]+/)[0] || '').replace(/[^0-9A-Za-z가-힣]/g, '');
  return (first.length >= 2 && !GENERIC_LEAD.has(first)) ? NORM_KEY(first) : '';
}

function isSameBrandCandidate(opItem, baseName, baseBrand = '') {
  const bk = extractBrandKey(baseName, baseBrand);
  if (!bk) return false;
  const ok = NORM_KEY(`${opItem.b || ''} ${opItem.tb || ''} ${opItem.n || ''}`);
  return ok.includes(bk);
}

// beta.html의 isRelatedToBase와 같은 기준: 같은 브랜드이거나 핵심 상품명이 같은 후보만 메인으로 올림.
// (심야 앵콜처럼 한 방송에서 여러 상품을 팔 때 전혀 다른 상품으로 바뀌는 것을 막음)
function coreStemKey(name) {
  let s = stripLeadBrackets(name).replace(/\([^)]*\)/g, ' ');
  s = s.replace(/^(?:\s*(?:\d{4}년산|국내산|국산|유기농|무항생제|프리미엄|특등급|햇)\b)+/g, ' ').trim();
  s = s.replace(/(?:총\s*)?\d+(?:\.\d+)?\s*(?:[xX×*+＋/]\s*\d+(?:\.\d+)?\s*)*(?:개월(?:분)?|주분|박스|통|병|팩|포|봉|세트|종|매|캔|마리|개입|개|입|구|장|인용|kg|g|ml|l)\b.*/i, '');
  s = s.replace(/[xX×*]\s*\d+\b.*/, '');
  return NORM_KEY(s).slice(0, 12);
}

function isRelatedToBaseName(cand, baseName, baseBrand = '') {
  if (isSameBrandCandidate(cand, baseName, baseBrand)) return true;
  const bs = coreStemKey(baseName), cs = coreStemKey(cand.n);
  if (bs.length >= 3 && cs.length >= 3) {
    if (bs.slice(0, 4) === cs.slice(0, 4) || cs.includes(bs) || bs.includes(cs)) return true;
  }
  return false;
}

function parsePackQty(name) {
  const s = String(name || '').replace(/[xX*]/g, '×');
  const byUnit = {};
  const normU = u => u.replace(/분$/, '');
  for (const m of s.matchAll(/(\d+)\s*[+＋]\s*(\d+)\s*(개월(?:분)?|주분|박스|통|병|팩|포|봉|세트|종|매|캔|마리)/gi)) {
    const u = normU(m[3]);
    byUnit[u] = Math.max(byUnit[u] || 0, +m[1] + +m[2]);
  }
  for (const m of s.matchAll(/(?:총\s*)?(\d+(?:\.\d+)?)\s*(개월(?:분)?|주분|박스|통|병|팩|포|봉|세트|종|매|캔|마리)(?![가-힣A-Za-z])/gi)) {
    const u = normU(m[2]);
    byUnit[u] = Math.max(byUnit[u] || 0, +m[1]);
  }
  const order = ['개월', '박스', '통', '병', '세트', '팩', '포', '봉', '종', '캔', '마리', '매'];
  const unit = order.find(u => byUnit[u]) || Object.keys(byUnit)[0] || '';
  return { unit, qty: unit ? byUnit[unit] : 0, byUnit };
}

function isBareOptionName(name, baseName) {
  const t = String(name || '').trim();
  if (t.length < 3 || /^(?:선택\s*\d+|옵션\s*\d+|색상|사이즈)\b/i.test(t)) return true;
  const pack = parsePackQty(t);
  if (!pack.unit && /\b(?:85|90|95|100|105|110|115|XS|S|M|L|XL|XXL|FREE|슈퍼싱글|퀸|킹)\b/i.test(t)) {
    const bk = NORM_KEY(baseName).slice(0, 4);
    if (bk && !NORM_KEY(t).includes(bk)) return true;
  }
  return false;
}

// ---------- HBH 시트(PD 실기입 상품명) 힌트 로드 (실패 시 자동 무시) ----------
async function fetchHbhSlotHints() {
  const map = new Map();
  if (!HBH_API_URL) return map;
  try {
    const r = await fetch(HBH_API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action: 'bootstrap' }),
      signal: AbortSignal.timeout(12000),
    });
    if (!r.ok) return map;
    const j = await r.json();
    if (!j || !j.ok || !Array.isArray(j.items)) return map;
    for (const it of j.items) {
      const prod = String(it.product || '').trim();
      if (!it.date || !it.time || !prod || prod.startsWith('(상품명 미기입)')) continue;
      const m = String(it.time).match(/^(\d{1,2}):(\d{2})$/);
      if (!m) continue;
      const h = +m[1], hm = `${String(h).padStart(2, '0')}:${m[2]}`;
      const ch = it.channel === 'TC' ? 'nsmallplus' : 'nsmall';
      const calDate = h < 3 ? addDaysYmd(it.date, 1) : it.date;
      map.set(`${ch}|${calDate}|${hm}`, prod);
      map.set(`${ch}|${it.date}|${hm}`, prod);
    }
  } catch (e) {
    log('HBH hint fetch skipped:', String(e.message || e).slice(0, 100));
  }
  return map;
}

function lookupHbhTokens(hbhHints, ch, d, s) {
  if (!hbhHints || !hbhHints.size || (ch !== 'nsmall' && ch !== 'nsmallplus') || !d || !s) return [];
  let title = hbhHints.get(`${ch}|${d}|${s}`) || '';
  if (!title && /^\d\d:\d\d$/.test(s)) {
    const baseM = +s.slice(0, 2) * 60 + +s.slice(3, 5);
    for (const diff of [-5, 5, -10, 10]) {
      const m = baseM + diff;
      if (m < 0 || m >= 1440) continue;
      const hm = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      title = hbhHints.get(`${ch}|${d}|${hm}`) || '';
      if (title) break;
    }
  }
  if (!title) return [];
  return title.replace(/[()[\]【】]/g, ' ').split(/\s+/).map(NORM_KEY).filter(t => t.length >= 2);
}

/**
 * 슬롯 내 원래 0번 상품과 모든 op 후보들을 스코어링하여 실제 방송중 메인 상품을 선출합니다.
 * 이전에 이미 승격된 항목(item.on 존재)을 재실행해도 항상 원래 0번 기준으로 멱등(idempotent) 평가합니다.
 */
export function pickBroadcastMain(item, hbhHints = null) {
  const slotStamp = `${item.d}T${item.s}`;
  const rawOps = Array.isArray(item.op) ? item.op : [];

  // 이미 이전 실행에서 승격된 상태라면 원래 0번 기준 정보와 전체 후보 풀을 복원
  const origZeroName = item.on || item.n;
  const origZeroKey = NORM_KEY(origZeroName);

  const allPool = [
    {
      fromMainSlot: true,
      n: item.n, b: item.b || item.tb || '',
      p: item.p || 0, sp: item.sp || 0, cp: item.cp || 0, cpw: item.cpw || '',
      mx: item.mx || 0, dr: item.dr || 0,
      u: item.u || '', c: extractCodeFromUrl(item.u, item.c),
      lv: Boolean(item.lv || (item.lo === true || item.lo === 1) || LIVE_TEXT_RX.test(`${item.n || ''} ${item.cpw || ''}`)),
      lo: item.lo || 0, rp: Boolean(item.rp), rc: +(item.rc || 0),
      rb: slotStamp, src: item.src || '',
    },
    ...rawOps.filter(o => o && o.n).map(o => ({
      fromMainSlot: false, refOp: o,
      n: o.n, b: o.b || o.tb || '',
      p: o.p || 0, sp: o.sp || 0, cp: o.cp || 0, cpw: o.cpw || '',
      mx: o.mx || 0, dr: o.dr || 0,
      u: o.u || '', c: extractCodeFromUrl(o.u, o.c),
      lv: Boolean(o.lv || (o.lo === true || o.lo === 1) || LIVE_TEXT_RX.test(`${o.n || ''} ${o.cpw || ''}`)),
      lo: o.lo || 0, rp: Boolean(o.rp), rc: +(o.rc || 0),
      rb: o.rb || '', src: o.src || '', demoted: Boolean(o.demoted),
    })),
  ];

  // 중복 후보 병합 (동일 상품코드 또는 동일 정규화 상품명)
  const deduped = [];
  for (const cand of allPool) {
    const ck = NORM_KEY(cand.n);
    if (!ck) continue;
    const ex = deduped.find(x => (cand.c && x.c && cand.c === x.c) || NORM_KEY(x.n) === ck);
    if (ex) {
      if (cand.c && !ex.c) ex.c = cand.c;
      if (cand.u && !ex.u) ex.u = cand.u;
      if (cand.lv) ex.lv = true;
      if (cand.rp) ex.rp = true;
      if (cand.rc > ex.rc) ex.rc = cand.rc;
      if (cand.rb === slotStamp) ex.rb = slotStamp;
      if (cand.src === 'o') ex.src = 'o';
      if (cand.p && !ex.p) ex.p = cand.p;
      if (cand.sp && !ex.sp) ex.sp = cand.sp;
    } else {
      deduped.push(cand);
    }
  }

  const origZeroCand = deduped.find(c => NORM_KEY(c.n) === origZeroKey) || deduped[0];
  if (!origZeroCand) return { winner: null };

  const hasRb = rawOps.some(o => o && o.rb);
  const hbhTokens = lookupHbhTokens(hbhHints, item.ch, item.d, item.s);
  const brandHint = item.b || item.tb || origZeroCand.b || '';

  // 후보 자격 필터링: rb가 다른 날짜로 찍혀 있어도 동일 브랜드이거나 HBH 키워드와 일치하면 후보로 포함!
  const eligible = deduped.filter(c => {
    const isOrigZero = c === origZeroCand;
    if (isOrigZero) return true;
    if (isBareOptionName(c.n, origZeroCand.n)) return false;
    const hbhHit = hbhTokens.length > 0 && hbhTokens.some(tk => NORM_KEY(c.n).includes(tk));
    if (!hbhHit && !isRelatedToBaseName(c, origZeroCand.n, brandHint)) return false;
    if (c.src === 'o' || c.demoted || !hasRb || c.rb === slotStamp) return true;
    if (isSameBrandCandidate(c, origZeroCand.n, brandHint)) return true;
    if (hbhTokens.length && hbhTokens.some(tk => NORM_KEY(c.n).includes(tk))) return true;
    return false;
  });

  const baseBest = origZeroCand.sp || origZeroCand.p || 0;
  const basePack = parsePackQty(origZeroCand.n);
  const baseRc = origZeroCand.rc || 0;
  const baseNorm = NORM_KEY(origZeroCand.n);

  eligible.forEach((c, idx) => {
    const isOrigZero = c === origZeroCand;
    let score = isOrigZero ? 8 : 0; // 동점일 때만 원래 0번 유지
    let reason = 'base';
    const bestP = c.sp || c.p || 0;
    const cNorm = NORM_KEY(c.n);
    const pack = parsePackQty(c.n);
    const hasSaleHead = SALE_HEAD_RX.test(c.n);
    const hasDeepDiscount = c.p > 0 && c.sp > 0 && c.sp <= c.p * 0.80;

    c.pack = pack;

    // 1) 부속품·단품 체험분 강력 배제
    if (ACCESSORY_RX.test(c.n)) score -= 130;

    // 2) 방송중 구매전용 플래그 / 텍스트 (+115점)
    if (c.lv) { score += 115; reason = 'live'; }

    // 3) (50%세일), [초특가], [회차세일] 등 방송 메인 세일 타이틀 (+65점)
    if (hasSaleHead) { score += 65; if (reason === 'base') reason = 'sale'; }
    else if (hasDeepDiscount) { score += 20; if (reason === 'base') reason = 'sale'; }

    // 4) 최다구성 / 더블구성 / 특별구성 태그 (+45점)
    if (MULTI_TAG_RX.test(c.n)) { score += 45; if (reason === 'base') reason = 'multi'; }

    // 5) 가격대 및 다구성 수량·단가 효율 평가
    if (baseBest > 0 && bestP > 0) {
      const ratio = bestP / baseBest;
      const sameUnitQty = (basePack.unit && pack.byUnit[basePack.unit]) || 0;

      // 저가 단품·서브코드 배제 (예: 12.9만 방송의 1통 3만원, 13.8만 방송의 1박스 2.9만원)
      if (((bestP < 39000 && ratio < 0.55) || ratio < 0.38) && !ACCESSORY_RX.test(origZeroCand.n)) {
        score -= 120;
      } else if (bestP >= 45000 || ratio >= 0.65) {
        if (basePack.qty > 0 && sameUnitQty > basePack.qty) {
          if (ratio >= 0.38 && ratio <= 1.15) {
            // 동일가 증량(락토핏 6통->9통) 또는 반값세일 다구성(블루베리 7박스 19.8만 -> 50%세일 올리브오일 14박스 13.85만)
            score += 80 + Math.min(25, (sameUnitQty - basePack.qty) * 3);
            if (reason === 'base') reason = hasSaleHead ? 'sale' : 'pack';
          } else if (ratio > 1.15 && ratio <= 1.75) {
            // 총액이 더 비싼 경우 단순 2배 묶음(갈비탕 10팩->20팩 2배 가격) 오탐 방지를 위해 개당 단가가 18% 이상 저렴할 때만 승격
            const baseUnitP = baseBest / basePack.qty;
            const candUnitP = bestP / sameUnitQty;
            if (candUnitP <= baseUnitP * 0.82) {
              score += 55;
              if (reason === 'base') reason = 'pack';
            }
          }
        } else if (!basePack.qty && pack.qty >= 2 && ratio >= 0.45 && ratio <= 1.15) {
          score += 32;
          if (reason === 'base') reason = 'pack';
        }
      }

      // 0번 자체가 저가 1단품(4.8만원 이하)이거나 부속품인데 후보가 본품 다구성인 경우 구제
      if (!isOrigZero && ((basePack.qty <= 1 && baseBest <= 48000) || ACCESSORY_RX.test(origZeroCand.n))) {
        if (bestP >= 52000 && bestP <= 350000 && (pack.qty >= 2 || ACCESSORY_RX.test(origZeroCand.n))) {
          score += 75;
          if (reason === 'base') reason = 'single';
        }
      }
    }

    // 6) 리뷰·주문 활성도 격차 (구색용 코드 1건 vs 주력 코드 수십~수천 건)
    if (c.rc >= 30 && c.rc >= Math.max(30, (baseRc + 1) * 8) && (bestP >= 45000 || !baseBest)) {
      score += 45;
      if (reason === 'base') reason = 'review';
    }

    // 7) HBH 시트 PD 실기입 품목명 교차 매칭 (NS TV / NS Shop+)
    if (hbhTokens.length) {
      let matched = 0, uniqueMatched = 0;
      for (const tk of hbhTokens) {
        if (cNorm.includes(tk)) {
          matched++;
          if (!baseNorm.includes(tk)) uniqueMatched++;
        }
      }
      if (uniqueMatched > 0) {
        score += 220 + uniqueMatched * 40;
        reason = 'hbh';
      } else if (matched === hbhTokens.length) {
        score += 40;
      } else if (matched === 0) {
        score -= 40;
      }
    }

    // 8) 신규 채번된 방송중 상품코드 미세 타이브레이커
    if (!isOrigZero && origZeroCand.c && c.c && /^\d+$/.test(origZeroCand.c) && /^\d+$/.test(c.c) && +c.c > +origZeroCand.c && score > 15) {
      score += 5;
    }

    c.score = score;
    c.reason = reason;
    c._order = idx;
  });

  eligible.sort((a, b) => b.score - a.score || (b === origZeroCand ? 1 : 0) - (a === origZeroCand ? 1 : 0) || a._order - b._order);
  return { winner: eligible[0], origZeroCand, deduped };
}

/**
 * 선출된 메인 상품을 item.n / item.p / item.sp / item.u 에 직접 승격 반영합니다.
 * (기존 0번 상품은 item.on 에 기록하고 item.op 로 이동시켜 정보 손실이 없습니다.)
 */
export function applyBroadcastMain(list, hbhHints = null) {
  let changedCount = 0;

  for (const item of list) {
    const { winner, origZeroCand, deduped } = pickBroadcastMain(item, hbhHints);
    item.mv = MAIN_RESOLVER_VER;
    if (!winner) continue;

    const prevN = item.n;
    const slotStamp = `${item.d}T${item.s}`;
    const isPromotedFromOrig = origZeroCand && NORM_KEY(winner.n) !== NORM_KEY(origZeroCand.n);

    if (NORM_KEY(winner.n) !== NORM_KEY(prevN)) {
      if (!item.on && origZeroCand) item.on = origZeroCand.n;
      if (!item.oc && origZeroCand && origZeroCand.c) item.oc = origZeroCand.c;

      item.n = winner.n;
      if (winner.p || winner.sp) {
        item.p = winner.p || winner.sp || 0;
        item.sp = winner.sp || winner.p || 0;
        item.cp = winner.cp || 0;
        item.cpw = winner.cpw || '';
        item.mx = winner.mx || 0;
        item.dr = (item.p && item.sp && item.sp < item.p) ? Math.round((1 - item.sp / item.p) * 100) : (winner.dr || 0);
        item.lp = 0;
      }
      const nextUrl = winner.u || mallUrlFor(item.ch, winner.c);
      if (nextUrl) item.u = nextUrl;

      // 상품명이 바뀌었으므로 기존 tidy-name.mjs 캐시 필드를 비워 재정리 유도
      delete item.tn; delete item.tb; delete item.tt; delete item.ts; delete item.tr;
      changedCount++;
    }

    if (winner.c) item.c = winner.c;
    if (winner.lv) item.lv = 1; else delete item.lv;
    if (winner.rc) item.rc = winner.rc;

    if (isPromotedFromOrig) {
      item.mn = winner.n;
      if (winner.c) item.mc = winner.c;
      item.mrs = winner.reason;
    } else {
      delete item.mn; delete item.mc; delete item.mrs;
    }

    // 승격된 메인을 제외한 나머지 후보들로 op 재구성 (원래 0번 포함, 최대 10개 유지)
    const winKey = NORM_KEY(winner.n);
    const restOps = (deduped || [])
      .filter(c => NORM_KEY(c.n) !== winKey && (!winner.c || !c.c || c.c !== winner.c))
      .map(c => {
        const isDemotedZero = origZeroCand && NORM_KEY(c.n) === NORM_KEY(origZeroCand.n);
        const baseOp = c.refOp || {};
        return {
          ...baseOp,
          n: c.n,
          p: c.p || c.sp || 0,
          sp: c.sp || c.p || 0,
          cp: c.cp || 0,
          mx: c.mx || 0,
          rb: c.rb || slotStamp,
          ...(c.c ? { c: c.c } : {}),
          ...(c.lv ? { lv: 1 } : {}),
          ...(c.rc ? { rc: c.rc } : {}),
          ...(isDemotedZero ? { demoted: 1 } : {}),
        };
      });

    item.op = restOps.slice(0, 10);
    item.opn = Math.max(item.opn || 0, item.op.length);
  }

  return changedCount;
}

/** 이미 data/ 폴더에 저장된 과거 날짜 JSON 파일들도 새 판별 규칙으로 일괄 업그레이드 */
function upgradeExistingDataFiles(dataDir, keepDates, skipDates, hbhHints) {
  let filesUpdated = 0, itemsPromoted = 0;
  for (const f of fs.readdirSync(dataDir)) {
    const m = f.match(/^(t-)?(\d{4}-\d{2}-\d{2})\.json$/);
    if (!m || !keepDates.has(m[2]) || skipDates.has(f)) continue;
    const fp = path.join(dataDir, f);
    const doc = readJson(fp);
    if (!doc || !Array.isArray(doc.items) || !doc.items.length) continue;

    const changed = applyBroadcastMain(doc.items, hbhHints);
    if (changed > 0) {
      delete doc.tidiedAt; delete doc.tidyVer; delete doc.tidy;
      writeJson(fp, capSize(doc, m[1] ? 220000 : 200000));
      filesUpdated++;
      itemsPromoted += changed;
    }
  }
  return { filesUpdated, itemsPromoted };
}

// Runs inside hsmoa.com: walks the React tree and returns the decoded schedule (100% self-contained).
const HSMOA_EXTRACT = (sites) => {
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
  while (stack.length) {
    const f = stack.pop(); const p = f.memoizedProps;
    if (p && typeof p === 'object') for (const k in p) { if (k !== 'children') visit(p[k], 0); }
    if (f.child) stack.push(f.child); if (f.sibling) stack.push(f.sibling);
  }
  const hm = s => (s || '').slice(11, 16);
  const nk = s => String(s || '').toLowerCase().replace(/[^0-9a-z가-힣]/g, '');
  const codeOf = x => {
    const direct = x.site_pid || x.goods_no || x.goodsNo || x.item_cd || x.prd_id;
    if (direct && /^\d{5,12}$/.test(String(direct).trim())) return String(direct).trim();
    let u = String(x.url || '');
    try { if (u.includes('%2F') || u.includes('%3F')) u = decodeURIComponent(u); } catch {}
    const m = u.match(/(?:\/goods\/|\/item\/|[?&](?:partNumber|goodsCd|goods_no|goodsNo|prdid|prdId|prd_id|itemCd|item_cd|slitmCd|goods_code|itemId)=)(\d{5,12})/i);
    return m ? m[1] : '';
  };
  const rcOf = x => +(x.review_count || x.review_cnt || x.eval_count || (x.review_info && (x.review_info.review_count || x.review_info.count)) || 0) || 0;
  const promoTagOf = x => /(?:^|\s)[\[(【]\s*(?:\d{1,2}\s*%\s*(?:세일|할인|특가|OFF)|회차\s*세일|초특가|기획\s*특가|원데이\s*특가|세일)|최다\s*구성|더블\s*구성|특별\s*구성/i.test(x.name || '') ? 1 : 0;

  return [...map.values()].filter(s => sites.includes(s.tv_channel)).map(s => {
    const pi = s.price_info || {};
    const ifm = ((s.interest_free_info && s.interest_free_info.card_infos) || []).reduce((m, c) => Math.max(m, +c.period || 0), 0);
    const cd = (pi.card_discount_infos || []).map(c => c.card_name + ' ' + c.discount_rate + '%').join(', ');
    const brand = s.brand && !String(s.brand).startsWith('[') ? String(s.brand).trim() : '';
    const brandKey = nk(brand || String(s.name || '').replace(/^(?:\s*(?:\[[^\]]*\]|\([^)]*\)))+\s*/, '').split(/\s+/)[0]);
    const slotDt = (s.start_datetime || '').slice(0, 16);

    const allInSlot = [s, ...(s.same_time_products || [])];
    const maxNumLo = allInSlot.reduce((m, z) => Math.max(m, typeof z.live_order === 'number' ? z.live_order : 0), 0);
    const isLoFlag = z => typeof z.live_order === 'boolean' ? z.live_order : (typeof z.live_order === 'number' && maxNumLo <= 1 && z.live_order === 1);
    const liveOf = x => Boolean(
      isLoFlag(x) || x.live_only || x.is_live_only || x.buy_only_live || x.live_buy_only || x.on_air_only ||
      /방송에서만|방송\s*중\s*(?:구매|판매|특가|혜택|전용)|방송시간에만|생방송\s*(?:중|전용|특가)|라이브\s*(?:전용|특가)/i.test(
        `${x.name || ''} ${(x.promotion_info && x.promotion_info.promotion_price_word) || ''}`
      )
    );

    const mainCode = codeOf(s);
    const mainLive = liveOf(s);
    const mainRc = rcOf(s);

    // 메모리 단계에서는 최대 25개까지 우선순위 정렬로 보존해 다구성·세일 메인이 절대 잘리지 않게 함
    const ops = (s.same_time_products || []).map(x => {
      const xc = codeOf(x);
      const xlv = liveOf(x);
      const xrc = rcOf(x);
      const xpr = promoTagOf(x);
      const xb = x.brand && !String(x.brand).startsWith('[') ? String(x.brand).trim() : '';
      const rb = (x.recent_broadcast_start_datetime || '').slice(0, 16);
      const sameBrand = brandKey && nk(`${xb} ${x.name || ''}`).includes(brandKey) ? 1 : 0;
      const prio = (xlv ? 10 : 0) + (xpr ? 7 : 0) + (rb === slotDt ? 5 : 0) + (sameBrand ? 4 : 0) + (xrc >= 30 ? 3 : 0);

      return {
        n: x.name, p: x.price || 0, sp: x.sale_price || 0,
        cp: (x.promotion_info && x.promotion_info.promotion_price) || 0,
        mx: (x.price_info && x.price_info.max_discount_price) || 0,
        rb,
        ...(xb ? { b: xb } : {}),
        ...(xc ? { c: xc } : {}),
        ...(x.url ? { u: x.url } : {}),
        ...(xlv ? { lv: 1 } : {}),
        ...(xrc ? { rc: xrc } : {}),
        _prio: prio,
      };
    }).sort((a, b) => b._prio - a._prio).slice(0, 25).map(({ _prio, ...rest }) => rest);

    return {
      ch: s.tv_channel, d: (s.start_datetime || '').slice(0, 10), s: hm(s.start_datetime), e: hm(s.end_datetime),
      n: s.name, b: brand, c1: s.category1 || '', c2: s.category2 || '', c3: s.category3 || '',
      p: s.price || 0, sp: s.sale_price || 0, mx: pi.max_discount_price || 0, dr: pi.total_discount_rate || 0,
      cp: (s.promotion_info && s.promotion_info.promotion_price) || 0,
      cpw: (s.promotion_info && s.promotion_info.promotion_price_word) || '',
      lp: s.launching_price || 0, cd, ifm,
      pg: (s.show_program_info && s.show_program_info.display_name) || '',
      u: s.url || '', lo: s.live_order || 0,
      ...(mainCode ? { c: mainCode } : {}),
      ...(mainLive ? { lv: 1 } : {}),
      ...(mainRc ? { rc: mainRc } : {}),
      op: ops,
      opn: s.same_time_products_count || (s.same_time_products || []).length,
    };
  });
};

const EPG_CH = [[9, 'KBS1', '지상파'], [7, 'KBS2', '지상파'], [11, 'MBC', '지상파'], [5, 'SBS', '지상파'], [13, 'EBS', '지상파'],
  [15, 'JTBC', '종편'], [16, 'MBN', '종편'], [18, '채널A', '종편'], [20, 'TV조선', '종편'],
  [1, 'ENA', '케이블'], [3, 'tvN', '케이블'], [23, '연합뉴스TV', '뉴스'], [24, 'YTN', '뉴스']];

function capSize(doc, limit) {
  let s = JSON.stringify(doc);
  for (const cap of [6, 4, 2, 1, 0]) {
    if (Buffer.byteLength(s) <= limit) break;
    for (const i of doc.items) i.op = (i.op || []).slice(0, cap);
    s = JSON.stringify(doc);
  }
  return doc;
}

const HS_LOG = [];
async function hsmoaDay(page, d) {
  const minTv = minTvFor(d), tries = near(d) ? 6 : 2;
  const dd = String(+d.slice(8, 10));
  const base = `date=${dd}&time_size=24&direction=down&base_hour_datetime=${prevDay(d)}T23%3A59%3A00%2B09%3A00`;
  const urls = [
    `https://hsmoa.com/?${base.replace('&time_size', `&time=${d}T03%3A00%3A00.000Z&time_size`)}`,
    `https://hsmoa.com/?${base}`,
    `https://hsmoa.com/?${base.replace('&time_size', `&time=${encodeURIComponent(new Date().toISOString())}&time_size`)}`,
  ];
  for (let attempt = 0; attempt < tries; attempt++) {
    const url = urls[attempt % urls.length];
    try {
      await page.goto('about:blank');
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
      let items = [], last = -1;
      for (let k = 0; k < 20; k++) {
        await page.waitForTimeout(2000);
        items = (await page.evaluate(HSMOA_EXTRACT, [...TV, ...TC]).catch(() => [])).filter(i => i.d === d);
        const tvN = items.filter(i => TV.includes(i.ch)).length;
        if (tvN >= minTv && items.length === last) break;
        if (k >= 8 && items.length === last && tvN < minTv) break;
        last = items.length;
      }
      HS_LOG.push(`${d} try${attempt + 1} ${items.length}`);
      if (items.filter(i => TV.includes(i.ch)).length >= minTv) return items;
    } catch (e) { HS_LOG.push(`${d} try${attempt + 1} error ${String(e.message).slice(0, 120)}`); }
    await page.waitForTimeout(3000);
  }
  return [];
}

const EPG_LOG = [];

// ---------- 공식 편성표 API: 빈 슬롯 보충 + 방송중코드·하위 상품 전체 교차 수집 ----------
const OFFICIAL_LOG = [];
const OFFICIAL_DOWN = new Set();
const ymd = d => d.replace(/-/g, '');
const kstOf = ms => new Date(ms + 9 * 3600e3).toISOString();
const xmlTag = (blk, t) => { const m = blk.match(new RegExp('<' + t + '>([\\s\\S]*?)</' + t + '>')); return m ? m[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim() : ''; };
const num = v => +String(v || '').replace(/[^\d]/g, '') || 0;

function groupOfficialSlots(rows) {
  const map = new Map();
  for (const r of rows) {
    if (!r.d || !r.s || !r.n) continue;
    const key = `${r.d}|${r.s}`;
    if (!map.has(key)) map.set(key, { d: r.d, s: r.s, e: r.e, pg: r.pg || '', prods: [] });
    const slot = map.get(key);
    if (!slot.pg && r.pg) slot.pg = r.pg;
    if (!slot.prods.some(p => (r.c && p.c === r.c) || NORM_KEY(p.n) === NORM_KEY(r.n))) {
      slot.prods.push({ n: r.n, b: r.b || '', p: r.p || 0, sp: r.sp || 0, c: r.c || '', lv: r.lv ? 1 : 0, rp: r.rp ? 1 : 0, rc: r.rc || 0 });
    }
  }
  return [...map.values()];
}

// NS 방송 메인 (점수 없음): 전면·하위 상품 중 편성표 goods.brdctLimitGoodsYn = 'Y'(방송에서만 구매가능)인 상품 전부,
// 없으면 전면 상품 1개. (편성표의 goods.brdctInfo.brdctLimitYn 은 비어 있음. 같은 값은 상품 API brdctInfo.brdctLimitYn)
// 결과는 data/ns-main/<날짜>.json 새 파일에만 쓴다 — 기존 data/<날짜>.json 은 그대로.
// 주의: 편성표는 지난 방송도 상품의 '지금' 상태로 보여준다. 방송 뒤 판매종료된 방송한정 상품은 Y가 N으로 바뀐다
// (예: 12/23 07:20 골드파로효소 12박스). 그래서 방송이 끝나기 전에 본 판정을 남기고, 끝난 뒤 본 값으로 덮어쓰지 않는다.
function nsMainOf(o) {
  const seen = new Set(), goods = [];
  for (const g of [o.goods || o, ...(o.relTotalOrgan || []).map(r => r && r.goods)]) {
    const c = String((g && g.goodsCd) || '').trim();
    if (!c || seen.has(c)) continue;
    seen.add(c); goods.push(g);
  }
  const lim = goods.filter(g => g.brdctLimitGoodsYn === 'Y');
  const pick = lim.length ? lim : goods.slice(0, 1);
  const cardOf = g => {   // 편성표에는 카드사 없이 라벨 '카드5%'만 있다
    const t = (((g.labelInfo || {}).labelList || []).find(l => l && l.labelCd === 'CARD') || {}).text || '';
    return t.replace(/^카드\s*/, '').trim();
  };
  return {
    r: lim.length ? 'l' : 'f',
    a: String(o.startDtm || '').slice(0, 12),                    // 방송 시작 yyyyMMddHHmm
    z: String(o.endDtm || '').slice(0, 12),                      // 방송 끝 yyyyMMddHHmm
    off: goods.filter(g => g.saleStat && g.saleStat !== 'ON').length, // 지금 판매종료인 상품 수
    m: pick.map(g => String(g.goodsCd)),                            // 메인 상품 코드 (방송한정 전부, 없으면 전면)
    // 이 방송의 공식 상품 전부, 편성표 순서(전면 먼저). 이름·가격은 공식 값 그대로 (다듬지 않음)
    g: goods.map(g => {
      const p = num(g.salePrice), dc = num(g.dcPrice), x = { c: String(g.goodsCd), n: String(g.productNm || '').trim(), p, sp: dc && dc < p ? dc : p };
      if (g.brandNm) x.b = String(g.brandNm).trim();
      if (g.brdctLimitGoodsYn === 'Y') x.y = 1;                    // 방송한정
      if (g.saleStat && g.saleStat !== 'ON') x.off = 1;            // 지금 판매종료
      if (num(g.iefrInstmMnmnt) > 0) x.ifm = num(g.iefrInstmMnmnt); // 무이자 개월
      const cd = cardOf(g); if (cd) x.cd = cd;                     // 카드할인 (예: '5%')
      return x;
    }),
  };
}

const parseNsOfficial = (j) => {
  const rd = (j && j.data && j.data.resultData) || {};
  const list = rd.totalOrgan || rd.ctcomOrgan || rd.shopPlusOrgan || rd.organList || [];
  const rows = [];
  const nsRows = [];   // NS 방송 메인 (data/ns-main) — 편성표 방송 하나에 한 줄
  for (const o of list) {
    const a = String(o.startDtm || ''), z = String(o.endDtm || '');
    if (a.length < 12 || z.length < 12) continue;
    const d = `${a.slice(0, 4)}-${a.slice(4, 6)}-${a.slice(6, 8)}`;
    const s = `${a.slice(8, 10)}:${a.slice(10, 12)}`, e = `${z.slice(8, 10)}:${z.slice(10, 12)}`;
    const pg = o.pgmNm || '';

    const pushGoods = (g, isRep) => {
      if (!g || typeof g !== 'object') return;
      const n = String(g.productNm || g.itncatentrynm || g.goodsNm || '').trim();
      if (!n) return;
      const c = String(g.partNumber || g.goodsCd || g.catentryId || '').trim();
      const b = String(g.brandNm || g.mmftNm || '').trim();
      const rc = num(g.reviewCnt || g.goodsEvalCnt || 0);
      const lv = Boolean(
        g.brdctLimitYn === 'Y' || g.liveLimitYn === 'Y' || g.liveBuyYn === 'Y' ||
        g.onAirOnlyYn === 'Y' || g.brcOnlyYn === 'Y' || g.liveOnlyYn === 'Y' ||
        g.ordYn === 'L' || o.brdctLimitYn === 'Y' ||
        LIVE_TEXT_RX.test(`${n} ${g.headCopy || ''} ${g.promNm || ''}`)
      );
      const p = num(g.salePrice || g.price);
      const rawDc = num(g.dcPrice || g.promPrice);
      const sp = rawDc && rawDc < p ? rawDc : p;
      rows.push({ d, s, e, pg, n, b, p, sp, c, rc, lv: lv ? 1 : 0, rp: isRep ? 1 : 0 });
    };

    pushGoods(o.goods || o, true);
    nsRows.push({ d, s, e, pg, nsm: nsMainOf(o) });
    // 슬롯 객체 내 모든 연관·하위 상품 배열(relTotalOrgan, subGoods, relGoodsList 등)을 동적 스캔
    for (const [k, val] of Object.entries(o)) {
      if (k === 'goods' || !Array.isArray(val)) continue;
      for (const sub of val) {
        if (!sub || typeof sub !== 'object') continue;
        const sg = (sub.goods && typeof sub.goods === 'object') ? sub.goods : sub;
        if (sg.productNm || sg.itncatentrynm || sg.goodsNm) pushGoods(sg, false);
      }
    }
  }
  const slots = groupOfficialSlots(rows);
  slots.nsRows = nsRows;
  return slots;
};

const OFFICIAL = {
  nsmall: async (req, d) => {
    const j = await (await req.get(`https://mapi.nsmall.com/md/api/v1/display/media/schedule/tv/${ymd(d)}?formDate=${ymd(d)}&cnnlCd=TV`, { timeout: 20000 })).json();
    return parseNsOfficial(j);
  },
  nsmallplus: async (req, d) => {
    for (const pathKind of ['shopplus', 'tv']) {
      try {
        const j = await (await req.get(`https://mapi.nsmall.com/md/api/v1/display/media/schedule/${pathKind}/${ymd(d)}?formDate=${ymd(d)}&cnnlCd=CTCOM`, { timeout: 20000 })).json();
        const parsed = parseNsOfficial(j);
        parsed.nsPath = pathKind;
        if (parsed.length) return parsed;
      } catch {}
    }
    return [];
  },
  cjmall: async (req, d) => {
    const j = await (await req.get(`https://display.cjonstyle.com/c/rest/tv/tvSchedule?bdDt=${ymd(d)}&isMobile=false&broadType=live&isEmployee=false`, { timeout: 20000 })).json();
    const rows = [];
    for (const p of ((j.result && j.result.programList) || [])) {
      const a = kstOf(p.bdStrDtm), z = kstOf(p.bdEndDtm);
      const sd = a.slice(0, 10), s = a.slice(11, 16), e = z.slice(11, 16);
      (p.itemList || []).forEach((it, idx) => {
        const n = (it.itemNm || '').trim();
        if (!n) return;
        const lv = Boolean(it.broadOnlyYn === 'Y' || it.liveOnlyYn === 'Y' || it.onAirOnlyYn === 'Y' || LIVE_TEXT_RX.test(n));
        rows.push({ d: sd, s, e, pg: p.pgmNm || '', n, p: it.salePrice || 0, sp: it.hpSalePrice || 0, c: String(it.itemCd || ''), lv: lv ? 1 : 0, rp: (it.mainYn === 'Y' || idx === 0) ? 1 : 0 });
      });
    }
    return groupOfficialSlots(rows);
  },
  immall: async (req, d) => {
    const x = await (await req.post('https://www.gongyoungshop.kr/tvshopping/selectScheduleSub.do', { form: { brcStdDate: ymd(d) }, timeout: 20000 })).text();
    const rows = [...x.matchAll(/<prdList>([\s\S]*?)<\/prdList>/g)].map(m => {
      const b = m[1], a = xmlTag(b, 'brcBgnDtm'), z = xmlTag(b, 'brcEndDtm'), n = xmlTag(b, 'prdNm');
      const lv = Boolean(xmlTag(b, 'brcOnlyYn') === 'Y' || xmlTag(b, 'onAirSlYn') === 'Y' || LIVE_TEXT_RX.test(n));
      return {
        d: `${a.slice(0, 4)}-${a.slice(4, 6)}-${a.slice(6, 8)}`, s: `${a.slice(8, 10)}:${a.slice(10, 12)}`, e: `${z.slice(8, 10)}:${z.slice(10, 12)}`,
        n, p: num(xmlTag(b, 'prdPrc')), sp: num(xmlTag(b, 'salePrc')), pg: xmlTag(b, 'brcPgmNm'),
        c: xmlTag(b, 'prdId') || xmlTag(b, 'prdCd'), lv: lv ? 1 : 0, rp: xmlTag(b, 'mainPrdYn') === 'Y' ? 1 : 0,
      };
    });
    return groupOfficialSlots(rows);
  },
  lotteimall: async (req, d) => {
    const j = await (await req.get(`https://www.lotteimall.com/main/scheduleLive.lotte?bdDate=${ymd(d)}&date=${d}`, { timeout: 20000 })).json();
    const rows = ((j.body && j.body.prod) || []).map((p, idx) => {
      const n = (p.name || '').trim();
      const lv = Boolean(p.live_only_yn === 'Y' || p.onair_only_yn === 'Y' || p.broad_only_yn === 'Y' || LIVE_TEXT_RX.test(`${n} ${p.badge || ''}`));
      return {
        d, s: p.stime || '', e: p.etime || '', n,
        p: num(p.price_orig) || num(p.price_disc), sp: num(p.price_disc), pg: '',
        c: String(p.goods_no || p.goodsNo || ''), lv: lv ? 1 : 0, rp: (p.main_yn === 'Y' || idx === 0) ? 1 : 0,
      };
    });
    return groupOfficialSlots(rows);
  },
  kshop: async (req, d) => {
    const j = await (await req.get(`https://www.kshop.co.kr/display/web/emc/display/broadcast?broadcastType=tv&dateValue=${ymd(d)}`, { timeout: 20000 })).json();
    const at = v => kstOf(Date.parse(String(v || '').replace(/\+0000$/, 'Z')));
    const rows = [];
    for (const x of ((j.data && j.data.tvScheduleList) || [])) {
      const a = at(x.brdBgnDtm), z = at(x.brdClDtm);
      const sd = a.slice(0, 10), s = a.slice(11, 16), e = z.slice(11, 16);
      (x.productList || []).forEach((pr, idx) => {
        const ps = pr.priceSummary || {}, n = (pr.prdNm || x.schdNm || '').trim();
        if (!n) return;
        const lv = Boolean(pr.onAirSlYn === 'Y' || pr.brdOnlyYn === 'Y' || LIVE_TEXT_RX.test(n));
        rows.push({ d: sd, s, e, pg: x.schdNm || '', n, p: ps.ecMktSlPc || 0, sp: ps.ecSlPc || 0, c: String(pr.prdId || ''), lv: lv ? 1 : 0, rp: (pr.dlgPrdYn === 'Y' || idx === 0) ? 1 : 0 });
      });
    }
    return groupOfficialSlots(rows);
  },
};

const hmMin = hm => +hm.slice(0, 2) * 60 + +hm.slice(3, 5);
const span = x => { const a = hmMin(x.s); let z = hmMin(x.e); if (z <= a) z += 1440; return [a, z]; };

const NS_MAIN = {};   // 날짜 → NS 방송 메인 목록 (data/ns-main/<날짜>.json)
const NS_NOW = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace(/\D/g, ''); // KST yyyyMMddHHmm
// 같은 방송을 다시 봤을 때:
//  - 끝난 뒤 본 값은 이전 기록이 있으면 버린다
//  - 방송 중에 본 값이 '전면'이고 이전 기록이 '방송한정'이면 이전 기록 유지 (방송 중 판매종료로 Y가 지워진 경우)
//  - 그 밖에 방송 전에 본 값은 새 값으로 바꾼다 (편성 변경 반영)
const nsMerge = (prev, fresh) => {
  if (!prev) return fresh;
  if (!fresh.pre) return prev;
  if (fresh.air && fresh.r === 'f' && prev.r === 'l') return prev;
  return fresh;
};

const NS_FETCHED = new Set();   // 'ch|날짜' 이번 실행에서 NS 공식 편성표를 받은 것
function recordNsMain(ch, d, rawSlots) {
  if (!rawSlots || !rawSlots.nsRows) return;
  if (ch === 'nsmallplus' && rawSlots.nsPath !== 'shopplus') return;   // Shop+ 편성표가 아닌 응답은 쓰지 않음
  NS_FETCHED.add(`${ch}|${d}`);
  // NS 편성표 하루는 02:00~다음날 02:00이라 다음날 00:00~02:00 방송도 여기서 같이 기록 (날짜별로 나눔)
  for (const os of rawSlots.nsRows) {
    if (!os.nsm.g.length || !/^\d{4}-\d\d-\d\d$/.test(os.d)) continue;
    const pre = os.nsm.z.length === 12 && NS_NOW < os.nsm.z ? 1 : 0;   // 방송이 끝나기 전에 본 값인지
    const row = { ch, d: os.d, s: os.s, e: os.e, pg: os.pg || '', r: os.nsm.r, m: os.nsm.m, g: os.nsm.g, at: nowIso(), pre };
    if (pre && NS_NOW >= os.nsm.a) row.air = 1;               // 방송 중에 본 값
    if (!pre && os.nsm.r === 'f' && os.nsm.off) row.u = 1;  // 끝난 뒤 처음 봤고 방송한정 없음+판매종료 있음 → 확인 불가
    (NS_MAIN[os.d] = NS_MAIN[os.d] || []).push(row);
  }
}
// syncWithOfficial 이 안 받은 날(모레 이후, hsmoa 실패한 날, ns-main 파일이 아직 없는 지난 날)의 NS 공식 편성표를 따로 받는다.
// NS 보드는 hsmoa 없이 이 파일만으로 그린다. 순차 요청, 사이 1초.
async function fillNsMain(req, dates) {
  // 모레 이후는 12시간 안에 받은 파일이 있으면 건너뜀 (편성표 요청 줄이기)
  const fresh12h = d => { const at = Date.parse((readJson(path.join(DATA, 'ns-main', `${d}.json`)) || {}).collectedAt || ''); return at && Date.now() - at < 12 * 3600e3; };
  for (const d of dates) for (const ch of ['nsmall', 'nsmallplus']) {
    if (NS_FETCHED.has(`${ch}|${d}`) || OFFICIAL_DOWN.has(ch)) continue;
    if (d > kst(1) && fresh12h(d)) continue;
    try { recordNsMain(ch, d, await OFFICIAL[ch](req, d)); }
    catch (e) { OFFICIAL_LOG.push(`${d} ${ch} ns-main ${String(e.message).split('\n')[0].slice(0, 80)}`); }
    await sleep(1000);
  }
}

// 메인 상품 할인 정보 (무이자·카드사): 편성표에는 없어서 상품 API를 부른다. 호출을 줄이려고
//  - 화면에 보이는 메인 상품 1개만 (방송한정이 여럿이어도 편성표 순서 첫 상품)
//  - 방송마다 1번만: 시작 12시간 전부터 끝나기 전까지 아직 안 받은 방송만 (받은 값은 pi로 남기고 다시 안 부름)
//  - 같은 상품이 하루 두 번 나와도 이번 실행에서 1번만, 순차 1초 간격, 403/429면 멈춤
// 구성(description)은 ns-goods.mjs가 상품별로 한 번만 받아 두므로 여기서는 부르지 않는다.
const NS_PROMO_LOG = { asked: 0, ok: 0, fail: 0, stopped: false };
const nsShownMain = sl => { const m = new Set((sl.m || []).map(String)); return (sl.g || []).find(x => m.has(String(x.c))) || (sl.g || [])[0]; };
const nsStamp = (d, hm) => d.replace(/-/g, '') + hm.replace(':', '');
async function fetchNsPromo(code) {
  const r = await fetch(`https://mapi.nsmall.com/md/api/v1/product/info/${code}?deviceChnId=INT`, {
    headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1', accept: 'application/json', referer: 'https://m.nsmall.com/' },
    signal: AbortSignal.timeout(15000),
  });
  if (r.status === 403 || r.status === 429) throw Object.assign(new Error('HTTP ' + r.status), { stop: true });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return nsPromoOf(((await r.json()).data || {}).resultData || {});
}
// 상품 API → 방송 할인 내역 pd (값은 NS가 준 그대로, 계산은 최종가 하나만)
//   p 판매가, dc 할인가(자동/모바일 쿠폰 적용 후, NS detailInfo.dcPrice), cp 쿠폰 [{v, max}],
//   card 카드 즉시할인 [{nm, v, max, min, amt(NS realCardVal), end}], lsp 일시불 할인액, sb 추가할인, ac 적립(원 또는 %),
//   ifm 무이자 개월, fc 카드 최대 할인액(NS realCardVal 중 가장 큰 값), fp 최종가 = dc - fc (카드 없으면 dc)
export function nsPromoOf(rd) {
  const d = rd.detailInfo || {}, pr = rd.promotionInfo || {}, out = {};
  const pd = { p: num(d.salePrice), dc: num(d.dcPrice) || num(d.salePrice) };
  const cp = (pr.cpBnftList || []).map(c => ({ v: num(c.bnftVal) <= 100 ? num(c.bnftVal) + '%' : num(c.bnftVal), max: num(c.maxBnftLimit) || 0 })).filter(c => c.v);
  if (cp.length) pd.cp = cp;
  const card = new Map();   // 같은 할인율·한도·최소금액이면 카드사만 묶음
  for (const c of pr.cardBnftList || []) {
    const v = num(c.cardBnftVal); if (!v) continue;
    const x = { v: v <= 100 ? v + '%' : v, max: num(c.maxBnftLimit) || 0, min: num(c.amtStartVal) || 0, amt: num(c.realCardVal) || 0, end: String(c.offerApplyEndDttm || '') };
    const k = JSON.stringify([x.v, x.max, x.min, x.amt, x.end]);
    const nm = String(c.cardBnft || c.cardCoCd || '').replace(/카드$/, '').trim();
    if (!card.has(k)) card.set(k, { nm: [], ...x });
    if (nm && !card.get(k).nm.includes(nm)) card.get(k).nm.push(nm);
  }
  if (card.size) pd.card = [...card.values()].map(c => ({ ...c, nm: c.nm.join('·') }));
  if (num(pr.lspAmt)) pd.lsp = num(pr.lspAmt);
  if (num(pr.sbDcAmt)) pd.sb = num(pr.sbDcAmt);
  if (num(pr.acamtAmt)) pd.ac = num(pr.acamtAmt); else if (num(pr.acamtRto)) pd.ac = num(pr.acamtRto) + '%';
  if (num(pr.iefrInstmMnmnt) > 0) pd.ifm = num(pr.iefrInstmMnmnt);
  pd.fc = Math.max(0, ...(pd.card || []).map(c => c.amt));
  pd.fp = pd.dc - pd.fc;
  out.pd = pd;
  if (pd.ifm) out.ifm = pd.ifm;
  if (pd.card) out.cd = pd.card.map(c => `${c.nm} ${c.v}`.trim()).join(', ');
  const b = String(d.brandNm || '').trim(); if (b) out.b = b;
  return out;
}
async function addNsPromo(slots) {
  const cache = new Map(), soon = new Date(Date.now() + 9 * 3600e3 + 12 * 3600e3).toISOString().slice(0, 16).replace(/\D/g, '');
  for (const sl of slots) {
    if (NS_PROMO_LOG.stopped) return;
    const w = nsShownMain(sl); if (!w) continue;
    const start = nsStamp(sl.d, sl.s), end = sl.e > sl.s ? nsStamp(sl.d, sl.e) : nsStamp(new Date(Date.parse(sl.d + 'T12:00:00Z') + 86400e3).toISOString().slice(0, 10), sl.e);
    if (sl.pi && sl.pi.c === String(w.c)) continue;          // 이미 받음
    if (!(NS_NOW < end && start <= soon)) continue;            // 시작 12시간 전 ~ 끝나기 전만
    let v = cache.get(String(w.c));
    if (!v) {
      NS_PROMO_LOG.asked++;
      try { v = await fetchNsPromo(w.c); cache.set(String(w.c), v); NS_PROMO_LOG.ok++; }
      catch (e) { NS_PROMO_LOG.fail++; if (e.stop) NS_PROMO_LOG.stopped = true; await sleep(1000); continue; }
      await sleep(1000);
    }
    if (v.ifm) w.ifm = v.ifm; else delete w.ifm;
    if (v.cd) w.cd = v.cd;                                     // 없으면 편성표 라벨('5%') 그대로
    if (v.b && !w.b) w.b = v.b;
    sl.pd = v.pd;                                              // 할인 내역 (방송 전 확인용, SCM 아카이브)
    sl.pi = { c: String(w.c), at: nowIso(), ...(NS_NOW >= start ? { air: 1 } : {}) };
  }
}

// data/ns-main/<날짜>.json 쓰기 (이번 실행에서 받은 NS 공식 편성 + 이전 파일)
async function writeNsMainFiles(keep) {
  // NS 방송 메인 판정 (새 파일, 기존 data/<날짜>.json 은 건드리지 않음). 공식 편성을 못 받은 날은 이전 파일 유지.
  const nsDir = path.join(DATA, 'ns-main');
  for (const [d, fresh] of Object.entries(NS_MAIN)) {
    if (!fresh.length || !keep.has(d)) continue;
    fs.mkdirSync(nsDir, { recursive: true });
    // 이전 파일과 합침: 이번에 못 받은 방송(다른 날 편성표의 00:00~02:00 등)은 그대로, 받은 방송은 nsMerge 규칙
    const key = x => `${x.ch}|${x.s}`;
    const byKey = new Map(((readJson(path.join(nsDir, `${d}.json`)) || {}).slots || []).map(x => [key(x), x]));
    // 편성표를 새로 받았는데 거기서 빠진 방송은, 아직 시작 전이면 지움 (편성 취소·시간 변경)
    const got = new Set(fresh.map(key)), prevDay = new Date(Date.parse(d + 'T12:00:00Z') - 86400e3).toISOString().slice(0, 10);
    for (const [k, x] of byKey) {
      const src = x.s < '02:00' ? prevDay : d, start = d.replace(/-/g, '') + x.s.replace(':', '');
      if (!got.has(k) && NS_FETCHED.has(`${x.ch}|${src}`) && NS_NOW < start) byKey.delete(k);
    }
    for (const x of fresh) {
      const prev = byKey.get(key(x)), next = nsMerge(prev, x);
      // 새 편성 값으로 바뀌어도 같은 메인 상품이면 이미 받은 할인 정보를 옮김
      if (next !== prev && prev && prev.pi) {
        const pw = nsShownMain(prev), nw = nsShownMain(next);
        if (pw && nw && String(pw.c) === String(nw.c) && prev.pi.c === String(nw.c)) {
          next.pi = prev.pi; if (prev.pd) next.pd = prev.pd; for (const k of ['ifm', 'cd', 'b']) if (pw[k] != null) nw[k] = pw[k];
        }
      }
      byKey.set(key(x), next);
    }
    const list = [...byKey.values()];
    await addNsPromo(list);
    writeJson(path.join(nsDir, `${d}.json`), {
      date: d, collectedAt: nowIso(), source: 'mapi.nsmall.com display/media/schedule (goods.brdctLimitGoodsYn)',
      rule: "NS 보드는 이 파일만으로 그린다(hsmoa·점수·이름 다듬기 없음). g: 방송의 공식 상품 전부(편성표 순서, y=방송한정, off=판매종료). m: 메인 코드 — r='l': 방송한정(brdctLimitGoodsYn=Y) 상품 전부, r='f': 방송한정이 없어 전면 상품 1개. pre=1: 방송이 끝나기 전에 본 값(끝난 뒤 값으로 덮어쓰지 않음). u=1: 끝난 뒤에야 처음 봤고 판매종료 상품이 있어 방송한정이 지워졌을 수 있음(확인 불가)",
      slots: list.sort((a, b) => (a.ch + a.s).localeCompare(b.ch + b.s)),
    });
  }
  if (fs.existsSync(nsDir)) for (const f of fs.readdirSync(nsDir)) {
    const m = f.match(/^(\d{4}-\d{2}-\d{2})\.json$/);
    if (m && !keep.has(m[1])) fs.unlinkSync(path.join(nsDir, f));
  }
}

async function syncWithOfficial(req, d, items) {
  const added = [];
  for (const [ch, fetchOfficial] of Object.entries(OFFICIAL)) {
    let slots = null, rawSlots = null;
    for (let attempt = 1; attempt <= 3 && !slots && !OFFICIAL_DOWN.has(ch); attempt++) {
      try { rawSlots = await fetchOfficial(req, d); slots = rawSlots.filter(x => x.d === d && /^\d\d:\d\d$/.test(x.s) && /^\d\d:\d\d$/.test(x.e)); }
      catch (e) { OFFICIAL_LOG.push(`${d} ${ch} try${attempt} ${String(e.message).split('\n')[0].slice(0, 80)}`); await new Promise(r => setTimeout(r, 4000 * attempt)); }
    }
    const chItems = items.filter(i => i.ch === ch);
    const mine = chItems.map(i => ({ item: i, sp: span(i) }));
    if (ch === 'nsmall' || ch === 'nsmallplus') recordNsMain(ch, d, rawSlots);

    if (!slots) {
      OFFICIAL_DOWN.add(ch);
      const prevFile = path.join(DATA, `${TC.includes(ch) ? 't-' : ''}${d}.json`);
      const prev = ((readJson(prevFile) || {}).items || []).filter(i => i.ch === ch && i.src === 'o');
      const kept = prev.filter(o => { const [a, z] = span(o); return !mine.some(({ sp: [b, y] }) => Math.min(z, y) - Math.max(a, b) >= 5); });
      added.push(...kept);
      OFFICIAL_LOG.push(`${d} ${ch} unreachable, kept ${kept.length}`);
      continue;
    }

    let nAdded = 0, nEnriched = 0;
    for (const os of slots) {
      const [a, z] = span(os);
      const matched = mine.find(({ sp: [b, y] }) => Math.abs(a - b) <= 5 || Math.min(z, y) - Math.max(a, b) >= 15);

      if (!matched) {
        const p0 = os.prods[0] || { n: os.pg || '방송', b: '', p: 0, sp: 0, c: '', lv: 0, rp: 1, rc: 0 };
        const restOps = os.prods.slice(1).map(p => ({
          n: p.n, p: p.p || p.sp || 0, sp: p.sp || p.p || 0, cp: 0, mx: 0,
          rb: `${d}T${os.s}`, src: 'o',
          ...(p.b ? { b: p.b } : {}), ...(p.c ? { c: p.c } : {}),
          ...(p.lv ? { lv: 1 } : {}), ...(p.rc ? { rc: p.rc } : {}),
        }));
        added.push({
          ch, d, s: os.s, e: os.e, n: p0.n, b: p0.b || '', c1: '', c2: '', c3: '',
          p: p0.p || p0.sp || 0, sp: p0.sp || p0.p || 0,
          mx: 0, dr: 0, cp: 0, cpw: '', lp: 0, cd: '', ifm: 0, pg: os.pg || '',
          u: mallUrlFor(ch, p0.c), lo: 0, op: restOps, opn: restOps.length, src: 'o',
          ...(p0.c ? { c: p0.c } : {}), ...(p0.lv ? { lv: 1 } : {}), ...(p0.rc ? { rc: p0.rc } : {}),
        });
        nAdded++;
        continue;
      }

      const target = matched.item;
      const targetCode = extractCodeFromUrl(target.u, target.c);
      if (targetCode && !target.c) target.c = targetCode;
      target.op = target.op || [];

      for (const op of os.prods) {
        const opKey = NORM_KEY(op.n);
        const sameAsMain = (op.c && target.c && op.c === target.c) || (opKey && opKey === NORM_KEY(target.n));
        if (sameAsMain) {
          if (op.c && !target.c) target.c = op.c;
          if (op.b && !target.b) target.b = op.b;
          if (op.lv) target.lv = 1;
          if (op.rc && (!target.rc || op.rc > target.rc)) target.rc = op.rc;
          continue;
        }
        const existingOp = target.op.find(x => (op.c && x.c && op.c === x.c) || (opKey && NORM_KEY(x.n) === opKey));
        if (existingOp) {
          if (op.c && !existingOp.c) existingOp.c = op.c;
          if (op.b && !existingOp.b) existingOp.b = op.b;
          if (op.lv) existingOp.lv = 1;
          if (op.rc && (!existingOp.rc || op.rc > existingOp.rc)) existingOp.rc = op.rc;
          existingOp.rb = `${target.d}T${target.s}`;
          existingOp.src = 'o';
        } else if (target.op.length < 25) {
          target.op.push({
            n: op.n, p: op.p || op.sp || 0, sp: op.sp || op.p || 0, cp: 0, mx: 0,
            rb: `${target.d}T${target.s}`, src: 'o',
            ...(op.b ? { b: op.b } : {}), ...(op.c ? { c: op.c } : {}),
            ...(op.lv ? { lv: 1 } : {}), ...(op.rc ? { rc: op.rc } : {}),
          });
        }
      }
      nEnriched++;
    }
    OFFICIAL_LOG.push(`${d} ${ch} slots ${slots.length} added ${nAdded} enriched ${nEnriched}`);
  }
  return added;
}

// Broadcast EPG from Daum search's weekly channel schedule
const DAUM_Q = {KBS1: 'KBS1', KBS2: 'KBS2', MBC: 'MBC', SBS: 'SBS', EBS: 'EBS1', JTBC: 'JTBC', MBN: 'MBN', '채널A': '채널A', 'TV조선': 'TV조선', ENA: 'ENA', tvN: 'tvN', '연합뉴스TV': '연합뉴스TV', YTN: 'YTN'};
const decodeHtml = t => t.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ');
async function daumChannel(name, year) {
  const url = 'https://search.daum.net/search?w=tot&q=' + encodeURIComponent(DAUM_Q[name] + ' 편성표');
  const r = await fetch(url, {headers: {'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36', 'Accept-Language': 'ko-KR,ko;q=0.9'}, signal: AbortSignal.timeout(30000)});
  const t = await r.text();
  const days = {};
  for (const m of t.matchAll(/id="channelTitle(\d+)"[^>]*>\s*<span class="date">(\d{1,2})\.(\d{1,2})<\/span>/g)) {
    let y = year; const mo = +m[2];
    const nowMo = +kst(0).slice(5, 7);
    if (nowMo === 12 && mo === 1) y = year + 1; else if (nowMo === 1 && mo === 12) y = year - 1;
    days[m[1]] = `${y}-${String(mo).padStart(2, '0')}-${String(+m[3]).padStart(2, '0')}`;
  }
  const out = {};
  for (const m of t.matchAll(/<td id="channelBody(\d+)_(\d+)"[^>]*>([\s\S]*?)<\/td>/g)) {
    const hh = String(+m[1]).padStart(2, '0'); const d = days[m[2]]; if (!d) continue;
    for (const e of m[3].matchAll(/<dt class="tit">\s*(\d+)\s*<\/dt>\s*<dd class="cont">([\s\S]*?)<\/dd>/g)) {
      const title = decodeHtml(e[2].replace(/<span class="img_tv[^"]*">[\s\S]*?<\/span>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
      if (!title) continue;
      const flag = /ico_live/.test(e[2]) ? '생' : /ico_re\b|ico_re"/.test(e[2]) ? '재' : '';
      (out[d] = out[d] || []).push([hh + ':' + String(+e[1]).padStart(2, '0'), title, flag]);
    }
  }
  for (const d in out) out[d].sort((a, b) => a[0].localeCompare(b[0]));
  return out;
}

const EPG_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36';
const getText = async url => {
  const r = await fetch(url, {headers: {'User-Agent': EPG_UA, 'Accept-Language': 'ko-KR,ko;q=0.9'}, signal: AbortSignal.timeout(25000)});
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.text();
};
const pad2 = n => String(+n).padStart(2, '0');
const yearFor = (year, mo) => { const nowMo = +kst(0).slice(5, 7); return nowMo === 12 && mo === 1 ? year + 1 : nowMo === 1 && mo === 12 ? year - 1 : year; };
const cleanTitle = t => decodeHtml(t.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());

export function parseNaver(t, year) {
  const i = t.indexOf('_date_list'); if (i < 0) return {};
  const seg = t.slice(i, i + 900000);
  const cols = {};
  for (const m of seg.matchAll(/<li class="col(\d+)[^"]*">\s*<a[^>]*>\s*(\d{1,2})\.(\d{1,2})\./g)) if (!cols[m[1]]) cols[m[1]] = `${yearFor(year, +m[2])}-${pad2(m[2])}-${pad2(m[3])}`;
  const out = {};
  for (const block of seg.split(/<li class="item[^"]*">/).slice(1)) {
    const h = (block.match(/<div class="time_box[^"]*">\s*<span>(\d{1,2})시/) || [])[1]; if (h == null) continue;
    for (const p of block.split('<div class="ind_program col').slice(1)) {
      const d = cols[(p.match(/^(\d+)/) || [])[1]]; if (!d) continue;
      for (const m of p.matchAll(/<div class="time_min">\s*(\d{1,2})[\s\S]*?class="pr_title"[^>]*>([\s\S]*?)<\/(?:a|span|strong|div)>/g)) {
        const title = cleanTitle(m[2]).replace(/\((\d+)회\)$/, ' $1회'); if (title) (out[d] = out[d] || []).push([pad2(h) + ':' + pad2(m[1]), title, '']);
      }
    }
  }
  for (const d in out) out[d].sort((a, b) => a[0].localeCompare(b[0]));
  return out;
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
let naverPage = null;
async function naverChannel(name, year) {
  const url = 'https://search.naver.com/search.naver?where=nexearch&query=' + encodeURIComponent(DAUM_Q[name] + ' 편성표');
  try {
    const r = await fetch(url, {headers: {'User-Agent': EPG_UA, 'Accept-Language': 'ko-KR,ko;q=0.9', 'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'Referer': 'https://www.naver.com/'}, signal: AbortSignal.timeout(25000)});
    if (r.ok) { const out = parseNaver(await r.text(), year); if (Object.keys(out).length) return out; }
    else EPG_LOG.push('naver ' + name + ' HTTP ' + r.status + ' → browser');
  } catch (e) { EPG_LOG.push('naver ' + name + ' ' + String(e).slice(0, 80) + ' → browser'); }
  if (!naverPage) { const b = await chromium.launch(); naverPage = await (await b.newContext({locale: 'ko-KR', timezoneId: 'Asia/Seoul', userAgent: EPG_UA})).newPage(); naverPage._browser = b; }
  await naverPage.goto(url, {waitUntil: 'domcontentloaded', timeout: 30000});
  await naverPage.waitForTimeout(1500);
  return parseNaver(await naverPage.content(), year);
}

export const OFFICIAL_PARSE = {
  kbs: t => JSON.parse(t).flatMap(x => x.schedules || []).map(s => [String(s.program_planned_start_time).replace(/^(\d\d)(\d\d).*/, '$1:$2'), (s.programming_table_title || s.program_title || '').trim(), '']),
  mbc: t => JSON.parse(t.slice(t.indexOf('(') + 1, t.lastIndexOf(')'))).map(x => [x.StartTime.slice(0, 2) + ':' + x.StartTime.slice(2, 4), (x.Title || '').trim(), '']),
  jtbc: t => [...t.matchAll(/class="time_v">\s*(\d{1,2}:\d{2})[\s\S]*?<strong class="title">([\s\S]*?)<\/strong>/g)].map(m => [m[1].padStart(5, '0'), cleanTitle(m[2]), '']),
  tvn: (t, d) => {
    const list = ((JSON.parse(t).result || {}).data || {}).schePgmList || [];
    const rows = []; let prev = -1;
    for (const x of list.filter(x => x.scheDt === d.replace(/-/g, '') && /tvN$/.test(x.chnNm || 'tvN'))) {
      let [h, m] = (x.bdStrTtm || '').split(':').map(Number); if (isNaN(h)) continue;
      if (h * 60 + m < prev - 600) h += 24; prev = h * 60 + m;
      rows.push([pad2(h) + ':' + pad2(m), (x.pgmEpinoNm || x.pgmNm || '').trim(), '']);
    }
    return rows;
  },
  sbs: t => JSON.parse(t).map(s => [s.start_time, (s.title || '').trim(), '']),
  mbn: (t, d) => [...t.matchAll(/<program>([\s\S]*?)<\/program>/g)].map(m => {
    const g = k => ((m[1].match(new RegExp(`<${k}>(?:<!\\[CDATA\\[)?([\\s\\S]*?)(?:\\]\\]>)?</${k}>`)) || [])[1] || '').trim();
    const ep = g('bcast_episode');
    return g('air_date') === d ? [g('start_time'), decodeHtml(g('program_title')) + (ep ? ` ${ep}회` : ''), ''] : null;
  }).filter(Boolean),
  ytn: t => [...t.matchAll(/<div class="time">\s*(\d{1,2}:\d{2})\s*<\/div>[\s\S]*?<span class="title">([\s\S]*?)<\/span>/g)].map(m => [m[1].padStart(5, '0'), cleanTitle(m[2]), '']),
};
const OFFICIAL_EPG = {
  MBC: d => getText(`https://control.imbc.com/Schedule/TV?callback=cb&sDate=${ymd(d)}&sType=ALL`).then(OFFICIAL_PARSE.mbc),
  JTBC: d => getText(`https://jtbc.co.kr/schedule/jtbc/${ymd(d)}`).then(OFFICIAL_PARSE.jtbc),
  tvN: (() => { let week = null; return d => (week = week || getText('https://poc-cf-api.cjenm.com/apis/v1/tmplModul/13865?removeCacheYn=N')).then(t => OFFICIAL_PARSE.tvn(t, d)); })(),
  KBS1: d => getText(`https://static.api.kbs.co.kr/mediafactory/v1/schedule/weekly?rtype=json&local_station_code=00&channel_code=11&program_planned_date_from=${ymd(d)}&program_planned_date_to=${ymd(d)}`).then(OFFICIAL_PARSE.kbs),
  KBS2: d => getText(`https://static.api.kbs.co.kr/mediafactory/v1/schedule/weekly?rtype=json&local_station_code=00&channel_code=12&program_planned_date_from=${ymd(d)}&program_planned_date_to=${ymd(d)}`).then(OFFICIAL_PARSE.kbs),
  SBS: d => getText(`https://static.cloud.sbs.co.kr/schedule/${d.replace(/-/g, '/')}/SBS.json`).then(OFFICIAL_PARSE.sbs),
  MBN: d => getText(`https://www.mbn.co.kr/xml/scheduleXML.mbn?date=${d.replace(/-/g, '/')}`).then(t => OFFICIAL_PARSE.mbn(t, d)),
  YTN: d => getText(`https://m.ytn.co.kr/schedule.php?date=${d}`).then(OFFICIAL_PARSE.ytn),
};

const BROADCAST_DAY = new Set(['KBS1', 'KBS2', 'SBS', 'MBC', 'MBN', 'tvN']);
const officialCache = {};
const officialRaw = (name, d) => (officialCache[name + d] = officialCache[name + d] || OFFICIAL_EPG[name](d));
async function officialDay(name, d) {
  if (!BROADCAST_DAY.has(name)) return officialRaw(name, d);
  const [today, before] = await Promise.all([officialRaw(name, d), officialRaw(name, prevDay(d)).catch(() => [])]);
  const early = before.filter(r => +r[0].slice(0, 2) >= 24).map(r => [pad2(+r[0].slice(0, 2) - 24) + r[0].slice(2), r[1], r[2]]);
  return [...early, ...today.filter(r => +r[0].slice(0, 2) < 24)];
}
const sameStarts = (a, b) => a.length === b.length && a.every((r, i) => r[0] === b[i][0]);
const oddness = rows => rows.reduce((n, r, i) => n + (i && toMinutes(r[0]) - toMinutes(rows[i - 1][0]) <= 10 ? 1 : 0), 0);
const toMinutes = hm => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
const cleanRows = rows => rows.map(r => [r[0], String(r[1] || '').replace(/\s+/g, ' ').trim(), r[2] || '']).filter(r => /^\d\d:\d\d$/.test(r[0]) && +r[0].slice(0, 2) < 24 && r[1]).sort((a, b) => a[0].localeCompare(b[0]));
const EPG_CHECK = {};
const EPG_SOURCE = 'search.daum.net + search.naver.com cross-checked; broadcaster schedule where they differ';

async function epgDays(days) {
  const year = +kst(0).slice(0, 4);
  const daum = {}, naver = {};
  const grab = async (store, fn, name, tag) => {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try { store[name] = await fn(name, year); return; }
      catch (e) { EPG_LOG.push(tag + ' ' + name + ' ' + attempt + ' ' + String(e).slice(0, 120)); }
    }
  };
  await Promise.all(EPG_CH.map(([, name]) => grab(daum, daumChannel, name, 'daum')));
  for (const [, name] of EPG_CH) { await grab(naver, naverChannel, name, 'naver'); await sleep(1200); }
  if (naverPage) await naverPage._browser.close().catch(() => {});
  const official = async (name, d) => {
    if (!OFFICIAL_EPG[name]) return null;
    try { const rows = cleanRows(await officialDay(name, d)); return rows.length >= 5 ? rows : null; }
    catch (e) { EPG_LOG.push('official ' + name + ' ' + d + ' ' + String(e).slice(0, 100)); return null; }
  };
  const out = {};
  for (const d of days) {
    const ch = [], check = EPG_CHECK[d] = {};
    for (const [no, name, grp] of EPG_CH) {
      const a = cleanRows((daum[name] && daum[name][d]) || []), b = cleanRows((naver[name] && naver[name][d]) || []);
      let items = a, how;
      if (!a.length && !b.length) how = 'none';
      else if (!b.length) {
        const off = await official(name, d);
        if (!off) how = 'daum only';
        else if (sameStarts(a, off)) how = 'same as official';
        else { items = off; how = 'differ → official'; }
      }
      else if (!a.length) { items = b; how = 'naver only'; }
      else if (sameStarts(a, b)) how = 'same';
      else {
        const off = await official(name, d);
        if (off) { items = off; how = 'differ → official'; }
        else {
          const pickDaum = oddness(a) < oddness(b);
          items = pickDaum ? a : b; how = 'differ → ' + (pickDaum ? 'daum' : 'naver');
        }
      }
      if (how.startsWith('differ') && b.length) {
        const A = new Set(a.map(r => r[0])), B = new Set(b.map(r => r[0]));
        how += ` [D ${a.filter(r => !B.has(r[0])).slice(0, 4).map(r => r[0] + ' ' + r[1].slice(0, 10)).join(', ')} | N ${b.filter(r => !A.has(r[0])).slice(0, 4).map(r => r[0] + ' ' + r[1].slice(0, 10)).join(', ')} | ${a.length}/${b.length}]`;
      }
      check[name] = how;
      if (items !== a && a.length) { const flag = new Map(a.filter(x => x[2]).map(x => [x[0], x[2]])); items = items.map(x => x[2] || !flag.has(x[0]) ? x : [x[0], x[1], flag.get(x[0])]); }
      ch.push({no, name, grp, items});
    }
    const n = ch.reduce((s, c) => s + c.items.length, 0);
    const differ = Object.entries(check).filter(([, v]) => v.startsWith('differ')).map(([k, v]) => k + ':' + v.slice(9));
    EPG_LOG.push(d + ' programs ' + n + (differ.length ? ' | differ ' + differ.join(' ') : ''));
    if (n >= MIN_EPG) out[d] = ch;
  }
  return out;
}

const EP_CH = ['JTBC', 'MBN', 'TV조선', '채널A'];
const EP_FILE = () => path.join(DATA, 'episodes.json');
const EP_LOG = [];
const pageText = t => decodeHtml(t.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replace(/<[^>]+>/g, ' ').replace(/&#\d+;/g, ' ')).replace(/\s+/g, ' ');
export function parseDaumEpisode(html, ep) {
  const tx = pageText(html);
  if (/이전 회차 (?:다음 회차 )?줄거리 정보 준비 중/.test(tx)) {
    const m = tx.match(/줄거리 정보 준비 중입니다 더보기 방영일 (\d{4})\.(\d\d)\.(\d\d)\.\S* 회차 (\d+)회/);
    return m && +m[4] === ep ? {pending: true, air: `${m[1]}-${m[2]}-${m[3]}`} : null;
  }
  const m = tx.match(/이전 회차 (?:다음 회차 )?([\s\S]{5,2000}?) 더보기 방영일 (\d{4})\.(\d\d)\.(\d\d)\.\S* 회차 (\d+)회((?: 시청률 [\d.]+%)?)(?: 게스트 (.+?) (?:이전 컨텐츠보기|회차 더보기|다음 컨텐츠보기))?/);
  if (!m || +m[5] !== ep) return null;
  const tit = pageText((html.match(/<strong class="tit_story">([\s\S]*?)<\/strong>/) || [])[1] || '').trim();
  const full = m[1].trim();
  if (NO_INFO.test(full)) return {none: true, air: `${m[2]}-${m[3]}-${m[4]}`};
  return {line: oneLine(tit || full), air: `${m[2]}-${m[3]}-${m[4]}`, guest: (m[7] || '').trim().slice(0, 60), full: full.slice(0, 400)};
}
const NO_INFO = /회차\s*정보가 없습니다|줄거리 정보 준비 중/;
function oneLine(t) {
  t = t.replace(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF\uFE0F]/gu, '').replace(/#\S+/g, ' ').replace(/^[\s\-■□▶▷●○◆◇★☆※·•>]+/, '').replace(/\s+/g, ' ').trim();
  const parts = t.split(/(?<=[.!?…])\s+/).filter(Boolean);
  let line = parts[0] || '';
  if (line.length < 12 && parts[1]) line += ' ' + parts[1];
  return line.length > 70 ? line.slice(0, 68).replace(/\s\S*$/, '') + '…' : line;
}
async function episodeNotes(epg, days) {
  const store = readJson(EP_FILE()) || {};
  for (const v of Object.values(store)) if (v.line) { if (NO_INFO.test(v.line)) { delete v.line; v.none = true; } else v.line = oneLine(v.line); }
  const want = [];
  for (const d of days.filter(near)) for (const c of epg[d] || []) {
    if (!EP_CH.includes(c.name)) continue;
    for (const [s, t] of c.items) {
      const m = t.match(/^(.*\S)\s+(\d+)회$/); if (!m || /뉴스|news/i.test(t)) continue;
      const key = c.name + '|' + t, have = store[key];
      if (have && !have.pending) continue;
      if (have && have.pending && have.tried === nowIso().slice(0, 13)) continue;
      if (!want.some(w => w.key === key)) want.push({key, ch: c.name, title: m[1], ep: +m[2]});
    }
  }
  let found = 0;
  for (const w of want.slice(0, 120)) {
    try {
      const html = await getText('https://search.daum.net/search?w=tot&q=' + encodeURIComponent(`${w.ch} ${w.title} ${w.ep}회`));
      const note = parseDaumEpisode(html, w.ep);
      if (note) { store[w.key] = {...note, at: nowIso().slice(0, 10), tried: nowIso().slice(0, 13)}; if (!note.pending) found++; }
      else store[w.key] = {pending: true, none: true, tried: nowIso().slice(0, 13)};
    } catch (e) { EP_LOG.push(w.key + ' ' + String(e).slice(0, 80)); }
    await sleep(1200);
  }
  const cut = kst(-60);
  for (const [k, v] of Object.entries(store)) if ((v.at || v.tried || '').slice(0, 10) < cut) delete store[k];
  writeJson(EP_FILE(), store);
  EP_LOG.push(`asked ${Math.min(want.length, 120)}, found ${found}, stored ${Object.keys(store).length}`);
}

async function main() {
  fs.mkdirSync(DATA, { recursive: true });
  const days = Array.from({ length: (MODE === 'light' ? 1 : AHEAD) + 1 }, (_, i) => kst(i));
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ locale: 'ko-KR', timezoneId: 'Asia/Seoul', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0 Safari/537.36' });
  const page = await ctx.newPage();
  const summary = { at: nowIso(), mode: MODE, days: {}, hsLog: HS_LOG, epgLog: EPG_LOG, epgCheck: EPG_CHECK, epLog: EP_LOG, officialLog: OFFICIAL_LOG };

  const hbhPromise = fetchHbhSlotHints();
  const hs = {};
  for (const d of days) hs[d] = await hsmoaDay(page, d);
  for (const d of days) if (near(d) && hs[d].filter(i => TV.includes(i.ch)).length >= minTvFor(d)) hs[d] = hs[d].concat(await syncWithOfficial(ctx.request, d, hs[d]));
  // NS 공식 편성(data/ns-main): 수집하는 날 전부 + 파일이 아직 없는 지난 날(최근 것부터 한 번에 14일까지)
  try {
    const nsPast = [...new Set(fs.readdirSync(DATA).map(f => (f.match(/^(\d{4}-\d{2}-\d{2})\.json$/) || [])[1]).filter(Boolean))]
      .filter(d => d < days[0] && !fs.existsSync(path.join(DATA, 'ns-main', `${d}.json`))).sort().reverse().slice(0, 14);
    await fillNsMain(ctx.request, [...days, ...nsPast]);
  } catch (e) { OFFICIAL_LOG.push('ns-main fill ' + String(e).slice(0, 120)); }
  await browser.close();

  const hbhHints = await hbhPromise;
  summary.hbhHints = hbhHints.size;

  const epg = MODE === 'light' ? {} : await epgDays(days);
  if (MODE !== 'light') try { await episodeNotes(epg, days); } catch (e) { EP_LOG.push('episode notes failed ' + String(e).slice(0, 120)); }

  const nowKst = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16);
  // 기방송 슬롯 라인업 보존: 이전 스냅샷의 rb 정보를 유지하되 새로 수집된 세일·다구성 후보도 누락 없이 전체 병합
  const keepAiredLineup = (list, prev) => {
    if (!prev || !Array.isArray(prev.items)) return;
    const byExact = new Map();
    const bySlot = new Map();
    for (const oldIt of prev.items) {
      byExact.set(`${oldIt.ch}|${oldIt.s}|${oldIt.n}`, oldIt);
      if (oldIt.on) byExact.set(`${oldIt.ch}|${oldIt.s}|${oldIt.on}`, oldIt);
      if (!bySlot.has(`${oldIt.ch}|${oldIt.s}`)) bySlot.set(`${oldIt.ch}|${oldIt.s}`, oldIt);
    }

    for (const i of list) {
      if (`${i.d}T${i.s}` > nowKst) continue;
      const o = byExact.get(`${i.ch}|${i.s}|${i.n}`) || bySlot.get(`${i.ch}|${i.s}`);
      if (!o) continue;
      if (o.on && !i.on) i.on = o.on;

      const prevCandidates = [
        { n: o.n, b: o.b || '', p: o.p || 0, sp: o.sp || 0, cp: o.cp || 0, mx: o.mx || 0, rb: `${o.d}T${o.s}`, ...(o.c ? { c: o.c } : {}), ...(o.lv ? { lv: 1 } : {}), ...(o.rc ? { rc: o.rc } : {}) },
        ...(o.op || []),
      ];
      const mergedOps = [...(i.op || [])];

      for (const po of prevCandidates) {
        if (!po || !po.n) continue;
        const pk = NORM_KEY(po.n);
        if (pk === NORM_KEY(i.n) || (po.c && i.c && po.c === i.c)) {
          if (po.c && !i.c) i.c = po.c;
          if (po.lv) i.lv = 1;
          if (po.rc && (!i.rc || po.rc > i.rc)) i.rc = po.rc;
          continue;
        }
        const ex = mergedOps.find(m => (po.c && m.c && po.c === m.c) || NORM_KEY(m.n) === pk);
        if (ex) {
          if (po.rb === `${i.d}T${i.s}`) ex.rb = po.rb;
          if (po.c && !ex.c) ex.c = po.c;
          if (po.lv) ex.lv = 1;
          if (po.rc && (!ex.rc || po.rc > ex.rc)) ex.rc = po.rc;
          if (po.demoted) ex.demoted = 1;
        } else if (mergedOps.length < 25) {
          mergedOps.push(po);
        }
      }
      i.op = mergedOps;
      i.opn = Math.max(o.opn || 0, i.opn || 0, mergedOps.length);
    }
  };

  const writtenFiles = new Set();
  for (const d of days) {
    const items = hs[d].sort((a, b) => (a.s + a.ch).localeCompare(b.s + b.ch));
    const tv = items.filter(i => TV.includes(i.ch));
    const tc = items.filter(i => TC.includes(i.ch));
    const tvFile = path.join(DATA, `${d}.json`), tcFile = path.join(DATA, `t-${d}.json`);
    const prevTv = readJson(tvFile), prevTc = readJson(tcFile);

    keepAiredLineup(tv, prevTv);
    keepAiredLineup(tc, prevTc);
    applyBroadcastMain(tv, hbhHints);
    applyBroadcastMain(tc, hbhHints);

    const res = {
      tv: tv.length, tc: tc.length, epg: !!epg[d],
      tvMainPromoted: tv.filter(i => i.mrs).length,
      tcMainPromoted: tc.filter(i => i.mrs).length,
    };

    const enough = (n, min, prev) => near(d) ? n >= min : n >= MIN_FUTURE && (!prev || n >= 0.7 * (prev.items || []).length);
    if (enough(tv.length, MIN_TV, prevTv)) {
      const doc = capSize({ date: d, collectedAt: nowIso(), source: 'hsmoa.com + official live-code enriched (nsmall, cjmall, immall, lotteimall)', items: tv }, 200000);
      if (epg[d]) { doc.epg = epg[d]; doc.epgSource = EPG_SOURCE; doc.epgAt = nowIso(); }
      else if (prevTv && prevTv.epg) { doc.epg = prevTv.epg; doc.epgSource = prevTv.epgSource; doc.epgAt = prevTv.epgAt; }
      writeJson(tvFile, doc); res.tvSaved = true; writtenFiles.add(`${d}.json`);
    } else if (prevTv && epg[d]) {
      prevTv.epg = epg[d]; prevTv.epgSource = EPG_SOURCE; prevTv.epgAt = nowIso(); writeJson(tvFile, prevTv);
    }
    if (enough(tc.length, MIN_TC, prevTc)) {
      writeJson(tcFile, capSize({ date: d, collectedAt: nowIso(), source: 'hsmoa.com + official live-code enriched (nsmallplus, kshop)', set: 'tcommerce', items: tc }, 220000));
      res.tcSaved = true; writtenFiles.add(`t-${d}.json`);
    }
    summary.days[d] = res;
  }

  const files = fs.readdirSync(DATA);
  const dates = [...new Set(files.map(f => (f.match(/^(\d{4}-\d{2}-\d{2})\.json$/) || [])[1]).filter(Boolean))].sort().reverse();
  const keep = new Set(dates.slice(0, KEEP_DAYS));
  for (const f of files) {
    const m = f.match(/^(?:t-)?(\d{4}-\d{2}-\d{2})\.json$/);
    if (m && !keep.has(m[1])) fs.unlinkSync(path.join(DATA, f));
  }

  try { await writeNsMainFiles(keep); } catch (e) { OFFICIAL_LOG.push('ns-main write ' + String(e).slice(0, 120)); }
  summary.nsPromo = NS_PROMO_LOG;

  // 기존 저장된 과거 날짜 JSON들도 새 메인 판별 규칙으로 업그레이드 후 tidy-name 실행
  summary.backfill = upgradeExistingDataFiles(DATA, keep, writtenFiles, hbhHints);

  try { const { tidyData } = await import('./tidy-name.mjs'); summary.tidy = tidyData(DATA); }
  catch (e) { summary.tidy = { error: String(e).slice(0, 200) }; log('tidy failed', e); }
  const tdates = fs.readdirSync(DATA).map(f => (f.match(/^t-(\d{4}-\d{2}-\d{2})\.json$/) || [])[1]).filter(Boolean).sort().reverse();
  writeJson(path.join(DATA, 'index.json'), { dates: [...keep].sort().reverse(), tdates, updatedAt: nowIso(), last: summary });
  log('summary', JSON.stringify(summary));
  const ok = Object.values(summary.days).some(r => r.tvSaved);
  if (!ok) { console.error('No TV data saved this run'); process.exitCode = 1; }
}

main().catch(e => { console.error(e); process.exit(1); });