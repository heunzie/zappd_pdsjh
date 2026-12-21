import fs from 'node:fs';
const D = '20261223', out = {};
const j = await (await fetch(`https://mapi.nsmall.com/md/api/v1/display/media/schedule/tv/${D}?formDate=${D}&cnnlCd=TV`)).json();
const o = (j.data.resultData.totalOrgan || []).find(x => String(x.startDtm).slice(8, 12) === '0520');
const pick = g => g && ({ code: g.partNumber || g.goodsCd, name: g.productNm || g.goodsNm, ...Object.fromEntries(Object.entries(g).filter(([k, v]) => v !== null && typeof v !== 'object' && !/img|Img|url|Url/.test(k))) });
out.slotKeys = o && Object.fromEntries(Object.entries(o).filter(([k, v]) => typeof v !== 'object' || v === null));
out.goods = o && pick(o.goods);
out.rel = o && (o.relTotalOrgan || []).map(r => ({ ...Object.fromEntries(Object.entries(r).filter(([k, v]) => typeof v !== 'object' || v === null)), goods: pick(r.goods) }));
out.info = {};
for (const c of ['36089599', '36379735']) {
  const i = await (await fetch(`https://mapi.nsmall.com/md/api/v1/product/info/${c}?deviceChnId=MOBIL`)).json();
  const r = i?.data?.resultData || {};
  out.info[c] = { brdctInfo: r.brdctInfo, name: r.detailInfo?.productNm, headCopy: r.headCopyInfo, labels: r.labelInfo };
}
fs.mkdirSync('probe/nsslot', { recursive: true });
fs.writeFileSync('probe/nsslot/out.json', JSON.stringify(out, null, 1));
