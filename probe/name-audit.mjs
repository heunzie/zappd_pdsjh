// NS 공식 '제품명'(상품정보제공고시) 있는지 + 지금 보드의 정리 상품명(tn)과 비교 (읽기 전용)
// 출력: probe/audit/name.json, probe/audit/name.md
import fs from 'node:fs';
const API = 'https://mapi.nsmall.com/md/api/v1';
const H = { 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1', Accept: 'application/json', Referer: 'https://m.nsmall.com/' };
const get = async u => { for (let t = 0; t < 3; t++) { try { const r = await fetch(u, { headers: H, signal: AbortSignal.timeout(20000) }); return await r.json(); } catch { await new Promise(r => setTimeout(r, 1500)); } } return null; };
const kst = k => new Date(Date.now() + 9 * 3600e3 + k * 864e5).toISOString().slice(0, 10);
const SECRET = /전화|연락|상담|책임자|주소|번호|이메일|메일|tel|A\/S/i;
const NAME_KEYS = ['제품명', '품목또는명칭', '품명', '상품명', '모델명'];
const norm = s => String(s || '').replace(/\s/g, '');

// 보드 데이터의 NS 방송 (메인 + 같이 파는 상품) → 코드별 n, tn
const board = new Map();
for (const d of [kst(-2), kst(-1), kst(0), kst(1)]) for (const f of [d, 't-' + d]) {
  let j; try { j = JSON.parse(fs.readFileSync(`data/${f}.json`, 'utf8')); } catch { continue; }
  for (const i of j.items || []) {
    if (!/^nsmall/.test(i.ch)) continue;
    if (i.c) board.set(String(i.c), { n: i.n, tn: i.tn || '', b: i.b || '', tb: i.tb || '', role: 'main' });
    for (const o of i.op || []) if (o.c && !board.has(String(o.c))) board.set(String(o.c), { n: o.n, tn: o.tn || '', b: o.b || '', role: 'op' });
  }
}
// 방송 한정 서브 코드도 섞기 (오늘·내일 편성)
const limited = new Set();
for (const d of [kst(0), kst(1)]) for (const [k, c] of [['tv', 'TV'], ['shopplus', 'CTCOM']]) {
  const j = await get(`${API}/display/media/schedule/${k}/${d.replace(/-/g, '')}?formDate=${d.replace(/-/g, '')}&cnnlCd=${c}`);
  for (const o of j?.data?.resultData?.totalOrgan || []) for (const r of o.relTotalOrgan || []) if (r.goods?.brdctLimitGoodsYn === 'Y') limited.add(String(r.goodsCd));
}
const mains = [...board.entries()].filter(([, v]) => v.role === 'main').map(([c]) => c);
const codes = [...new Set([...mains.slice(0, 70), ...[...limited].slice(0, 40)])];

const rows = [], itemNames = new Map();
for (const c of codes) {
  const [info, desc] = [await get(`${API}/product/info/${c}?deviceChnId=MOBIL`), await get(`${API}/product/info/description/${c}?deviceChnId=MOBIL`)];
  const d = info?.data?.resultData?.detailInfo || {}, rd = desc?.data?.resultData || {};
  const list = rd.essnDclrtInfoList || [];
  for (const x of list) { const k = norm(x.goodsSpecsItemNm); itemNames.set(k, (itemNames.get(k) || 0) + 1); }
  const found = {};
  for (const k of NAME_KEYS) { const x = list.find(x => norm(x.goodsSpecsItemNm) === k); if (x && !SECRET.test(k)) found[k] = String(x.specsInputVal ?? '').replace(/\s+/g, ' ').trim().slice(0, 120); }
  const cmp = Object.fromEntries((rd.brdctGoodsCmpstItemList || []).map(x => [norm(x.goodsSpecsItemNm), String(x.specsInputVal ?? '').replace(/\s+/g, ' ').trim().slice(0, 120)]));
  const bd = board.get(c) || {};
  rows.push({ c, role: bd.role || (limited.has(c) ? 'limitedSub' : ''), limited: limited.has(c), productNm: d.productNm || '', brandNm: d.brandNm || '',
    제품명: found['제품명'] || '', 품목또는명칭: found['품목또는명칭'] || '', 품명: found['품명'] || '', 모델명: found['모델명'] || '',
    본상품구성: cmp['본상품구성'] || '', 특별구성: cmp['특별구성'] || '', ftc: d.ftcGoodsClssfCd ?? null, boardN: bd.n || '', boardTn: bd.tn || '', boardB: bd.b || '', boardTb: bd.tb || '', hasList: list.length });
  await new Promise(r => setTimeout(r, 150));
}
const pct = f => `${rows.filter(f).length}/${rows.length}`;
const sum = {
  상품: rows.length,
  고시표있음: pct(r => r.hasList),
  제품명있음: pct(r => r.제품명),
  '제품명 또는 품목또는명칭 또는 품명': pct(r => r.제품명 || r.품목또는명칭 || r.품명),
  본상품구성있음: pct(r => r.본상품구성 && r.본상품구성 !== 'null'),
  브랜드있음: pct(r => r.brandNm),
  고시표_항목이름_상위: [...itemNames.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40),
};
fs.mkdirSync('probe/audit', { recursive: true });
fs.writeFileSync('probe/audit/name.json', JSON.stringify({ at: new Date().toISOString(), sum, rows }, null, 1));
let md = `# NS 제품명 확인 ${new Date().toISOString()}\n\n${Object.entries(sum).map(([k, v]) => `- ${k}: ${Array.isArray(v) ? v.map(([a, b]) => `${a}×${b}`).join(', ') : v}`).join('\n')}\n\n| 코드 | 구분 | NS productNm | 고시 제품명 | 품목또는명칭 | NS 브랜드 | 보드 tn | 보드 브랜드(tb) | 본상품구성 |\n|---|---|---|---|---|---|---|---|---|\n`;
for (const r of rows) md += `| ${r.c} | ${r.role}${r.limited ? '·한정' : ''} | ${r.productNm} | ${r.제품명} | ${r.품목또는명칭} | ${r.brandNm} | ${r.boardTn || r.boardN} | ${r.boardTb || r.boardB} | ${r.본상품구성.slice(0, 60)} |\n`.replace(/\|(?=[^|]*\|[^|]*$)/, '|');
fs.writeFileSync('probe/audit/name.md', md);
console.log(md.slice(0, 2500));
