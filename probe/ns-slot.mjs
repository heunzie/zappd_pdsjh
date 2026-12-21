import fs from 'node:fs';
const out = [];
for (const [kind, cnnl] of [['tv', 'TV'], ['shopplus', 'CTCOM']]) for (const D of ['20261220', '20261221', '20261222', '20261223', '20261224']) {
  const j = await (await fetch(`https://mapi.nsmall.com/md/api/v1/display/media/schedule/${kind}/${D}?formDate=${D}&cnnlCd=${cnnl}`)).json();
  for (const o of j?.data?.resultData?.totalOrgan || []) {
    const g = o.goods || {};
    out.push({ ch: kind, d: D, t: String(o.startDtm).slice(8, 12), pgmNm: o.pgmNm, brdctOrd: o.brdctOrd, liveCd: o.liveCd,
      goods: { c: g.goodsCd, n: g.productNm, lim: g.brdctLimitGoodsYn, prg: g.brdctPrgrsYn, ord: g.orderYn },
      rel: (o.relTotalOrgan || []).map(r => ({ c: r.goodsCd, n: r.goods?.productNm, relGbn: r.relGbn, broadProdYn: r.broadProdYn, prg: r.brdctPrgrsYn, ord: r.orderYn, lim: r.goods?.brdctLimitGoodsYn })) });
  }
}
fs.mkdirSync('probe/nsslot', { recursive: true });
fs.writeFileSync('probe/nsslot/all.json', JSON.stringify(out));
