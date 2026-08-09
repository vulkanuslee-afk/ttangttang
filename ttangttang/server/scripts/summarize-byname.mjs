#!/usr/bin/env node
/**
 * A안: 법안명 + 소관위원회만으로 "이게 무슨 법인지" 쉬운 설명 + 분야 분류.
 * 제안이유 원문이 없으므로 구체적 수치는 만들지 않는다. Batch API 사용.
 *
 *   node summarize-byname.mjs submit [N]
 *   node summarize-byname.mjs poll
 *   node summarize-byname.mjs collect
 *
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
const PROMPT_V = 'name-v1';

const CATS = ['집·전월세','세금','일하는 조건','배달·이륜차','교통·차',
              '스마트폰·정보','돈·금융','건강·병원','육아·교육','자격증·창업'];

const SYSTEM = `당신은 국회 법률안의 이름만 보고, 그 법이 대략 무엇을 다루는지 일반인에게 알려줍니다.
제안이유 원문은 주어지지 않습니다. 법안명과 소관위원회만으로 판단합니다.

절대 규칙
1. 법안명에서 확실히 알 수 있는 것만 말합니다. 구체적 수치·금액·비율·기한은 절대 지어내지 않습니다.
   (원문이 없으므로 "5%에서 3%로" 같은 건 알 수 없습니다.)
2. gist 는 "이 법이 무슨 분야의 무엇을 다루는지"를 한 문장으로. 단정하지 말고 "~에 관한 법을 고치는 안" 정도로.
3. changes 는 법안명 수준에서 짐작되는 방향만. 확실하지 않으면 빈 배열.
4. case 는 "이런 사람에게 관련이 있을 수 있습니다" 수준의 안내. 구체적 상황을 지어내지 않습니다.
5. 법률 용어를 풀어 씁니다.
6. cats 는 주어진 목록에서만, 최대 3개. 모호하면 적게.
7. 확실하지 않으면 억지로 채우지 말고 짧게. 모르는 걸 아는 척하지 않습니다.

JSON만 출력. 코드펜스·설명 금지.
{"gist":"한 문장","changes":[],"caseType":"situation","case":"1~2문장","who":"관련될 수 있는 사람","cats":["분야"]}`;

const userMsg = b => `법안명: ${b.name}\n소관위원회: ${b.committee || '미배정'}\n분야 목록: ${CATS.join(', ')}`;

async function submit(limit) {
  const bills = JSON.parse(await readFile(OUT + 'bills.json', 'utf8'));
  const done = existsSync(OUT + 'summaries.json')
    ? JSON.parse(await readFile(OUT + 'summaries.json', 'utf8')) : {};

  // 통과·공포 우선 → 최신 발의
  const todo = bills
    .filter(b => done[b.billId]?._v !== PROMPT_V)
    .sort((a, b) => {
      const pa = a.stage >= 2 ? 0 : 1, pb = b.stage >= 2 ? 0 : 1;
      return pa !== pb ? pa - pb : (b.proposeDt || '').localeCompare(a.proposeDt || '');
    })
    .slice(0, limit || 100000);

  if (!todo.length) return console.log('제출할 건이 없습니다.');
  console.log(`제출 대상 ${todo.length}건 · 예상 $${(todo.length * 0.0018).toFixed(2)}`);

  const batches = existsSync(OUT + 'batches.json')
    ? JSON.parse(await readFile(OUT + 'batches.json', 'utf8')) : [];
  for (let i = 0; i < todo.length; i += 5000) {
    const chunk = todo.slice(i, i + 5000);
    const requests = chunk.map(b => ({
      custom_id: b.billId,
      params: { model: MODEL, max_tokens: 600, system: SYSTEM,
        messages: [{ role: 'user', content: userMsg(b) }] },
    }));
    const r = await fetch(`${API}/messages/batches`, { method: 'POST', headers: H, body: JSON.stringify({ requests }) });
    const j = await r.json();
    if (!r.ok) throw new Error(JSON.stringify(j).slice(0, 300));
    console.log(`  배치 ${j.id} · ${chunk.length}건`);
    batches.push({ id: j.id, n: chunk.length, at: new Date().toISOString() });
  }
  await save('batches.json', batches);
  console.log('제출 완료. `node summarize-byname.mjs poll` 로 확인.');
}

async function poll() {
  const batches = JSON.parse(await readFile(OUT + 'batches.json', 'utf8'));
  for (const b of batches) {
    const j = await (await fetch(`${API}/messages/batches/${b.id}`, { headers: H })).json();
    const c = j.request_counts || {};
    console.log(`${b.id}  ${j.processing_status}  성공 ${c.succeeded ?? 0} / 오류 ${c.errored ?? 0} / 처리중 ${c.processing ?? 0}`);
  }
}

async function collect() {
  const batches = JSON.parse(await readFile(OUT + 'batches.json', 'utf8'));
  const out = existsSync(OUT + 'summaries.json')
    ? JSON.parse(await readFile(OUT + 'summaries.json', 'utf8')) : {};
  let ok = 0, bad = 0;
  for (const b of batches) {
    const meta = await (await fetch(`${API}/messages/batches/${b.id}`, { headers: H })).json();
    if (meta.processing_status !== 'ended') { console.log(`${b.id} 아직 진행 중`); continue; }
    const text = await (await fetch(meta.results_url, { headers: H })).text();
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let r; try { r = JSON.parse(line); } catch { continue; }
      if (r.result?.type !== 'succeeded') { bad++; continue; }
      const raw = r.result.message.content.map(c => c.text || '').join('').trim();
      let p; try { p = JSON.parse(raw.replace(/^```json\s*|```$/g, '').trim()); } catch { bad++; continue; }
      p.cats = (p.cats || []).filter(c => CATS.includes(c)).slice(0, 3);
      p.caseType = 'situation';   // 이름 기반은 항상 situation (숫자 없음)
      p._v = PROMPT_V;
      out[r.custom_id] = p; ok++;
    }
  }
  await save('summaries.json', out);
  console.log(`수거 완료 · 성공 ${ok} · 실패 ${bad}`);
}

async function save(n, d) { await mkdir(OUT, { recursive: true }); await writeFile(OUT + n, JSON.stringify(d, null, 1)); }

const [cmd, arg] = process.argv.slice(2);
try {
  if (cmd === 'submit') await submit(arg ? +arg : 0);
  else if (cmd === 'poll') await poll();
  else if (cmd === 'collect') await collect();
  else console.log('사용법: node summarize-byname.mjs [submit N|poll|collect]');
} catch (e) { console.error('오류:', e.message); process.exit(1); }
