// 상품명 정리 — 홈쇼핑모아 상품명은 채널마다 쓰는 방식이 달라서(브랜드 위치, [홍보문구], ★표시★, 채널 기호, 카드할인 문구 …)
// 화면에 '브랜드 상품명 구성 (성별·크기)' 한 가지 모양으로 보이도록 정리한 값을 **새 항목으로 덧붙인다.**
// 원문 n, 브랜드 칸 b 등 기존 항목은 하나도 바꾸지 않는다.
//
//   tn  정리된 상품명 (원문과 다를 때만)        예) "에스카다 캐시미어 니트 3종 (여성)"
//   tb  브랜드 = tn(없으면 n) 맨 앞 글자들 (굵게 표시용)   예) "에스카다"
//   tt  홍보 꼬리표 ['단독', '30% 세일', '무이자 10개월', …]
//   ts  시즌 '26FW' / '26SS' / '26신상'
//   tr  기준가 '런칭가 199,000원'
//   op[].tn            함께 등록된 상품도 정리 (용량 때문에 tn만)
//   (문서 맨 위) tidy  정리 규칙 버전 — 규칙을 고치면 TIDY_VERSION을 올리면 지난 날짜도 다음 수집 때 다시 정리됨
//
// 브랜드 사전 = 그날 편성의 브랜드 칸(b)·맨 앞 [브랜드] + data/ 전체에서 브랜드 칸에 2번 이상 나온 브랜드
//             + scripts/brand-alias.json (영문 표기 → 한글 브랜드, 손으로 관리)
//
// 따로 실행:  node scripts/tidy-name.mjs data            → data/ 전체 정리 (규칙 버전이 다른 파일만)
//            node scripts/tidy-name.mjs data --check    → 파일은 그대로, 정리 결과 예시만 출력
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const TIDY_VERSION = 1;
const TIDY_ALIAS = (() => {
  try { return JSON.parse(fs.readFileSync(new URL('./brand-alias.json', import.meta.url), 'utf8')).alias || {}; } catch { return {}; }
})();
const T_STOP = /^(유기농|국내산|국산|수입|햇|프리미엄|명품|정품|특대|대용량|신상|최신상|new|국내|제주|무농약|친환경|냉동|냉장|순금|24k|오리지널|스페셜|클래식|베이직|럭셔리|여성|남성|공식|본사|한우|한돈|구독|렌탈|기획|선물|세트|더블|싱글|퀸|킹|슈퍼킹|수퍼킹|슈퍼싱글|수퍼싱글|라지킹|킹사이즈|퀸사이즈)$/i;
export const tkey = s => String(s || '').toLowerCase().replace(/[\s·.\-_'’&]+/g, '');
const T_MARK = /^(KT|B|O|T|m|M|재|일|온플|OneTV|One|TV|채널\s*\d|[A-D]|\d|무|주|LIVE)$/;
const T_SIZE = {SS: '슈퍼싱글', S: '싱글', Q: '퀸', K: '킹', SK: '슈퍼킹', LK: '라지킹', KK: '킹', MS: '싱글'};
const BED = /침구|이불|베딩|매트|패드|침대|블랭킷|토퍼|차렵|요\b|커버|베개|소파/;
const T_CARD = /카드|일시불/;
const T_REF = /(런칭|론칭|최초|상시|정상|기존|백화점|판매|단일)\s*(가|가격)\s*[:：]?\s*[\d,]+|[\d,]{5,}\s*원?\s*(~|부터)|[\d]+만\s*[\d]*천?\s*원\s*부터/;
const T_SEASON = /^(?:(\d{2})\s*(?:년\s*)?(F\s*\/?\s*W|S\s*\/?\s*S|A\s*\/?\s*W|WINTER|Winter|SUMMER|Summer|신상)(?:\s*(?:최신상|신상))?|최신상|신상|NEW|New)$/;
const T_GENDER = /^(여성|남성|여|남|여성용|남성용)$/;
const T_PROMO = /방송|생방|단독|유일|최초|첫\s*방|런칭|론칭|세일|SALE|할인|인하|%|프로\b|최다|역대|최대|레전드|1등|특가|반값|무이자|미리주문|쿠폰|상담|렌탈|사은|상품권|체험|무체|증정|경품|혜택|한정|마지막|단\s*한\s*번|특집|PICK|pick|픽!?$|정품|공식|본사|직수입|찬스|이\s*가격|대란|주문|구성|패키지|기획|스페셜|더블|추가|더!?$|균일가|초대박|파격|입점|동일|선택|무료|사전|예약|HOT|BEST|베스트|인기|앵콜|앙코르|긴급|편성|매니아/i;
const T_PROMO_STRONG = /방송|생방|단독|유일|최초|첫\s*방|런칭|론칭|세일|SALE|할인|인하|%|최다|역대|1등|특가|반값|무이자|미리주문|쿠폰|상담|렌탈|사은|상품권|한정|마지막|단\s*한\s*번|특집|PICK|pick|픽!?$|찬스|이\s*가격|이\s*조건|대란|초대박|파격|최종가|최신상|신상|NEW|정품/i;
const SPEC_UNIT = '(?:종|박스|팩|통|병|포|봉|개|매|장|세트|SET|set|kg|g|ml|mL|L|미|마리|캡슐|정|구|입|롤|개월분?|주분?|회분?|인분|p|P|EA|ea|단지|망|줄|켤레|족|벌)';
const T_SPEC = new RegExp('\\d\\s*' + SPEC_UNIT + '|\\d\\s*[+×xX*]\\s*\\d|총\\s*\\d');

export function tidyTag(t) {
  t = t.replace(/\s+/g, ' ').trim();
  let m;
  if (/단독|유일/.test(t)) return '단독';
  if ((m = t.match(/미리주문\s*(\d+)\s*%/))) return '미리주문 ' + m[1] + '%';
  if ((m = t.match(/무이자\s*(\d+)/))) return '무이자 ' + m[1] + '개월';
  if (/반값/.test(t)) return '50% 세일';
  if ((m = t.match(/(\d+)\s*(%|프로)/)) && !/카드|앱/.test(t)) return m[1] + '% 세일';
  if ((m = t.match(/앱\s*(?:할인|쿠폰)?\s*(\d+)\s*%|(\d+)\s*%\s*앱/))) return '앱 ' + (m[1] || m[2]) + '%';
  if ((m = t.match(/(\d+)\s*만\s*원\s*(세일|인하|할인|쿠폰|SALE)/i))) return m[1] + '만원 할인';
  if (/최다|역대|최대|레전드/.test(t)) return '최다구성';
  if (/방송|생방/.test(t)) return '방송에서만';
  if (/최초|첫\s*방|런칭|론칭/.test(t)) return '최초공개';
  if (/상담|예약/.test(t)) return '상담예약';
  if (/렌탈/.test(t)) return '렌탈';
  if (/특가|찬스|초대박|파격/.test(t)) return '특가';
  if (/사은|상품권|증정|경품/.test(t)) return '사은품';
  if (/체험|무체/.test(t)) return '무료체험';
  if ((m = t.match(/^(.{1,8}?)\s*(픽|PICK|pick)!?$/))) return m[1] + ' 픽';
  if (/1등/.test(t)) return '1등';
  if (/한정|마지막|단\s*한\s*번/.test(t)) return '한정';
  if (/정품|공식|본사/.test(t)) return '정품';
  if (/더블/.test(t)) return '더블구성';
  return t.length <= 10 ? t : '';
}

export function tidyName(raw, b, dict) {
  const out = {raw, brand: '', glued: false, name: '', tags: [], season: '', gender: '', size: '', ref: ''};
  const tag = t => { t = tidyTag(t); if (t && !out.tags.includes(t)) out.tags.push(t); };
  const seasonOf = t => { const m = t.match(/(\d{2})\s*(?:년\s*)?(F|S|A|W|신)/i); return m ? m[1] + (/^s$/i.test(m[2]) ? 'SS' : /신/.test(m[2]) ? '신상' : 'FW') : ''; };
  let s = String(raw || '').replace(/[ \s]+/g, ' ').replace(/％/g, '%').replace(/㎏/g, 'kg').replace(/㎖/g, 'ml').replace(/[【{〔]/g, '[').replace(/[】}〕]/g, ']').trim();
  const bed = BED.test(s);
  const size = t => { const v = T_SIZE[t]; if (!v) return false; if (bed) out.size = out.size || v; return true; };
  // 채널 표시 기호·회차·내부 코드: ○ ● ■ ④, (A)~(D), _One1, _SK, 끝의 (2), 앞의 긴 숫자 코드
  s = s.replace(/^\d{7,}\s+(?:신포맷\s+)?/, '').replace(/^(?:[○●■◆▶◇□①-⑳]|O(?=\s|\[|by))\s*/, '')
       .replace(/\s*_(?:One\d*|MC\w*)\s*$/, '').replace(/\s*_(SS|Q|K|SK|LK)\s*$/, (a, t) => size(t) ? ' ' : a)
       .replace(/(^|\]\s*)(슈퍼킹|수퍼킹|슈퍼싱글|수퍼싱글|라지킹)_\s*/, (a, p, z) => { if (bed) out.size = z.replace(/수퍼/, '슈퍼'); return bed ? p : a; })
       .replace(/\s*\((?:\d|[A-D]|T|O)\)\s*$/, '').replace(/(^|[\s\]\)])\*([^*\s()][^*()]*?[^*\s()]|[^*\s()])\*/g, '$1($2)').replace(/_/g, ' ').trim();
  s = s.replace(/^20(\d{2})\s*년?\s*[\[\(]\s*(?:최신상|신상|NEW)\s*[\]\)]\s*/i, (a, y) => { out.season = y + '신상'; return ''; });
  const segs = []; // 앞쪽 괄호 덩어리
  const bro = s.match(/^([^\[\(\]\)]{1,30})[\]\)]\s*/); // 깨진 괄호로 시작: "데일리한우) …"
  if (bro) { segs.push(bro[1]); s = s.slice(bro[0].length); }
  const SEASON_LEAD = /^\s*(\d{2}\s*(?:년\s*)?(?:F\s*\/?\s*W|S\s*\/?\s*S|WINTER|Winter|신상)(?:\s*(?:최신상|신상품|신상))?)(?=\s|\[|\(|$)\s*/;
  const LEAD_PROMO = /^((?:방송[^\s★☆♥♡❤◆◇\[\(]*|NEW|TV쇼핑유일[^\]]*|\d+%\s*앱(?:할인|적립)[^/]*|\S{0,4}단독[^\s★☆♥♡❤◆◇\[\(]*|반값[^\s★☆♥♡❤◆◇\[\(]*|초특가[^\s★☆♥♡❤◆◇\[\(]*|\S*최다구성!?|\S*더블!)\s*\/?)(?:\s{2,}|\s|\/|(?=[★☆♥♡❤◆◇\[\(]))/;
  for (;;) {
    let m = s.match(/^\s*(?:\[([^\]]*)\]|\(([^)]*)\)|[★☆♥♡❤◆◇]([^★☆♥♡❤◆◇]*)[★☆♥♡❤◆◇]|#(\S+))\s*/);
    if (m) { segs.push(m[1] ?? m[2] ?? m[3] ?? m[4]); s = s.slice(m[0].length); continue; }
    if ((m = s.match(SEASON_LEAD))) { out.season = out.season || seasonOf(m[1]); s = s.slice(m[0].length); continue; }
    if ((m = s.match(LEAD_PROMO)) && m[1].length <= 30) { segs.push(m[1].replace(/\/$/, '')); s = s.slice(m[0].length); continue; }
    if ((m = s.match(/^[xX×](?=[가-힣])|^[★☆♥♡❤◆◇]\s*/))) { s = s.slice(m[0].length); continue; }
    if ((m = s.match(/^([^\[\(\]\)]{2,12}?)\s*(?=[\[\(])/)) && T_PROMO_STRONG.test(m[1]) && !T_SPEC.test(m[1])) { segs.push(m[1]); s = s.slice(m[0].length); continue; }
    break;
  }
  // 몸통 속/끝의 괄호: 홍보·가격·성별·크기·채널 표시는 떼고, 구성·색상 같은 건 남김
  s = s.replace(/\s*(\[([^\]]*)\]|[★☆♥♡❤◆◇]([^★☆♥♡❤◆◇]{1,40})[★☆♥♡❤◆◇]|\(([^)]*)\))/g, (all, w, sq, st, pa) => {
    const t = (sq ?? st ?? pa ?? '').trim();
    if (T_MARK.test(t) || size(t) || T_CARD.test(t)) return ' ';
    if (T_REF.test(t)) { out.ref = out.ref || t.replace(/\s+/g, ' '); return ' '; }
    if (T_GENDER.test(t)) { out.gender = /여/.test(t) ? '여성' : '남성'; return ' '; }
    if (T_SEASON.test(t)) { out.season = out.season || seasonOf(t); return ' '; }
    if (/사이즈|싱글|퀸|킹/.test(t) && !T_SPEC.test(t)) return ' (' + t + ')';
    if (st != null || (T_PROMO_STRONG.test(t) && !T_SPEC.test(t))) { tag(t); return ' '; }
    if (/방송\s*(에서만|중)/.test(t)) { tag('방송에서만'); const r = t.replace(/^\(?방송\s*(에서만|중)\s*!?\)?\s*/, ''); return r ? ' (' + r + ')' : ' '; }
    return all;
  });
  if (bed) s = s.replace(/([가-힣])(SS|SK|LK|Q|K)(?=\s|$)/, (a, h, t) => size(t) ? h : a);
  // 끝의 성별 ", 남성" / "여성용", 끝의 가격 "_899,000원~", 해시태그
  s = s.replace(/\s*,\s*(여성|남성)\s*$/, (a, g) => { out.gender = g; return ''; })
       .replace(/\s+(여성|남성)용\s*$/, (a, g) => { out.gender = g; return ''; })
       .replace(/\s*_\s*(?:단일가\s*)?[\d,]+원\s*(?:~|부터~?)?\s*$/, a => { out.ref = out.ref || a.replace(/^[\s_]+/, ''); return ''; })
       .replace(/\s*#(\S+)/g, (a, h) => { tag(h); return ''; });
  // 시즌: 26FW · 26 FW · 26F/W · 26년 FW · 26WINTER · 26SS · 26신상 (+최신상)
  s = s.replace(/(^|\s|\]|\))(\d{2})\s*(?:년\s*)?(F\s*\/?\s*W|S\s*\/?\s*S|A\s*\/?\s*W|WINTER|Winter|SUMMER|Summer|신상)(?:\s*최신상)?(?=\s|\[|$|[가-힣])/g, (a, p, y, k) => {
    k = k.replace(/[\s\/]/g, '').toUpperCase(); const v = y + (/^(FW|AW|WINTER)$/.test(k) ? 'FW' : /^(SS|SUMMER)$/.test(k) ? 'SS' : '신상');
    out.season = out.season || v; return p === ']' || p === ')' ? p + ' ' : ' ';
  }).replace(/(^|\s)(최신상|SUMMER|WINTER|Winter|Summer|FW|F\/W|S\/S)(?=\s|$)/g, ' ').replace(/[★☆♥♡❤◆◇]/g, ' ');
  // 앞쪽 덩어리 분류: 브랜드 후보 / 홍보 / 가격 / 시즌 / 크기 / 채널 표시
  const bs = (b || []).filter(x => x && !/^No brand/i.test(x) && !x.startsWith('['));
  const bk = new Set(bs.map(tkey));
  const cand = [], lead = [];
  for (const g of segs) for (let p of String(g).split(/\s*\/\s*/)) {
    p = p.trim(); if (!p) continue;
    if (T_MARK.test(p) || T_CARD.test(p) || size(p)) continue;
    if (T_REF.test(p)) { out.ref = out.ref || p; continue; }
    if (T_SEASON.test(p)) { out.season = out.season || seasonOf(p); continue; }
    if (T_GENDER.test(p)) { out.gender = /여/.test(p) ? '여성' : '남성'; continue; }
    if (/사이즈$/.test(p)) { out.size = out.size || p.replace(/\s*사이즈$/, ''); continue; }
    if (bk.has(tkey(p)) || TIDY_ALIAS[tkey(p)]) { cand.push(p); continue; }
    if (T_SPEC.test(p) && !T_PROMO.test(p)) { lead.push(p); continue; }
    if (T_PROMO.test(p) || /\d/.test(p) && !dict.has(tkey(p))) { tag(p); continue; }
    if (/^(점보)?(특대|대|중|소)형$|^점보|와이드$/.test(p)) { tag(p); continue; } // 크기 말은 브랜드가 아님
    p = p.replace(/\s*\([A-Za-z0-9 .&'\-]+\)$/, ''); if (p.split(' ').length > 2 && !dict.has(tkey(p)) || /[+&]/.test(p) && /\s/.test(p)) { tag(p); continue; } cand.push(p);
  }
  s = s.replace(/\s+/g, ' ').replace(/^[\s\/,+_\-·:]+|[\s\/,+_\-·:]+$/g, '').replace(/^(\(주\)|㈜)\s*/, '').trim();
  // 브랜드 고르기
  const disp = k => TIDY_ALIAS[tkey(k)] || k;
  const startsWith = (body, br) => { // 공백 무시하고 body가 br로 시작하면 [잘라낼 길이, 바로 뒤 글자]
    const k = tkey(br); if (k.length < 2) return null;
    let i = 0, j = 0; const lb = body.toLowerCase();
    while (i < lb.length && j < k.length) { if (/[\s·.\-_'’&]/.test(lb[i])) { i++; continue; } if (lb[i] !== k[j]) return null; i++; j++; }
    return j < k.length ? null : [i, body[i] || ''];
  };
  const cut = r => { // 브랜드 뒤에 바로 붙은 영문 표기 "클랍KLAPP", "(WONDERBRA)"는 함께 떼기
    let i = r[0]; const rest = s.slice(i);
    const lat = rest.match(/^[A-Za-z][A-Za-z0-9.&'\-]*(?=\s|$)/); if (lat && /[가-힣]/.test(s.slice(0, i))) i += lat[0].length;
    else if (/[가-힣A-Za-z0-9]/.test(r[1])) return false;
    s = s.slice(i).replace(/^\s*\([A-Za-z0-9 .&'\-]+\)/, '').replace(/^[\s\/,·:)\]]+/, ''); return true;
  };
  const take = br => { const r = startsWith(s, br); if (!r) return false; const orig = s.slice(0, r[0]).trim(); out.brand = TIDY_ALIAS[tkey(br)] || orig || br; if (!cut(r)) out.glued = true; return true; };
  const strip = () => { for (const c of [...cand, ...bs, out.brand].sort((x, y) => tkey(y).length - tkey(x).length)) { const r = startsWith(s, c); if (r) { const o = s.slice(0, r[0]).trim(); if (cut(r) && /^[A-Za-z0-9 .&'\-]+$/.test(out.brand) && /[가-힣]/.test(o)) { cand.push(out.brand); out.brand = o; } } }
    const w = s.match(/^([가-힣]{2,10})\s/); if (w && /^[A-Za-z0-9 .&'\-]+$/.test(out.brand) && (dict.get(tkey(w[1])) || {}).b) { cand.push(out.brand); out.brand = w[1]; s = s.slice(w[0].length); } };
  let done = false;
  const sure = cand.filter(c => bk.has(tkey(c)) || TIDY_ALIAS[tkey(c)] || (dict.get(tkey(c)) || {}).b);
  if (sure.length) { out.brand = disp(sure[0]); strip(); done = true; }                      // 1) [브랜드]가 hsmoa 브랜드와 같음
  if (!done) for (const x of bs) if (take(x)) { done = true; break; }                          // 2) 본문이 hsmoa 브랜드로 시작
  if (!done) { const w = s.split(' '); for (let n = Math.min(3, w.length - 1); n >= 1 && !done; n--) { const c = w.slice(0, n).join(' '); if (dict.has(tkey(c))) done = take(dict.get(tkey(c)).v); } } // 3) 사전 속 브랜드로 시작
  if (!done) { const w0 = (s.match(/^([가-힣A-Za-z]{2,10})의\s/) || [])[1]; if (w0 && dict.has(tkey(w0))) done = take(w0); } // 3-1) "임성근의 …"
  if (!done && cand.length && (!bs.length || !bs.some(x => tkey(s).includes(tkey(x))) && !bs.length)) { out.brand = disp(cand[0]); strip(); done = true; } // 4) [브랜드] (hsmoa 브랜드 없음)
  if (!done && bs.length && bs[0].length <= 14 && !T_STOP.test(bs[0]) && !/^프리미엄\s|브랜드/.test(bs[0])) {                       // 5) 본문에 브랜드가 없음 (CJ 계열) → hsmoa 브랜드를 앞에
    const w0 = s.split(' ')[0] || '';
    if (tkey(w0).slice(0, 2) === tkey(bs[0]).slice(0, 2) && !/\d/.test(w0) && w0.length >= 3) { out.brand = w0.replace(/의$/, ''); if (out.brand === w0) s = s.slice(w0.length).trim(); else out.glued = true; }
    else if (!bs.some(x => tkey(s).includes(tkey(x)))) out.brand = disp((dict.get(tkey(bs[0])) || {}).v || bs[0]);
    done = !!out.brand;
  }
  if (!done && cand.length) { out.brand = disp(cand[0]); strip(); }
  for (const c of cand) if (!out.brand || !tkey(c).includes(tkey(out.brand)) && !tkey(out.brand).includes(tkey(c)) && !/^[A-Za-z0-9 .&'\-]+$/.test(c)) tag(c);
  for (const p of lead) if (!tkey(s).includes(tkey(p))) tag(p);
  // 남은 꼬리 정리, 패션 품번 (R632W), 숫자·단위 모양: x X * → ×, "총2.4kg" → "총 2.4kg"
  s = s.replace(/\s*[\(\[]([A-Z]{1,2}\d{1,4}[A-Z]{0,3}(?:-\d{1,2})?)[\)\]]\s*$/, '').replace(/\s*\(\s*\)\s*/g, ' ').replace(/\s+/g, ' ').replace(/^[\s\/,+_\-·:]+|[\s\/,+_\-·:!.]+$/g, '').trim();
  s = s.replace(/(\d(?:\.\d+)?\s*(?:kg|KG|mg|g|ml|mL|ML|L|cm|mm|매|정|캡슐|포|개입|개|팩|봉|병|박스|통|입|미|구|장|EA|ea)|\d\s|\))\s*[xX*×]\s*(?=\d)/g, (a, l) => l.trim() + '×').replace(/총(?=\d)/g, '총 ').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')');
  if (out.brand) out.tags = out.tags.filter(t => tkey(t) !== tkey(out.brand));
  if (out.size && s.replace(/수퍼/g, '슈퍼').includes(out.size)) out.size = ''; // '슈퍼킹SK' → 슈퍼킹 한 번만
  out.name = s || out.raw;
  return out;
}
// 하루치 편성에서 브랜드 사전 만들기: 공백·대소문자 무시 키 → 가장 많이 쓰인 표기
export function buildBrandDict(items) {
  const cnt = new Map(), fromB = new Set();
  const add = (x, w) => { x = String(x || '').trim(); if (!x || /^No brand/i.test(x) || x.startsWith('[') || tkey(x).length < 2 || x.length > 24 || T_STOP.test(x.replace(/\s/g, ''))) return; const k = tkey(x); const m = cnt.get(k) || new Map(); m.set(x, (m.get(x) || 0) + w); cnt.set(k, m); };
  for (const it of items) {
    const n = String(it.n || '');
    if (it.b && !/^No brand/i.test(it.b)) { add(it.b, n.includes(it.b) ? 2 : 1); fromB.add(tkey(it.b)); }
    const m = n.match(/^\s*(?:[○●■]\s*)?\[([^\]]{2,24})\]/); if (m && !/\d/.test(m[1]) && !T_PROMO.test(m[1]) && !T_MARK.test(m[1]) && !T_CARD.test(m[1])) for (const p of m[1].split('/')) add(p, 3);
  }
  const d = new Map(); for (const [k, m] of cnt) d.set(k, {v: [...m].sort((a, b) => b[1] - a[1] || /\s/.test(a[0]) - /\s/.test(b[0]))[0][0], b: fromB.has(k)});
  return d;
}

// ---- 수집 단계에서 쓰는 부분 ----
const FIELDS = ['tn', 'tb', 'tt', 'ts', 'tr'];
const OP_NAMES = true; // false면 함께 등록된 상품(op) 이름은 정리하지 않음 (날짜 파일이 약 10% 작아짐)
const shown = t => (t.brand && !t.glued ? t.brand + ' ' : '') + t.name + (t.gender ? ` (${t.gender})` : '') + (t.size ? ` (${t.size})` : '');
// "런칭가: 199000" → "런칭가 199,000원"
export const refText = r => String(r || '').replace(/^(\S+?)\s*(?:가격|가)\s*[:：]?\s*([\d,]{4,})\s*원?/, (a, k, n) => `${k}가 ${(+n.replace(/,/g, '')).toLocaleString('en-US')}원`).replace(/^[\s_]+/, '').trim();

// 브랜드 칸(b)에 2번 이상 나온 브랜드 → 사전 바탕
export function brandBase(docs) {
  const cnt = new Map();
  for (const doc of docs) for (const i of (doc && doc.items) || []) {
    const b = String(i.b || '').trim();
    if (!b || /^No brand/i.test(b) || b.startsWith('[') || tkey(b).length < 2 || b.length > 24 || T_STOP.test(b.replace(/\s/g, ''))) continue;
    cnt.set(b, (cnt.get(b) || 0) + 1);
  }
  const base = new Map();
  for (const [b, c] of [...cnt].sort((x, y) => y[1] - x[1])) if (c >= 2 && !base.has(tkey(b))) base.set(tkey(b), {v: b, b: true});
  return base;
}

// 하루치 사전: 그날 편성(TV + 데이터) + 바탕
export function dayDict(items, base) {
  const d = buildBrandDict(items);
  for (const [k, v] of base || []) if (!d.has(k)) d.set(k, v);
  return d;
}

// items에 tn·tb·tt·ts·tr를 덧붙인다 (몇 번 다시 해도 같은 결과)
export function annotate(items, dict) {
  const memo = new Map();
  const one = (n, b) => {
    const k = n + '\u0001' + (b || ''); let t = memo.get(k);
    if (!t) { try { t = tidyName(n, b ? [String(b)] : [], dict); } catch { t = {brand: '', glued: false, name: n, tags: [], season: '', gender: '', size: '', ref: ''}; } memo.set(k, t); }
    return t;
  };
  const put = (x, t, full) => {
    for (const f of FIELDS) delete x[f];
    const tn = shown(t);
    if (tn && tn !== x.n) x.tn = tn;
    if (!full) return; // 함께 등록된 상품(op)은 용량 때문에 tn만
    if (t.brand && (x.tn || x.n).startsWith(t.brand)) x.tb = t.brand;
    if (t.tags.length) x.tt = t.tags;
    if (t.season) x.ts = t.season;
    const r = refText(t.ref); if (r) x.tr = r;
  };
  for (const i of items || []) {
    if (!i || !i.n) continue;
    put(i, one(String(i.n), i.b), true);
    for (const o of i.op || []) if (o && o.n) { if (OP_NAMES) put(o, one(String(o.n), ''), false); else for (const f of FIELDS) delete o[f]; }
  }
  return items;
}

// data/ 안의 날짜 파일(<date>.json, t-<date>.json) 중 규칙 버전이 다른 것만 정리해서 다시 쓴다.
// 방금 새로 수집한 파일은 버전 표시가 없으므로 항상 정리된다.
export function tidyData(dataDir, {write = true} = {}) {
  const files = fs.readdirSync(dataDir).filter(f => /^(t-)?\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
  const docs = new Map();
  for (const f of files) { try { docs.set(f, JSON.parse(fs.readFileSync(path.join(dataDir, f), 'utf8'))); } catch { /* 깨진 파일은 건드리지 않음 */ } }
  const base = brandBase(docs.values());
  const byDay = new Map();
  for (const f of docs.keys()) { const d = f.replace(/^t-/, '').slice(0, 10); if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(f); }
  const res = {files: 0, items: 0, brand: 0, changed: 0, base: base.size, alias: Object.keys(TIDY_ALIAS).length};
  for (const group of byDay.values()) {
    const todo = group.filter(f => docs.get(f).tidy !== TIDY_VERSION);
    if (!todo.length) continue;
    const dict = dayDict(group.flatMap(f => docs.get(f).items || []), base);
    for (const f of todo) {
      const doc = docs.get(f);
      annotate(doc.items, dict);
      doc.tidy = TIDY_VERSION;
      res.files++; res.items += (doc.items || []).length;
      for (const i of doc.items || []) { if (i.tb) res.brand++; if (i.tn) res.changed++; }
      if (write) fs.writeFileSync(path.join(dataDir, f), JSON.stringify(doc));
    }
  }
  return res;
}

// node scripts/tidy-name.mjs data [--check]
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] || 'data', check = process.argv.includes('--check');
  if (check) {
    const f = fs.readdirSync(dir).filter(x => /^\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort().pop();
    const docs = [f, 't-' + f].map(x => { try { return JSON.parse(fs.readFileSync(path.join(dir, x), 'utf8')); } catch { return null; } }).filter(Boolean);
    const all = fs.readdirSync(dir).filter(x => /^(t-)?\d{4}-\d{2}-\d{2}\.json$/.test(x)).map(x => { try { return JSON.parse(fs.readFileSync(path.join(dir, x), 'utf8')); } catch { return null; } });
    const items = docs.flatMap(d => d.items || []).map(i => ({...i}));
    annotate(items, dayDict(items, brandBase(all)));
    for (const i of items.slice(0, 40)) console.log(`${i.ch.padEnd(11)} ${i.n}\n${''.padEnd(11)} → ${i.tb ? '[' + i.tb + '] ' : ''}${i.tn || i.n}${i.tt ? '  #' + i.tt.join(' #') : ''}${i.ts ? '  ' + i.ts : ''}${i.tr ? '  (' + i.tr + ')' : ''}`);
  } else console.log(JSON.stringify(tidyData(dir)));
}
