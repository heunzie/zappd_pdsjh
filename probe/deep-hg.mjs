// 홈앤·공영 하나씩 뜯어보기 (읽기 전용). 주소·칸 이름은 추측하지 않고 화면에서 실제로 부르는 것을 기록한다.
//  1) 편성표 화면을 열어 화면이 부르는 데이터 요청을 기록 → 그 응답의 칸 전부(이름·값 분포)
//  2) 편성표에서 상품을 실제로 눌러 열린 주소를 기록 → 상품 페이지가 부르는 요청·JSON 칸·숨은 입력칸·data 속성·화면 글자
//  3) 상품명에 '방송에서만' 같은 문구가 붙은 상품 / 아닌 상품을 칸별로 비교
// 출력: probe/deep/<site>.json, probe/deep/<site>.md   (연락처·담당자로 보이는 값은 가림)
import fs from 'node:fs';
import { chromium } from 'playwright';

const SITE = process.env.SITE || 'all';
const MARK = /방송\s*(에서만|중에만|중\s*(구매|특가|한정|\d|에)|시간에만|한정)|방송한정|생방송\s*(중|에서만|한정)|라이브\s*(에서만|한정)/;
const SECRET = /tel|phone|hp|mobile|mail|addr|zip|post|ceo|rprs|chrg|charge|mngr|manager|staff|emp|md(nm|id|cd)?$|^md|담당|전화|연락|주소|이메일|책임자/i;
const mask = (k, v) => SECRET.test(k) ? '(가림)' : v;
const short = v => v === null ? 'null' : typeof v === 'object' ? (Array.isArray(v) ? `[배열 ${v.length}]` : '{객체}') : String(v).replace(/\s+/g, ' ').slice(0, 60);
fs.mkdirSync('probe/deep', { recursive: true });

// 객체를 펼쳐 '경로 → 값들' 표로 (배열은 [] 로 합침)
function flatten(o, pre = '', out = new Map(), depth = 0) {
  if (depth > 6 || o === null || typeof o !== 'object') return out;
  if (Array.isArray(o)) { for (const x of o.slice(0, 200)) flatten(x, pre + '[]', out, depth + 1); return out; }
  for (const [k, v] of Object.entries(o)) {
    const p = pre ? pre + '.' + k : k;
    if (v !== null && typeof v === 'object') { add(out, p, short(v)); flatten(v, p, out, depth + 1); }
    else add(out, p, mask(k, short(v)));
  }
  return out;
}
function add(m, k, v) { const e = m.get(k) || new Map(); e.set(v, (e.get(v) || 0) + 1); m.set(k, e); }
const table = m => Object.fromEntries([...m].map(([k, e]) => [k, { 값종류: e.size, 상위: [...e].sort((a, b) => b[1] - a[1]).slice(0, 6) }]));

