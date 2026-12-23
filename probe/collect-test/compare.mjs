// 새 수집 코드 결과(data/) vs 지금 메인 데이터(/tmp/old-data) 비교 → probe/collect-test/report.json
import fs from 'node:fs';
const kst = k => new Date(Date.now() + 9 * 3600e3 + k * 864e5).toISOString().slice(0, 10);
const files = [kst(0), kst(1)].flatMap(d => [`${d}.json`, `t-${d}.json`]);
const R = { at: new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16), files: {}, ns: [], full: [], lost: [], log: null };
try { const idx = JSON.parse(fs.readFileSync('data/index.json', 'utf8')); R.log = { at: idx.last?.at, official: idx.last?.officialLog, hs: idx.last?.hsLog, mode: idx.last?.mode, days: idx.last?.days }; } catch {}
for (const f of files) {
  let a, b; try { a = JSON.parse(fs.readFileSync('/tmp/old-data/' + f, 'utf8')).items; b = JSON.parse(fs.readFileSync('data/' + f, 'utf8')).items; } catch (e) { R.files[f] = 'err ' + e.message; continue; }
  const A = new Map(a.map(i => [i.ch + '|' + i.s, i]));
  const st = { old: a.length, new: b.length, mainChanged: 0, lvOld: a.filter(i => i.lv).length, lvNew: b.filter(i => i.lv).length, noBrandOld: a.filter(i => /No brand names/i.test(i.b || '')).length, noBrandNew: b.filter(i => /No brand names/i.test(i.b || '')).length, ob: b.filter(i => i.ob).length, official: b.filter(i => i.mrs === 'official').length, byCh: {} };
  for (const i of b) {
    const o = A.get(i.ch + '|' + i.s); const c = st.byCh[i.ch] = st.byCh[i.ch] || { n: 0, changed: 0, lv: 0, ob: 0 };
    c.n++; if (i.lv) c.lv++; if (i.ob) c.ob++;
    if (o && o.n !== i.n) { st.mainChanged++; c.changed++; }
    if (/^nsmall/.test(i.ch) && i.ob) R.full.push({ f, s: i.s, ch: i.ch, c: i.c || '', n: i.n, mrs: i.mrs || '', lv: i.lv || 0, ob: i.ob, op: (i.op || []).map(x => ({ c: x.c || '', n: x.n, lv: x.lv || 0, src: x.src || '' })) });
    if (/^nsmall/.test(i.ch)) R.ns.push({ f, s: i.s, ch: i.ch, old: o ? o.n : '(없음)', new: i.n, mrs: i.mrs || '', on: i.on || '', lv: i.lv || 0, ob: i.ob ? { pg: i.ob.pg, bm: i.ob.bm, r: i.ob.r, it: i.ob.it.map(x => `${x.m ? '[메인]' : ''}${x.l ? '[방송전용]' : ''}${x.n}`) } : null });
  }
  const key = i => i.ch + '|' + i.s + '|' + i.n;
  const have = new Set(b.flatMap(i => [key(i), ...(i.op || []).map(x => i.ch + '|' + i.s + '|' + x.n)]));
  for (const i of a) if (!have.has(key(i))) R.lost.push({ f, ch: i.ch, s: i.s, n: i.n, src: i.src || '', bCount: b.filter(x => x.ch === i.ch).length, aCount: a.filter(x => x.ch === i.ch).length });
  R.files[f] = st;
}
fs.writeFileSync('probe/collect-test/report.json', JSON.stringify(R, null, 1));
console.log(JSON.stringify(R.files, null, 1).slice(0, 3000));
