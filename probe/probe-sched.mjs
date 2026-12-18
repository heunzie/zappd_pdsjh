// 시험용(실제 보드와 무관): 각 홈쇼핑 편성표 페이지가 불러오는 데이터 요청 잡기. 결과는 probe 브랜치 probe/sched 에만
import fs from 'fs';
import { chromium } from 'playwright';
const OUT = 'probe/sched'; fs.mkdirSync(OUT, { recursive: true });
const kst = k => { const d = new Date(Date.now() + 9 * 3600e3 + k * 864e5); return d.toISOString().slice(0, 10); };
const D = kst(0), Y = D.replace(/-/g, '');
const SITES = {
  cj: ['https://display.cjonstyle.com/m/tv/tvSchedule', 'https://www.cjonstyle.com/', /편성|schedule/i],
  lotte: ['https://m.lotteimall.com/main/schedule.lotte', 'https://www.lotteimall.com/', /편성|schedule/i],
  hmall: ['https://www.hmall.com/md/dpa/tvSchedule', 'https://www.hmall.com/', /편성|schedule/i],
  gs: ['https://www.gsshop.com/shop/tv/tvScheduleMain.gs', 'https://www.gsshop.com/', /편성|schedule/i],
  hns: ['https://www.hnsmall.com/display/tvtable', 'https://www.hnsmall.com/', /편성|tvtable|schedule/i],
  skstoa: ['https://www.skstoa.com/tv_schedule', 'https://www.skstoa.com/', /편성|schedule/i],
  ssg: ['https://www.shinsegaetvshopping.com/broadcast/schedule', 'https://www.shinsegaetvshopping.com/', /편성|schedule/i],
  wshop: ['https://www.wshop.co.kr/broadcast/schedule', 'https://www.wshop.co.kr/', /편성|schedule/i],
};
// CJ 채널 파라미터 직접 시험
const DIRECT = [];
for (const bt of ['live', 'plus', 'data', 'tcommerce', 'shopplus', 'PLUS', 'DATA', 'onstyleplus']) DIRECT.push(['cj-broadType=' + bt, `https://display.cjonstyle.com/c/rest/tv/tvSchedule?bdDt=${Y}&isMobile=false&broadType=${bt}&isEmployee=false`]);
for (const q of ['', '&chnlCd=1', '&chnlCd=2', '&bdType=onetv', '&mediaCd=onetv', '&chl=2', '&channel=onetv', '&type=onetv']) DIRECT.push(['lotte' + q, `https://www.lotteimall.com/main/scheduleLive.lotte?bdDate=${Y}&date=${D}${q}`]);
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0 Safari/537.36';
const sum = { direct: [], sites: {} };
for (const [k, u] of DIRECT) {
  try { const r = await fetch(u, { headers: { 'user-agent': UA, referer: u.split('/').slice(0, 3).join('/') + '/' } }); const t = await r.text();
    const chans = [...new Set([...t.matchAll(/"(?:broadType|chnlCd|bdChnlCd|chanlCd|channelCd|chnCd|bdType|tvType|mediaCd|chlNm|chnlNm|broadTypeNm)"\s*:\s*"([^"]{0,30})"/g)].map(m => m[0]))].slice(0, 12);
    const firstNames = [...t.matchAll(/"(?:itemNm|goodsNm|goods_nm|prdNm|productNm|bdNm)"\s*:\s*"([^"]{0,40})"/g)].slice(0, 3).map(m => m[1]);
    sum.direct.push({ k, status: r.status, bytes: t.length, chans, firstNames }); fs.writeFileSync(`${OUT}/direct-${k.replace(/[^a-z0-9=_-]/gi, '_')}.txt`, t.slice(0, 60000));
  } catch (e) { sum.direct.push({ k, error: String(e).slice(0, 120) }); }
}
const b = await chromium.launch();
for (const [name, [url, home, re]] of Object.entries(SITES)) {
  const ctx = await b.newContext({ userAgent: UA, locale: 'ko-KR', timezoneId: 'Asia/Seoul', viewport: { width: 1400, height: 900 } });
  const p = await ctx.newPage(); const reqs = []; let n = 0;
  p.on('response', async r => { try { const rq = r.request(); const rt = rq.resourceType(); if (!['xhr', 'fetch', 'document', 'script'].includes(rt)) return; const ct = r.headers()['content-type'] || ''; if (rt === 'script' && !/json/.test(ct)) return; const t = await r.text(); if (rt === 'document' && t.length < 500) return;
    const look = /편성|방송|bd_?dt|bdDt|brdc|broad|schedule|onair|live/i.test(r.url() + t.slice(0, 3000));
    const f = `${name}-${String(++n).padStart(2, '0')}.txt`; if (look || rt !== 'script') fs.writeFileSync(`${OUT}/${f}`, `${rq.method()} ${r.url()}\n${rq.postData() || ''}\n\n${t.slice(0, 80000)}`);
    reqs.push({ f, rt, st: r.status(), m: rq.method(), u: r.url().slice(0, 220), post: (rq.postData() || '').slice(0, 200), ct: ct.slice(0, 40), bytes: t.length, look }); } catch (e) {} });
  const s = { tried: [] };
  for (const u of [url, home]) {
    try { const r = await p.goto(u, { waitUntil: 'domcontentloaded', timeout: 30000 }); await p.waitForTimeout(6000); s.tried.push({ u, status: r && r.status(), final: p.url(), title: (await p.title()).slice(0, 60), text: (await p.evaluate(() => document.body ? document.body.innerText.slice(0, 300) : '')).replace(/\s+/g, ' ') });
      if (u === home) { const links = await p.evaluate(src => [...document.querySelectorAll('a')].map(a => [a.innerText.trim().slice(0, 20), a.href]).filter(([t, h]) => new RegExp(src, 'i').test(t + ' ' + h)).slice(0, 15), re.source); s.links = links;
        const target = links.find(([t, h]) => /편성/.test(t) && /^http/.test(h)) || links.find(([, h]) => /schedule|tvtable|편성/i.test(h));
        if (target) { const r2 = await p.goto(target[1], { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(e => null); await p.waitForTimeout(7000); s.tried.push({ u: target[1], status: r2 && r2.status(), final: p.url(), title: (await p.title()).slice(0, 60), text: (await p.evaluate(() => document.body ? document.body.innerText.slice(0, 400) : '')).replace(/\s+/g, ' ') });
          // 채널 탭 (플러스/마이샵/원티비/샵플러스) 눌러보기
          for (const t of ['플러스', 'PLUS', 'Plus', 'MY SHOP', '마이샵', 'OneTV', '원티비', 'ONE TV', '+Shop', '샵플러스', '데이터']) { try { const el = p.getByText(t, { exact: false }).first(); if (await el.isVisible({ timeout: 600 })) { await el.click({ timeout: 1500 }); await p.waitForTimeout(3000); s.clicked = (s.clicked || []).concat(t); } } catch (e) {} }
        } }
    } catch (e) { s.tried.push({ u, error: String(e).slice(0, 150) }); }
  }
  s.reqs = reqs.filter(r => r.rt !== 'script' || r.look); sum.sites[name] = s; await ctx.close();
  console.log(name, s.tried.map(t => t.status || t.error?.slice(0, 40)), reqs.length);
}
await b.close();
fs.writeFileSync(`${OUT}/summary.json`, JSON.stringify(sum, null, 1));