// 칸별로 '문구 붙은 상품' vs '아닌 상품' 값 분포 비교
function contrast(rows) { // rows: [{ name, fields: {k: v} }]
  const marked = rows.filter(r => MARK.test(r.name)), rest = rows.filter(r => !MARK.test(r.name));
  const keys = [...new Set(rows.flatMap(r => Object.keys(r.fields)))];
  const out = [];
  for (const k of keys) {
    const dist = list => { const m = new Map(); for (const r of list) { const v = k in r.fields ? r.fields[k] : '(없음)'; m.set(v, (m.get(v) || 0) + 1); } return [...m].sort((a, b) => b[1] - a[1]); };
    const a = dist(marked), b = dist(rest);
    if (a.length + b.length <= 1) continue;
    // 문구 상품의 최다 값이 나머지에서는 얼마나 드문지
    const top = a[0]; const topInRest = top ? (b.find(([v]) => v === top[0]) || [, 0])[1] : 0;
    out.push({ 칸: k, 문구상품: a.slice(0, 4), 나머지: b.slice(0, 4), 문구최다값: top ? top[0] : '', 문구중비율: top ? Math.round(100 * top[1] / marked.length) : 0, 나머지중비율: rest.length ? Math.round(100 * topInRest / rest.length) : 0 });
  }
  return { 문구상품수: marked.length, 나머지수: rest.length, 칸: out.sort((x, y) => (y.문구중비율 - y.나머지중비율) - (x.문구중비율 - x.나머지중비율)) };
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ locale: 'ko-KR', timezoneId: 'Asia/Seoul', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36' });

// 페이지 하나 열면서 그 페이지가 부르는 요청 전부 기록 (같은 사이트 것만 응답 본문까지)
async function openAndRecord(page, go, host) {
  const reqs = [];
  const onResp = async r => {
    try {
      const u = new URL(r.url()); if (!u.hostname.endsWith(host)) return;
      const t = r.request().resourceType(); if (!['xhr', 'fetch', 'document'].includes(t)) return;
      const ct = r.headers()['content-type'] || '';
      const rec = { type: t, method: r.request().method(), path: u.pathname, params: [...u.searchParams.keys()], post: (r.request().postData() || '').replace(/=[^&]*/g, '=…').slice(0, 200), status: r.status(), ct: ct.split(';')[0] };
      if (/json/.test(ct)) { try { rec.json = table(flatten(await r.json())); } catch {} }
      else if (/xml/.test(ct) || t !== 'document') { try { const x = await r.text(); rec.bytes = x.length; rec.head = x.replace(/\s+/g, ' ').slice(0, 200); } catch {} }
      reqs.push(rec);
    } catch {}
  };
  page.on('response', onResp);
  await go();
  await page.waitForLoadState('networkidle', { timeout: 20000 }).catch(() => {});
  await page.waitForTimeout(2500);
  page.off('response', onResp);
  return reqs;
}

// 상품 페이지 안의 정보: 숨은 입력칸, data 속성, 스크립트 안 변수, 글자 주변
const PAGE_INFO = () => {
  const SECRET = /tel|phone|hp|mobile|mail|addr|zip|post|ceo|rprs|chrg|charge|mngr|manager|staff|emp|^md|담당|전화|연락|주소|이메일|책임자/i;
  const hidden = [...document.querySelectorAll('input[type=hidden]')].map(e => [e.name || e.id || '(이름없음)', SECRET.test(e.name || e.id || '') ? '(가림)' : String(e.value).slice(0, 60)]);
  const data = []; for (const el of document.querySelectorAll('*')) for (const a of el.attributes) if (a.name.startsWith('data-') && a.value.length <= 40 && !/src|img|url|href/.test(a.name)) data.push(a.name + ':' + a.value);
  const dataTop = Object.entries(data.reduce((m, s) => (m[s] = (m[s] || 0) + 1, m), {})).sort((a, b) => b[1] - a[1]).slice(0, 80);
  // 스크립트 안의 "이름: 값" / "이름 = 값" (짧은 값만)
  const vars = [];
  for (const s of document.scripts) { const t = s.textContent || ''; for (const m of t.matchAll(/["']?([A-Za-z_][\w]{2,40})["']?\s*[:=]\s*["']([^"'\n]{0,40})["']/g)) if (!SECRET.test(m[1])) vars.push(m[1] + ':' + m[2]); }
  const varTop = [...new Set(vars)].slice(0, 300);
  const text = document.body.innerText.replace(/\s+/g, ' ');
  const around = k => { const out = []; let i = -1; while ((i = text.indexOf(k, i + 1)) >= 0 && out.length < 4) out.push(text.slice(Math.max(0, i - 50), i + 90)); return out; };
  const words = ['방송에서만', '방송중', '방송 중', 'TV상품', 'TV 상품', '방송상품', 'ARS', '구매가능', '구성', '본상품', '추가구성', '상품정보제공고시', '제품명', '품명', '할인', '무이자', '적립', '사은품'];
  return { title: document.title, path: location.pathname, params: [...new URLSearchParams(location.search).keys()], hidden, dataTop, varTop, around: Object.fromEntries(words.map(w => [w, around(w)]).filter(([, v]) => v.length)) };
};

const report = {};
const md = [];

// ======================= 홈앤 =======================
if (SITE === 'all' || SITE === 'hns') {
  const page = await ctx.newPage();
  const R = report.hns = { site: '홈앤' };
  // 1) 편성표 화면이 부르는 요청
  R.scheduleReqs = await openAndRecord(page, () => page.goto('https://www.hnsmall.com/display/tvschedule', { waitUntil: 'domcontentloaded', timeout: 45000 }), 'hnsmall.com');
  // 화면 속 방송 칸·상품 (화면에 그려진 것 그대로)
  R.schedule = await page.evaluate((MARKsrc) => {
    const MARK = new RegExp(MARKsrc);
    const slots = [...document.querySelectorAll('li.item')].filter(li => li.querySelector('.live-time'));
    return slots.map(li => {
      const time = li.querySelector('.live-time').textContent.replace(/\s+/g, ' ').trim().slice(0, 30);
      const prods = [];
      for (const el of li.querySelectorAll('[onclick*="goGoods("]')) {
        const m = (el.getAttribute('onclick') || '').match(/goGoods\(([^)]*)\)/); if (!m) continue;
        const args = m[1].split(',').map(s => s.trim().replace(/^['"]|['"]$/g, ''));
        const box = el.closest('.sub-prd') ? 'sub-prd' : el.closest('.prd-box') ? 'prd-box' : '(기타)';
        const name = (el.textContent || el.querySelector('img')?.alt || '').replace(/\s+/g, ' ').trim().slice(0, 120);
        const cls = []; let e = el; while (e && e !== li) { cls.push(...e.classList); e = e.parentElement; }
        prods.push({ args, box, name, marked: MARK.test(name), classes: [...new Set(cls)].slice(0, 20) });
      }
      const seen = new Set(); return { time, prods: prods.filter(p => p.args[0] && !seen.has(p.args[0]) && seen.add(p.args[0])) };
    }).filter(s => s.prods.length);
  }, MARK.source);
  // goGoods 인자 개수·모양 (추측하지 않고 기록)
  R.goGoodsArgs = [...new Set(R.schedule.flatMap(s => s.prods.map(p => p.args.length + '개: ' + p.args.map(a => /^\d+$/.test(a) ? '숫자' + a.length + '자리' : a ? '글자' : '빈칸').join(','))))];
  // 2) 상품 고르기: 문구 붙은 메인/서브, 문구 없는 메인/서브 골고루
  const all = R.schedule.flatMap(s => s.prods.map((p, i) => ({ ...p, time: s.time, idx: i, slotN: s.prods.length })));
  const pick = []; const want = [[p => p.marked && p.box === 'prd-box', 3], [p => p.marked && p.box === 'sub-prd', 3], [p => !p.marked && p.box === 'prd-box' && p.slotN > 1, 3], [p => !p.marked && p.box === 'sub-prd', 3]];
  for (const [f, n] of want) pick.push(...all.filter(p => f(p) && !pick.includes(p)).slice(0, n));
  R.products = [];
  let template = null;
  for (const p of pick) {
    const rec = { code: p.args[0], name: p.name, box: p.box, marked: p.marked, time: p.time, idx: p.idx, slotN: p.slotN };
    try {
      if (!template) {
        // 첫 상품은 편성표에서 실제로 눌러서 주소를 확인
        await page.goto('https://www.hnsmall.com/display/tvschedule', { waitUntil: 'domcontentloaded', timeout: 45000 }); await page.waitForTimeout(2500);
        rec.reqs = await openAndRecord(page, async () => {
          await Promise.all([page.waitForURL(u => !/tvschedule/.test(u.pathname), { timeout: 20000 }), page.evaluate(code => { const el = [...document.querySelectorAll('[onclick*="goGoods("]')].find(e => e.getAttribute('onclick').includes(code)); el && el.click(); }, p.args[0])]);
        }, 'hnsmall.com');
        const u = new URL(page.url());
        template = { path: u.pathname, codeParam: [...u.searchParams].find(([, v]) => v === p.args[0])?.[0] || null, otherParams: [...u.searchParams.keys()].filter(k => u.searchParams.get(k) !== p.args[0]) };
        R.productUrlFromClick = template;
      } else {
        const url = `https://www.hnsmall.com${template.path}?${template.codeParam}=${p.args[0]}`;
        rec.reqs = await openAndRecord(page, () => page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 }), 'hnsmall.com');
      }
      rec.info = await page.evaluate(PAGE_INFO);
    } catch (e) { rec.err = String(e).slice(0, 160); }
    R.products.push(rec);
  }
  // 3) 문구 상품 vs 나머지: 숨은 입력칸 + 스크립트 변수
  R.contrast = contrast(R.products.filter(p => p.info).map(p => ({ name: p.name, fields: Object.fromEntries([...p.info.hidden.map(([k, v]) => ['hidden.' + k, v]), ...p.info.varTop.map(s => { const i = s.indexOf(':'); return ['var.' + s.slice(0, i), s.slice(i + 1)]; })]) })));
  await page.close();
  fs.writeFileSync('probe/deep/hns.json', JSON.stringify(R, null, 1));
  console.log('홈앤 끝', R.schedule.length, '칸', R.products.length, '상품');
}

// ======================= 공영 =======================
if (SITE === 'all' || SITE === 'gong') {
  const page = await ctx.newPage();
  const R = report.gong = { site: '공영' };
  // 편성표 화면 주소는 첫 화면의 '편성표' 링크를 눌러서 찾는다
  await page.goto('https://www.gongyoungshop.kr/', { waitUntil: 'domcontentloaded', timeout: 45000 }); await page.waitForTimeout(2500);
  R.scheduleLinks = await page.evaluate(() => [...document.querySelectorAll('a')].filter(a => /편성표/.test(a.textContent)).map(a => ({ text: a.textContent.replace(/\s+/g, ' ').trim().slice(0, 20), href: a.getAttribute('href'), onclick: (a.getAttribute('onclick') || '').slice(0, 80) })).slice(0, 6));
  const link = R.scheduleLinks.find(l => l.href && !/^#|javascript/i.test(l.href));
  R.scheduleReqs = await openAndRecord(page, async () => {
    if (link) await page.goto(new URL(link.href, 'https://www.gongyoungshop.kr/').href, { waitUntil: 'domcontentloaded', timeout: 45000 });
    else await page.evaluate(() => { const a = [...document.querySelectorAll('a')].find(a => /편성표/.test(a.textContent)); a && a.click(); });
  }, 'gongyoungshop.kr');
  R.schedulePage = { path: new URL(page.url()).pathname, params: [...new URL(page.url()).searchParams.keys()] };
  // 편성 XML (화면이 부른 요청 중 prdList가 든 것) 원본을 다시 받아 칸 전부 펼치기
  const xmlReq = R.scheduleReqs.find(r => /prdList/.test(r.head || ''));
  R.xmlSource = xmlReq ? { path: xmlReq.path, method: xmlReq.method, post: xmlReq.post } : null;
  let xml = '';
  if (xmlReq) {
    const ymd = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10).replace(/-/g, '');
    xml = await page.evaluate(async ({ path, ymd }) => { const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' }, body: 'brcStdDate=' + ymd }); return r.text(); }, { path: xmlReq.path, ymd });
  }
  const rows = [...xml.matchAll(/<prdList>([\s\S]*?)<\/prdList>/g)].map(m => Object.fromEntries([...m[1].matchAll(/<([A-Za-z0-9_]+)>([\s\S]*?)<\/\1>/g)].map(t => [t[1], t[2].replace(/<!\[CDATA\[|\]\]>/g, '').trim()])));
  R.xmlRows = rows.length;
  R.xmlFields = table(flatten(rows.map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, mask(k, v)])))));
  // 방송 칸별 묶음: 무엇으로 묶이는지 후보 칸마다 칸 수·칸당 상품 수
  R.groupBy = ['brcBgnDtm', 'brcPgmSchdgId', 'brcPgmId'].filter(k => rows.some(r => k in r)).map(k => { const g = new Map(); for (const r of rows) g.set(r[k], (g.get(r[k]) || 0) + 1); return { 칸: k, 묶음수: g.size, 묶음당상품: [...g.values()].reduce((m, n) => (m[n] = (m[n] || 0) + 1, m), {}) }; });
  // 이름 칸 후보: 값이 글자인 칸 중 상품명처럼 보이는 것 (비어 있는 비율 포함)
  R.nameLike = Object.keys(rows[0] || {}).filter(k => /nm|name/i.test(k)).map(k => ({ 칸: k, 빈칸: rows.filter(r => !r[k]).length, 예: rows.slice(0, 3).map(r => (r[k] || '').slice(0, 40)) }));
  // 화면에 그려진 상품 (상품코드가 XML prdId와 맞는 요소)
  const ids = new Set(rows.map(r => r.prdId).filter(Boolean));
  R.domProducts = await page.evaluate(ids => {
    const out = [];
    for (const el of document.querySelectorAll('a, [onclick]')) {
      const s = (el.getAttribute('href') || '') + ' ' + (el.getAttribute('onclick') || '');
      const id = [...ids].find(i => s.includes(i)); if (!id) continue;
      out.push({ id, href: el.getAttribute('href'), onclick: (el.getAttribute('onclick') || '').slice(0, 120), name: (el.textContent || el.querySelector('img')?.alt || '').replace(/\s+/g, ' ').trim().slice(0, 120) });
    }
    const seen = new Set(); return out.filter(o => !seen.has(o.id) && seen.add(o.id));
  }, [...ids]);
  // 상품 고르기: 화면 이름 기준 문구/비문구, 순번(prdBrcSeq) 1 / 2 이상 골고루
  const seqOf = id => (rows.find(r => r.prdId === id) || {}).prdBrcSeq;
  const cands = R.domProducts.map(d => ({ ...d, marked: MARK.test(d.name), seq: seqOf(d.id) }));
  const pick = []; for (const [f, n] of [[c => c.marked && c.seq === '1', 3], [c => c.marked && c.seq !== '1', 3], [c => !c.marked && c.seq === '1', 3], [c => !c.marked && c.seq !== '1', 3]]) pick.push(...cands.filter(c => f(c) && !pick.includes(c)).slice(0, n));
  R.products = []; let template = null;
  for (const c of pick) {
    const rec = { code: c.id, name: c.name, marked: c.marked, prdBrcSeq: c.seq };
    try {
      if (!template) {
        rec.reqs = await openAndRecord(page, async () => {
          const before = page.url();
          await page.evaluate(id => { const el = [...document.querySelectorAll('a, [onclick]')].find(e => ((e.getAttribute('href') || '') + (e.getAttribute('onclick') || '')).includes(id)); el && el.click(); }, c.id);
          await page.waitForURL(u => u.href !== before, { timeout: 20000 });
        }, 'gongyoungshop.kr');
        const u = new URL(page.url());
        template = { path: u.pathname, codeParam: [...u.searchParams].find(([, v]) => v === c.id)?.[0] || null, codeInPath: u.pathname.includes(c.id), otherParams: [...u.searchParams.keys()] };
        R.productUrlFromClick = template;
      } else {
        const url = template.codeInPath ? `https://www.gongyoungshop.kr${template.path.replace(pick[0].id, c.id)}` : `https://www.gongyoungshop.kr${template.path}?${template.codeParam}=${c.id}`;
        rec.reqs = await openAndRecord(page, () => page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 }), 'gongyoungshop.kr');
      }
      rec.info = await page.evaluate(PAGE_INFO);
      rec.xml = Object.fromEntries(Object.entries(rows.find(r => r.prdId === c.id) || {}).map(([k, v]) => [k, mask(k, String(v).slice(0, 40))]));
    } catch (e) { rec.err = String(e).slice(0, 160); }
    R.products.push(rec);
  }
  R.contrastXml = contrast(cands.map(c => ({ name: c.name, fields: Object.fromEntries(Object.entries(rows.find(r => r.prdId === c.id) || {}).map(([k, v]) => [k, String(v).slice(0, 30)])) })));
  R.contrastPage = contrast(R.products.filter(p => p.info).map(p => ({ name: p.name, fields: Object.fromEntries([...p.info.hidden.map(([k, v]) => ['hidden.' + k, v]), ...p.info.varTop.map(s => { const i = s.indexOf(':'); return ['var.' + s.slice(0, i), s.slice(i + 1)]; })]) })));
  await page.close();
  fs.writeFileSync('probe/deep/gong.json', JSON.stringify(R, null, 1));
  console.log('공영 끝', rows.length, '행', R.products.length, '상품');
}
await browser.close();
