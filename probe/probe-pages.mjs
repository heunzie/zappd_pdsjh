// 시험용(실제 보드와 무관): 홈쇼핑사 상품 페이지에서 '방송 중 구성' 정보가 글자로 나오는지 확인
// GS샵·현대홈쇼핑은 해외 접속 차단이라 제외. 결과는 probe 브랜치의 probe/out 에만 저장
import fs from 'fs';
import { chromium } from 'playwright';
const SKIP = new Set(['gsshop', 'gsmyshop', 'hmall', 'hmallplus', 'cjmall', 'cjmallplus', 'kshop', 'kshopplus', 'shopnt']);
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const KST = new Date(Date.now() + 9 * 3600e3); KST.setUTCDate(KST.getUTCDate() + 1);
const day = KST.toISOString().slice(0, 10);
const load = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')).items || []; } catch (e) { return []; } };
const items = [...load(`data/${day}.json`), ...load(`data/t-${day}.json`)];
const byCh = {};
for (const i of items) { if (SKIP.has(i.ch) || !i.c || !i.u) continue; (byCh[i.ch] ||= []).push(i); }
const pick = Object.entries(byCh).flatMap(([ch, l]) => { l = l.filter(i => !/보험|렌탈|상담/.test(i.n)); const hot = l.filter(i => /방송에서만|방송중|추가|더\b|증정|사은|총\s*\d/.test(i.n)); return [...hot, ...l.filter(i => i.lo && !hot.includes(i))].slice(0, 2); });
const KW = /(방송\s*(?:중|에서만|혜택|구성|특가)|구성\s*(?:정보|내용|품|:)|상품\s*구성|세트\s*구성|총\s*\d+\s*[가-힣a-zA-Z]+|사은품|증정|추가\s*(?:증정|구성)|\+\s*\d+\s*[가-힣]+\s*더|최다\s*구성|특별\s*구성)/g;
const snips = (t, max = 25) => { const out = []; for (const m of t.matchAll(KW)) { const a = Math.max(0, m.index - 70), b = Math.min(t.length, m.index + 110); out.push(t.slice(a, b).replace(/\s+/g, ' ')); if (out.length >= max) break; } return [...new Set(out)]; };
const strip = h => h.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
fs.mkdirSync('probe/out', { recursive: true });
const browser = await chromium.launch();
const ctx = await browser.newContext({ userAgent: UA, viewport: { width: 390, height: 844 }, isMobile: true, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
const summary = [];
for (const it of pick) {
  const r = { ch: it.ch, code: it.c, name: it.n, url: it.u };
  try {
    const ac = new AbortController(); const tm = setTimeout(() => ac.abort(), 20000);
    const res = await fetch(it.u, { headers: { 'user-agent': UA, 'accept-language': 'ko-KR,ko;q=0.9' }, redirect: 'follow', signal: ac.signal }); clearTimeout(tm);
    const html = await res.text();
    r.fetch = { status: res.status, final: res.url, bytes: html.length, title: (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]?.trim().slice(0, 120),
      og: (html.match(/property="og:description"\s+content="([^"]*)"/i) || [])[1]?.slice(0, 200),
      snips: snips(strip(html)), full: strip(html).slice(0, 40000), apis: [...new Set([...html.matchAll(/["'`]((?:https?:\/\/[^"'`\s]+)?\/[\w\-\/.]*(?:api|ajax|json)[\w\-\/.?=&]{0,80})["'`]/gi)].map(m => m[1]))].slice(0, 25) };
  } catch (e) { r.fetch = { error: String(e).slice(0, 200) }; }
  const p = await ctx.newPage(); const xhr = [];
  p.on('response', async resp => { try { const ct = resp.headers()['content-type'] || ''; if (!/json/.test(ct)) return; const t = await resp.text(); const s = snips(t, 6); xhr.push({ url: resp.url().slice(0, 200), bytes: t.length, snips: s }); } catch (e) {} });
  try {
    await p.goto(it.u, { waitUntil: 'domcontentloaded', timeout: 30000 }); await p.waitForTimeout(6000);
    for (let k = 0; k < 6; k++) { await p.mouse.wheel(0, 1500); await p.waitForTimeout(500); }
    const text = await p.evaluate(() => document.body ? document.body.innerText : '');
    const imgs = await p.evaluate(() => [...document.images].filter(i => i.naturalWidth >= 600).length);
    r.render = { final: p.url(), textLen: text.length, bigImages: imgs, snips: snips(text), head: text.slice(0, 600).replace(/\s+/g, ' '), full: text.replace(/[ \t]+/g, ' ').slice(0, 40000),
      xhr: xhr.filter(x => x.snips.length).slice(0, 10), xhrCount: xhr.length };
  } catch (e) { r.render = { error: String(e).slice(0, 200) }; }
  await p.close();
  fs.writeFileSync(`probe/out/${it.ch}_${it.c}.json`, JSON.stringify(r, null, 1));
  summary.push(`| ${it.ch} | ${it.c} | ${r.fetch?.status ?? r.fetch?.error?.slice(0, 30)} | ${r.fetch?.snips?.length ?? '-'} | ${r.render?.textLen ?? r.render?.error?.slice(0, 30)} | ${r.render?.snips?.length ?? '-'} | ${r.render?.xhr?.length ?? '-'} | ${r.render?.bigImages ?? '-'} |`);
  console.log(summary.at(-1));
}
await browser.close();
fs.writeFileSync('probe/summary.md', `# 상품 페이지 시험 ${day}\n\n| 채널 | 상품 | HTML 상태 | HTML 구성단서 | 렌더 글자수 | 렌더 구성단서 | JSON 응답 중 단서 | 큰 이미지 |\n|---|---|---|---|---|---|---|---|\n${summary.join('\n')}\n`);
