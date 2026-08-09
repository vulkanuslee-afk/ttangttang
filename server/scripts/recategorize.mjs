#!/usr/bin/env node
/**
 * 이미 요약된 법안을 새 18개 분류 체계로 다시 태깅한다.
 * gist(한 줄 요지)를 근거로 재분류하므로 제안이유 원문 없이도 가능.
 *   node recategorize.mjs submit
 *   node recategorize.mjs poll
 *   node recategorize.mjs collect   → summaries.json 의 cats 갱신
 * 키: ANTHROPIC_API_KEY
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const KEY = process.env.ANTHROPIC_API_KEY;
if (!KEY) { console.error('ANTHROPIC_API_KEY 가 없습니다.'); process.exit(1); }
const MODEL = 'claude-haiku-4-5-20251001';
const API = 'https://api.anthropic.com/v1';
const H = { 'x-api-key': KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' };
const OUT = path.join(process.cwd(), 'data') + path.sep;

const CATS = ['집·전월세','부동산·재건축','세금','돈·금융','일자리·노동','배달·플랫폼노동',
  '자영업·소상공인','이륜차·자동차','교통·대중교통','스마트폰·개인정보','건강·의료','복지·연금',
  '육아·보육','교육·학교','자격증·창업','환경·에너지','안전·재난','소비자·쇼핑'];

const SYSTEM = `국회 법률안을 아래 생활 분야로 분류한다. 법안명과 한 줄 요지를 보고, 일반 시민의 삶에서 어느 분야에 해당하는지 고른다.

분야 목록: ${CATS.join(', ')}

규칙
1. 목록에 있는 값만. 최대 3개.
2. 명확히 관련된 것만. 애매하면 적게, 정말 안 맞으면 빈 배열.
3. 형사·행정·외교·국방·정부조직 등 생활과 거리가 먼 법안은 빈 배열이 정상이다. 억지로 넣지 않는다.
4. 예: 관세법→[세금], 근로기준법→[일자리·노동], 장애인복지법→[복지·연금,건강·의료], 자동차관리법→[이륜차·자동차], 주택임대차보호법→[집·전월세]

JSON만 출력: {"cats":["분야"]}`;

async function submit() {
  if (!existsSync(OUT + 'summaries.json')) { console.error('summaries.json 없음'); process.exit(1); }
  const sums = JSON.parse(await readFile(OUT + 'summaries.json', 'utf8'));
  const bills = JSON.parse(await readFile(OUT + 'bills.json', 'utf8'));
  const nameById = Object.fromEntries(bills.map(b => [b.billId, b.name]));

  const todo = Object.entries(sums).filter(([, s]) => s.gist);
  console.log(`재분류 대상 ${todo.length}건 · 예상 $${(todo.length * 0.0008).toFixed(2)}`);

  const batches = [];
  for (let i = 0; i < todo.length; i += 5000) {
    const chunk = todo.slice(i, i + 5000);
    const requests = chunk.map(([id, s]) => ({
      custom_id: id,
      params: { model: MODEL, max_tokens: 200, system: SYSTEM,
        messages: [{ role: 'user', content: `법안명: ${nameById[id] || ''}\n요지: ${s.gist}` }] },
    }));
    const r = await fetch(`${API}/messages/batches`, { method: 'POST', headers: H, body: JSON.stringify({ requests }) });
    const j = await r.json();
    if (!r.ok) throw new Error(JSON.stringify(j).slice(0, 300));
    console.log(`  배치 ${j.id} · ${chunk.length}건`);
    batches.push(j.id);
  }
  await writeFile(OUT + 'recat-batches.json', JSON.stringify(batches), 'utf8');
  console.log('제출 완료. poll 로 확인.');
}

async function poll() {
  const ids = JSON.parse(await readFile(OUT + 'recat-batches.json', 'utf8'));
  for (const id of ids) {
    const j = await (await fetch(`${API}/messages/batches/${id}`, { headers: H })).json();
    const c = j.request_counts || {};
    console.log(`${id}  ${j.processing_status}  성공 ${c.succeeded ?? 0} / 처리중 ${c.processing ?? 0}`);
  }
}

async function collect() {
  const ids = JSON.parse(await readFile(OUT + 'recat-batches.json', 'utf8'));
  const sums = JSON.parse(await readFile(OUT + 'summaries.json', 'utf8'));
  let ok = 0;
  for (const id of ids) {
    const meta = await (await fetch(`${API}/messages/batches/${id}`, { headers: H })).json();
    if (meta.processing_status !== 'ended') { console.log(`${id} 아직 진행 중`); continue; }
    const text = await (await fetch(meta.results_url, { headers: H })).text();
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let r; try { r = JSON.parse(line); } catch { continue; }
      if (r.result?.type !== 'succeeded') continue;
      const raw = r.result.message.content.map(c => c.text || '').join('').trim();
      let p; try { p = JSON.parse(raw.replace(/^```json\s*|```$/g, '').trim()); } catch { continue; }
      if (sums[r.custom_id]) {
        sums[r.custom_id].cats = (p.cats || []).filter(c => CATS.includes(c)).slice(0, 3);
        ok++;
      }
    }
  }
  await mkdir(OUT, { recursive: true });
  await writeFile(OUT + 'summaries.json', JSON.stringify(sums, null, 1), 'utf8');
  console.log(`재분류 반영 ${ok}건. 이제 summary-sql.mjs → D1 적용.`);
}

const cmd = process.argv[2];
try {
  if (cmd === 'submit') await submit();
  else if (cmd === 'poll') await poll();
  else if (cmd === 'collect') await collect();
  else console.log('사용법: node recategorize.mjs [submit|poll|collect]');
} catch (e) { console.error('오류:', e.message); process.exit(1); }
