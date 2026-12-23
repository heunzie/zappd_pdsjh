// Copies data/ into a monthly archive (archive/) for the SCM page (scm.html).
// The zapping board deletes days older than 60 days; this archive keeps them.
//   node scripts/archive.mjs [source=data] [out=archive]
// For every day present in the source, that day's broadcasts replace what the archive had (the source is newer);
// days no longer in the source are kept as they are.
import fs from 'node:fs';
import path from 'node:path';

const SRC = path.resolve(process.argv[2] || 'data');
const OUT = path.resolve(process.argv[3] || 'archive');
const FIELDS = ['ch', 'd', 's', 'e', 'n', 'b', 'c1', 'c2', 'c3', 'p', 'sp', 'u'];
// nc = NS 상품 구성 (scripts/ns-goods.mjs) — 있는 방송만
// product links without tracking parameters (keeps product ids)
const cleanUrl = u => {
  try {
    const x = new URL(u);
    for (const k of [...x.searchParams.keys()]) if (/^(utm_|hsmoa|refer|ordermedia|mediacode|mediatarget|NaPm)/i.test(k)) x.searchParams.delete(k);
    return x.toString();
  } catch { return u || ''; }
};
const readJson = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const nowIso = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');

fs.mkdirSync(OUT, {recursive: true});
const srcIndex = readJson(path.join(SRC, 'index.json')) || {};

// source: date -> {tv: items|null, tc: items|null}
const src = new Map();
for (const f of fs.readdirSync(SRC)) {
  const m = f.match(/^(t-)?(\d{4}-\d\d-\d\d)\.json$/);
  if (!m) continue;
  const doc = readJson(path.join(SRC, f));
  if (!doc || !Array.isArray(doc.items)) continue;
  const e = src.get(m[2]) || {tv: null, tc: null};
  e[m[1] ? 'tc' : 'tv'] = doc.items.map(it => Object.fromEntries(FIELDS.map(k => [k, it[k] ?? (k === 'p' || k === 'sp' ? 0 : '')])))
    .map((it, i) => ({...it, d: it.d || m[2], u: cleanUrl(it.u), ...(doc.items[i].nc ? {nc: doc.items[i].nc} : {})}));
  src.set(m[2], e);
}
if (!src.size) { console.log('no source data in', SRC); process.exit(1); }

const TC = new Set(['nsmallplus', 'gsmyshop', 'cjmallplus', 'lotteonetv', 'hmallplus', 'kshop', 'kshopplus', 'bshop', 'ssgshop', 'shopnt', 'wshop']);
const grpOf = ch => TC.has(ch) ? 'tc' : 'tv';

const byMonth = new Map();
for (const d of src.keys()) { const mo = d.slice(0, 7); if (!byMonth.has(mo)) byMonth.set(mo, []); byMonth.get(mo).push(d); }

const index = readJson(path.join(OUT, 'index.json')) || {months: []};
const months = new Set(index.months.map(m => m.month));
const stats = {};
for (const [mo, days] of byMonth) {
  const file = path.join(OUT, mo + '.json');
  const doc = readJson(file) || {month: mo, items: []};
  let items = doc.items;
  let changed = 0;
  for (const d of days) {
    for (const g of ['tv', 'tc']) {
      const fresh = src.get(d)[g];
      if (!fresh) continue;
      const before = items.filter(it => it.d === d && grpOf(it.ch) === g);
      const sig = a => JSON.stringify(a.map(x => [x.ch, x.s, x.n, x.sp, x.nc ? JSON.stringify(x.nc) : 0]).sort());
      if (before.length && sig(before) === sig(fresh)) continue;
      items = items.filter(it => !(it.d === d && grpOf(it.ch) === g)).concat(fresh);
      changed++;
    }
  }
  if (!changed && fs.existsSync(file)) { stats[mo] = 'same'; continue; }
  items.sort((a, b) => a.d.localeCompare(b.d) || a.s.localeCompare(b.s) || a.ch.localeCompare(b.ch));
  fs.writeFileSync(file, JSON.stringify({month: mo, updatedAt: nowIso(), items}));
  months.add(mo);
  stats[mo] = `${changed} day-groups updated, ${items.length} items`;
}

