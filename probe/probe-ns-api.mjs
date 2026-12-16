// 시험용(실제 보드와 무관): 브라우저 없이 NS 상품 데이터 주소를 바로 받아지는지 + 방송 구성·특별구성·사은품 비율
import fs from 'fs';
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const H = { 'user-agent': UA, accept: 'application/json', referer: 'https://m.nsmall.com/', origin: 'https://m.nsmall.com', 'accept-language': 'ko-KR,ko;q=0.9' };
const load = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')).items || []; } catch (e) { return []; } };
const days = [0, 1].map(k => { const d = new Date(Date.now() + 9 * 3600e3); d.setUTCDate(d.getUTCDate() + k); return d.toISOString().slice(0, 10); });
const items = days.flatMap(d => [...load(`data/${d}.json`), ...load(`data/t-${d}.json`)]).filter(i => (i.ch === 'nsmall' || i.ch === 'nsmallplus') && i.c);
const codes = [...new Map(items.map(i => [String(i.c), i])).values()];
const get = async u => { const t0 = Date.now(); const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), 15000);
  try { const r = await fetch(u, { headers: H, signal: ac.signal }); const j = await r.json().catch(() => null); return { st: r.status, ms: Date.now() - t0, j }; } catch (e) { return { st: String(e).slice(0, 60), ms: Date.now() - t0 }; } finally { clearTimeout(tm); } };
const out = [];
for (const it of codes) {
  const d = await get(`https://mapi.nsmall.com/md/api/v1/product/info/description/${it.c}?deviceChnId=MOBIL`);
  const f = await get(`https://mapi.nsmall.com/md/api/v1/product/info/${it.c}?deviceChnId=MOBIL`);
  const dr = d.j?.data?.resultData || {}, fr = f.j?.data?.resultData || {};
  const cm = Object.fromEntries((dr.brdctGoodsCmpstItemList || []).map(x => [x.goodsSpecsItemNm, x.specsInputVal]));
  out.push({ ch: it.ch, c: it.c, n: it.n, st: [d.st, f.st], ms: [d.ms, f.ms], cmpst: cm,
    gift: (fr.giftInfo?.giftBnftList || []).map(g => g.giftNm || g.bnftNm || JSON.stringify(g).slice(0, 120)),
    copy: (fr.headCopyInfo?.headCopyList || []).map(h => h.textCtnt).filter(Boolean),
    price: fr.detailInfo ? [fr.detailInfo.salePrice, fr.detailInfo.dcPrice] : null });
  await new Promise(r => setTimeout(r, 300));
}
fs.mkdirSync('probe/ns', { recursive: true });
fs.writeFileSync('probe/ns/api-test.json', JSON.stringify(out, null, 1));
const ok = out.filter(o => o.st[0] === 200 && Object.keys(o.cmpst).length);
console.log(`total ${out.length} ok ${ok.length} 특별구성 ${ok.filter(o => Object.keys(o.cmpst).some(k => /특별|추가|사은/.test(k))).length} gift ${out.filter(o => o.gift.length).length}`);
