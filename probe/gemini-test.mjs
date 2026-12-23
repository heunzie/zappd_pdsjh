// Gemini 2.5 Flash-Lite(결제 수단 없는 무료 등급) + 구글 검색 연결로 종편 회차 요약이 되는지 시험 (읽기 전용)
// 키: GitHub Secrets GEMINI_API_KEY (헤더로만 보냄, 결과·로그에 남기지 않음)
// 출력: probe/gemini/test.json, probe/gemini/test.md
import fs from 'node:fs';
const KEY = process.env.GEMINI_API_KEY || '';
const API = 'https://generativelanguage.googleapis.com/v1beta';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const out = { at: new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16), keyPresent: !!KEY, models: null, tests: [] };
fs.mkdirSync('probe/gemini', { recursive: true });
const save = () => {
  fs.writeFileSync('probe/gemini/test.json', JSON.stringify(out, null, 1));
  let md = `# Gemini 시험 ${out.at}\n\n- 키 있음: ${out.keyPresent}\n- 쓴 모델: ${out.model || '-'}\n- 모델 목록 확인: ${out.models ? out.models.join(', ') : out.modelsErr || '-'}\n- 결과: 성공 ${out.tests.filter(t => t.ok).length} / ${out.tests.length}, 오류 ${JSON.stringify(out.errors || {})}\n\n| 회차 | 지금(다음) | Gemini 한 줄 | 방영일 | 출처 |\n|---|---|---|---|---|\n`;
  for (const t of out.tests) md += `| ${t.key} | ${(t.daum || '(없음)').replace(/\|/g, '/')} | ${(t.parsed?.한줄 || t.err || '').replace(/\|/g, '/').replace(/\n/g, ' ')} | ${t.parsed?.방영일 || ''} | ${(t.sources || []).slice(0, 2).map(s => s.title).join(', ').replace(/\|/g, '/')} |\n`;
  fs.writeFileSync('probe/gemini/test.md', md);
};
if (!KEY) { out.note = 'GitHub Secrets에 GEMINI_API_KEY가 없음'; save(); console.log(out.note); process.exit(0); }
const H = { 'x-goog-api-key': KEY, 'Content-Type': 'application/json' };

// 1) 이 키로 쓸 수 있는 모델 목록 (이름 추측하지 않음)
try {
  const r = await fetch(`${API}/models?pageSize=200`, { headers: H }); const j = await r.json();
  if (!r.ok) out.modelsErr = `${r.status} ${j?.error?.status || ''} ${String(j?.error?.message || '').slice(0, 160)}`;
  out.models = (j.models || []).map(m => m.name.replace('models/', '')).filter(n => /flash/i.test(n));
} catch (e) { out.modelsErr = String(e).slice(0, 120); }
const CASES = (process.env.CASES || 'gemini-2.5-flash:search,gemini-3.5-flash-lite:search,gemini-3.5-flash-lite:plain').split(',').map(x => { const [model, mode] = x.split(':'); return { model, search: mode === 'search' }; });
out.cases = CASES.map(c => ({ ...c, inList: (out.models || []).includes(c.model) }));
out.model = CASES.map(c => c.model + (c.search ? '+검색' : '')).join(', ');

// 2) 시험할 회차: 최근 것 중 다음에서 줄거리 찾은 10개 + 못 찾은 10개
const ep = JSON.parse(fs.readFileSync('data/episodes.json', 'utf8'));
const recent = Object.entries(ep).filter(([, v]) => (v.air || '') >= '2026-12-16' || (v.tried || '') >= '2026-12-22');
const pick0 = [...recent.filter(([, v]) => v.line).slice(4, 5), ...recent.filter(([, v]) => !v.line).slice(0, 1)];
const pick = CASES.flatMap(c => pick0.map(p => ({ c, p })));
const PROMPT = (ch, title, n) => `한국 방송 채널 ${ch}의 프로그램 "${title}" ${n}회에 대해 구글 검색으로 확인한 내용만 사용해 답하세요.
반드시 아래 JSON 한 개만 출력하세요(설명 문장 금지).
{"회차확인": true/false (검색 결과에서 '${n}회' 또는 그 회차의 방영일을 직접 확인했으면 true),
 "방영일": "YYYY-MM-DD 또는 빈칸",
 "주제": "그 회차 주제 한 구절(30자 이내) 또는 빈칸",
 "출연진": "출연자·게스트와 사연 한 구절(60자 이내) 또는 빈칸",
 "한줄": "그 회차 내용 한 문장(70자 이내) 또는 빈칸"}
확인되지 않은 내용은 지어내지 말고 빈칸으로 두세요.`;
out.errors = {};
for (const { c, p: [key, v] } of pick) {
  const [ch, rest] = key.split('|'); const m = rest.match(/^(.*\S)\s+(\d+)회$/); if (!m) continue;
  const t = { key: `${key} [${c.model}${c.search ? '+검색' : ''}]`, model: c.model, search: c.search, daum: v.line || '', daumAir: v.air || '' };
  const t0 = Date.now();
  try {
    const r = await fetch(`${API}/models/${c.model}:generateContent`, { method: 'POST', headers: H, body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: PROMPT(ch, m[1], m[2]) }] }], ...(c.search ? { tools: [{ google_search: {} }] } : {}), generationConfig: { temperature: 0 } }) });
    const j = await r.json();
    t.status = r.status; t.ms = Date.now() - t0;
    if (!r.ok) { t.err = `${r.status} ${j?.error?.status || ''} ${String(j?.error?.message || '').slice(0, 200)}`; out.errors[r.status] = (out.errors[r.status] || 0) + 1; }
    else {
      const c = j.candidates?.[0] || {};
      t.text = (c.content?.parts || []).map(p => p.text || '').join('').slice(0, 800);
      const g = c.groundingMetadata || {};
      t.queries = g.webSearchQueries || [];
      t.sources = (g.groundingChunks || []).map(x => ({ title: x.web?.title || '', uri: x.web?.uri || '' })).slice(0, 6);
      t.usage = j.usageMetadata || null;
      try { t.parsed = JSON.parse((t.text.match(/\{[\s\S]*\}/) || [])[0]); } catch { t.parsed = null; }
      t.ok = !!t.parsed;
    }
  } catch (e) { t.err = String(e).slice(0, 120); }
  out.tests.push(t); save();
  await sleep(7000); // 분당 요청 한도를 넘지 않게
}
save();
console.log('done', out.tests.length, JSON.stringify(out.errors));