// rebuild the index from what is on disk (지난 날짜를 따로 채운 달 파일도 포함)
for (const f of fs.readdirSync(OUT)) { const m = f.match(/^(\d{4}-\d\d)\.json$/); if (m) months.add(m[1]); }
const list = [];
for (const mo of [...months].sort()) {
  const doc = readJson(path.join(OUT, mo + '.json'));
  if (!doc) continue;
  const ds = doc.items.map(i => i.d).sort();
  list.push({month: mo, items: doc.items.length, from: ds[0], to: ds[ds.length - 1], bytes: fs.statSync(path.join(OUT, mo + '.json')).size});
}
const all = list.flatMap(m => [m.from, m.to]).filter(Boolean).sort();
fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify({
  updatedAt: nowIso(), sourceUpdatedAt: srcIndex.updatedAt || '', from: all[0], to: all[all.length - 1], months: list,
}, null, 1));
console.log(JSON.stringify(stats, null, 1));

// ---------------------------------------------------------------- NS 공식 편성 아카이브 (archive/ns/)
// data/ns-main/<날짜>.json(NS 공식 편성 + 방송 할인 내역)을 달별 archive/ns/<YYYY-MM>.json 에 모은다.
// 기존 archive/<YYYY-MM>.json 과 archive/index.json 은 건드리지 않는다 (SCM 페이지 지금 모양 그대로).
// 날짜마다 data/ns-main 에 있는 날은 그 날의 방송 전체를 새 값으로 바꾸고, 없는 날은 그대로 둔다 (60일 지난 날도 유지).
// 상품별 추적: slots[].g[].c(상품 코드)로 찾으면 방송마다 가격·방송한정·메인 여부(m)·할인 내역(pd, 메인 상품만)이 나온다.
{
  const NS_SRC = path.join(SRC, 'ns-main'), NS_OUT = path.join(OUT, 'ns');
  const days = fs.existsSync(NS_SRC) ? fs.readdirSync(NS_SRC).map(f => (f.match(/^(\d{4}-\d\d-\d\d)\.json$/) || [])[1]).filter(Boolean) : [];
  if (days.length) {
    fs.mkdirSync(NS_OUT, {recursive: true});
    const byMo = new Map();
    for (const d of days) { const mo = d.slice(0, 7); if (!byMo.has(mo)) byMo.set(mo, []); byMo.get(mo).push(d); }
    const nsStats = {};
    for (const [mo, ds] of byMo) {
      const file = path.join(NS_OUT, mo + '.json');
      const doc = readJson(file) || {month: mo, slots: []};
      let slots = doc.slots, changed = 0;
      for (const d of ds) {
        const fresh = ((readJson(path.join(NS_SRC, d + '.json')) || {}).slots || []).filter(x => x.d === d);
        if (!fresh.length) continue;
        const before = slots.filter(x => x.d === d);
        if (JSON.stringify(before) === JSON.stringify(fresh)) continue;
        slots = slots.filter(x => x.d !== d).concat(fresh);
        changed++;
      }
      if (!changed && fs.existsSync(file)) { nsStats[mo] = 'same'; continue; }
      slots.sort((a, b) => a.d.localeCompare(b.d) || a.s.localeCompare(b.s) || a.ch.localeCompare(b.ch));
      fs.writeFileSync(file, JSON.stringify({month: mo, updatedAt: nowIso(), source: 'data/ns-main (NS 공식 편성표 + 상품 API 할인 내역)', slots}));
      nsStats[mo] = `${changed} days updated, ${slots.length} slots`;
    }
    const nsList = fs.readdirSync(NS_OUT).map(f => (f.match(/^(\d{4}-\d\d)\.json$/) || [])[1]).filter(Boolean).sort().map(mo => {
      const doc = readJson(path.join(NS_OUT, mo + '.json')) || {slots: []}; const ds = doc.slots.map(x => x.d).sort();
      return {month: mo, slots: doc.slots.length, withPromo: doc.slots.filter(x => x.pd).length, from: ds[0], to: ds[ds.length - 1], bytes: fs.statSync(path.join(NS_OUT, mo + '.json')).size};
    });
    fs.writeFileSync(path.join(NS_OUT, 'index.json'), JSON.stringify({updatedAt: nowIso(), months: nsList}, null, 1));
    console.log('ns', JSON.stringify(nsStats));
  }
}
