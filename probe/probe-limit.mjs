// 시험용(실제 보드와 무관): 홈쇼핑사 상품 페이지 원본(HTML·스크립트)과 페이지가 불러오는 데이터(JSON)에
// '방송 중에만 구매 / 주문 가능 시각' 같은 값이 있는지 찾기. 결과는 probe 브랜치 probe/limit 에만 저장
import fs from 'fs';
import { chromium } from 'playwright';
const SKIP = new Set(['gsshop', 'gsmyshop', 'hmall', 'hmallplus', 'kshop', 'kshopplus', 'shopnt']);
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const day = k => { const d = new Date(Date.now() + 9 * 3600e3); d.setUTCDate(d.getUTCDate() + k); return d.toISOString().slice(0, 10); };
const load = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')).items || []; } catch (e) { return []; } };
const items = [0, 1].flatMap(k => [...load(`data/${day(k)}.json`), ...load(`data/t-${day(k)}.json`)]);
const byCh = {};
for (const i of items) { if (SKIP.has(i.ch) || !i.u) continue; (byCh[i.ch] ||= []).push(i); }
const pick = Object.entries(byCh).flatMap(([ch, l]) => { l = l.filter(i => !/보험|렌탈|상담|상조/.test(i.n)); const hot = l.filter(i => /방송에서만|방송중|방송 중|방송한정|더\)|더!/.test(i.n)); return [...hot, ...l.filter(i => !hot.includes(i))].slice(0, 2); });
const KW = /(방송\s*중에만|방송\s*시간에만|방송\s*중\s*(?:구매|주문|한정)|방송\s*한정|방송\s*종료\s*(?:후|시)|방송\s*상품|TV\s*방송|ON\s*AIR|onair|on_air|brdc\w*|bcast\w*|brdct\w*|broad\w*|live(?:Yn|Flag|Yn|Cd|Gb)\w*|tvOnly\w*|주문\s*가능\s*시간|판매\s*(?:시작|종료)\s*(?:시간|일시)?|sale(?:Start|End|Strt|Bgn)\w*|ord(?:Start|End|Strt|Bgn|Poss)\w*|sl(?:Strt|End)\w*|dispStrt\w*|dispEnd\w*)/gi;
const ctx = (t, max = 60) => { const out = []; const seen = new Set(); for (const m of t.matchAll(KW)) { const s = t.slice(Math.max(0, m.index - 90), Math.min(t.length, m.index + 140)).replace(/\s+/g, ' '); const k = m[0].toLowerCase() + s.slice(80, 120); if (seen.has(k)) continue; seen.add(k); out.push(s); if (out.length >= max) break; } return out; };
fs.mkdirSync('probe/limit', { recursive: true });
const browser = await chromium.launch();
const bctx = await browser.newContext({ userAgent: UA, viewport: { width: 390, height: 844 }, isMobile: true, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
const sum = [];
for (const it of pick) {
  const r = { ch: it.ch, code: it.c, name: it.n, when: `${it.d} ${it.s}~${it.e}`, url: it.u };
  try { const ac = new AbortController(); setTimeout(() => ac.abort(), 20000);
    const res = await fetch(it.u, { headers: { 'user-agent': UA, 'accept-language': 'ko-KR' }, redirect: 'follow', signal: ac.signal });
    const html = await res.text(); r.html = { status: res.status, final: res.url, bytes: html.length, hits: ctx(html) };
  } catch (e) { r.html = { error: String(e).slice(0, 150) }; }
  const p = await bctx.newPage(); const js = [];
  p.on('response', async resp => { try { const ct = resp.headers()['content-type'] || ''; if (!/json|javascript|text\/plain/.test(ct)) return; if (/\.js(\?|$)/.test(resp.url()) && !/api|ajax/i.test(resp.url())) return; const t = await resp.text(); const h = ctx(t, 25); if (h.length) js.push({ url: resp.url().slice(0, 180), bytes: t.length, hits: h }); } catch (e) {} });
  try { await p.goto(it.u, { waitUntil: 'domcontentloaded', timeout: 30000 }); await p.waitForTimeout(6000);
    const html2 = await p.content(); r.dom = { final: p.url(), bytes: html2.length, hits: ctx(html2, 40), text: ctx(await p.evaluate(() => document.body ? document.body.innerText : ''), 20) };
  } catch (e) { r.dom = { error: String(e).slice(0, 150) }; }
  r.json = js.slice(0, 15); await p.close();
  fs.writeFileSync(`probe/limit/${it.ch}_${it.c || 'x'}.json`, JSON.stringify(r, null, 1));
  sum.push(`| ${it.ch} | ${it.n.slice(0, 30)} | ${r.html?.status ?? r.html?.error?.slice(0, 20)} | ${r.html?.hits?.length ?? '-'} | ${r.dom?.hits?.length ?? '-'} | ${r.dom?.text?.length ?? '-'} | ${js.length} |`);
  console.log(sum.at(-1));
}
await browser.close();
fs.writeFileSync('probe/limit/summary.md', `| 채널 | 상품 | HTML | HTML 단서 | 화면 원본 단서 | 화면 글자 단서 | 데이터(JSON) 단서 |\n|---|---|---|---|---|---|---|\n${sum.join('\n')}\n`);
