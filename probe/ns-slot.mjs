// NS 방송 주력 패턴 일관성 확인 (읽기 전용)
import fs from 'node:fs';
const kst = k => { const d = new Date(Date.now() + 9 * 3600e3 + k * 864e5); return d.toISOString().slice(0, 10).replace(/-/g, ''); };
const days = []; for (let k = -60; k <= 6; k++) days.push(kst(k));
const pickG = g => g ? { c: String(g.goodsCd || g.partNumber || ''), n: g.productNm || g.goodsNm || '', lim: g.brdctLimitGoodsYn, br: g.brandCd, vd: g.vndrCd, sp: g.salePrice ?? g.price ?? null, saleStat: g.saleStat } : null;
const out = [];
for (const [kind, cnnl] of [['tv', 'TV'], ['shopplus', 'CTCOM']]) for (const D of days) {
  let j; for (let t = 0; t < 3; t++) { try { j = await (await fetch(`https://mapi.nsmall.com/md/api/v1/display/media/schedule/${kind}/${D}?formDate=${D}&cnnlCd=${cnnl}`)).json(); break; } catch (e) { await new Promise(r => setTimeout(r, 1500)); } }
  for (const o of j?.data?.resultData?.totalOrgan || []) out.push({ ch: kind, d: D, t: String(o.startDtm).slice(8, 12), pgm: o.pgmNm, liveCd: o.liveCd, g: pickG(o.goods), rel: (o.relTotalOrgan || []).map(r => ({ ...pickG(r.goods), relGbn: r.relGbn, prg: r.brdctPrgrsYn, ord: r.orderYn })) });
  await new Promise(r => setTimeout(r, 250));
}
fs.mkdirSync('probe/nsslot', { recursive: true });
fs.writeFileSync('probe/nsslot/pattern.json', JSON.stringify(out));
console.log('slots', out.length);
