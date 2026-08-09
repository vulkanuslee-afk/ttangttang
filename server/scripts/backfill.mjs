#!/usr/bin/env node
/**
 * 초기 백필: 목록 수집 → 제안이유 → 요약 → 적재용 SQL 까지 한 번에.
 * 예산 상한을 넘지 않는 선에서 우선순위대로만 처리한다.
 *
 *   node backfill.mjs                 # 기본 예산 $12
 *   node backfill.mjs --budget 8      # 예산 지정
 *   node backfill.mjs --dry           # 돈 안 쓰고 계획만 출력
 *
 * 우선순위
 *   1. 통과·공포된 법안 전량   ← "뭐가 통과됐나"가 이 앱의 핵심
 *   2. 최근 발의된 법안 최신순
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';

const KEY = process.env.ASSEMBLY_KEY;
const AKEY = process.env.ANTHROPIC_API_KEY;
if (!KEY) { console.error('ASSEMBLY_KEY 가 없습니다.'); process.exit(1); }

const args = process.argv.slice(2);
const BUDGET = +(args[args.indexOf('--budget') + 1] || 12);
const DRY = args.includes('--dry');

const BASE = 'https://open.assembly.go.kr/portal/openapi';
const SVC = { list: 'nzmimeepazxkubdpn', detail: 'BILLINFODETAIL' };
const DETAIL_FIELD = process.env.DETAIL_FIELD || 'DETAIL_CONTENT';
const MODEL = 'claude-haiku-4-5-20251001';
const PRICE = { in: 0.5, out: 2.5 };      // 배치 단가 (USD / 1M)
const EST_PER_BILL = 0.0032;              // 1건 예상 비용
import path from 'node:path';
const OUT = path.join(process.cwd(), 'data') + path.sep;
const PROMPT_V = 'v1';

const CATS = ['집·전월세','세금','일하는 조건','배달·이륜차','교통·차',
              '스마트폰·정보','돈·금융','건강·병원','육아·교육','자격증·창업'];

const SYSTEM = `당신은 국회 법률안의 제안이유를 일반인이 읽을 수 있게 옮깁니다.

절대 규칙
1. 숫자는 입력 원문에 그대로 등장하는 것만 씁니다. 계산·추정·환산 금지.
2. 원문에 숫자가 없으면 caseType을 "situation"으로 두고 숫자 없는 상황 묘사만 씁니다.
3. case 안에서 원문 수치를 쓸 때는 [[값]] 으로 감쌉니다. 예: 최대 [[5]]%까지
4. 법률 용어를 쓰지 않습니다. "제3항을 신설하여" 대신 "새로 넣어".
5. 좋다/나쁘다 평가하지 않습니다. 무엇이 달라지는지만 씁니다.
6. cats는 주어진 목록에 있는 값만, 최대 3개.

JSON만 출력. 코드펜스·설명 금지.
{"gist":"한 문장 40자 내외","changes":["30자 내외 3개"],"caseType":"numeric|situation",
"case":"2~3문장","numbersUsed":["원문 표기 그대로"],"who":"쉼표로 2~3개","cats":["분야"]}`;

const sleep = ms => new Promise(r => setTimeout(r, ms));
const save = async (n, d) => { await mkdir(OUT, { recursive: true });
  await writeFile(OUT + n, JSON.stringify(d, null, 1)); };
const load = async n => existsSync(OUT + n) ? JSON.parse(await readFile(OUT + n, 'utf8')) : null;

function parseRows(j, svc) {
  if (j?.RESULT) {
    if ((j.RESULT.CODE || '').startsWith('INFO-200')) return [];
    throw new Error(`${j.RESULT.CODE} ${j.RESULT.MESSAGE || ''}`);
  }
  return j?.[svc]?.find(x => x.row)?.row ?? [];
}
async function call(svc, params) {
  const qs = new URLSearchParams({ KEY, Type: 'json', ...params });
  return (await fetch(`${BASE}/${svc}?${qs}`)).json();
}

/* ── 1. 목록 ───────────────────────────── */
async function step1() {
  const cached = await load('bills.json');
  if (cached) { console.log(`[1/4] 목록 캐시 사용 · ${cached.length}건`); return cached; }
  console.log('[1/4] 목록 수집');
  const all = [], seen = new Set();
  for (let p = 1; p <= 300; p++) {
    const rows = parseRows(await call(SVC.list, { AGE: '22', pIndex: String(p), pSize: '100' }), SVC.list);
    if (!rows.length) break;
    for (const r of rows) {
      if (seen.has(r.BILL_ID)) continue;
      seen.add(r.BILL_ID);
      all.push({
        billId: r.BILL_ID, billNo: r.BILL_NO, name: r.BILL_NAME,
        rst: r.RST_PROPOSER || null,
        publN: (r.PUBL_PROPOSER || '').split(',').filter(Boolean).length,
        committee: r.COMMITTEE || null, proposeDt: r.PROPOSE_DT || null,
        procDt: r.PROC_DT || null, procResult: r.PROC_RESULT || null,
        link: r.DETAIL_LINK || null,
        stage: r.PROC_RESULT ? 2 : (r.COMMITTEE ? 1 : 0),
      });
    }
    process.stdout.write(`\r  ${p}쪽 · ${all.length}건`);
    await sleep(220);
  }
  console.log(`\n  총 ${all.length}건`);
  await save('bills.json', all);
  return all;
}

/* ── 2. 우선순위 + 예산 ────────────────── */
function step2(bills) {
  const passed = bills.filter(b => b.stage >= 2);
  const rest = bills.filter(b => b.stage < 2)
    .sort((a, b) => (b.proposeDt || '').localeCompare(a.proposeDt || ''));
  const capacity = Math.floor(BUDGET / EST_PER_BILL);
  const picked = [...passed, ...rest].slice(0, capacity);

  // 처리 소요일 통계
  const days = passed.map(b => Math.round((Date.parse(b.procDt) - Date.parse(b.proposeDt)) / 864e5))
    .filter(d => Number.isFinite(d) && d >= 0).sort((a, b) => a - b);
  const q = p => days[Math.floor(days.length * p)];

  console.log(`\n[2/4] 계획`);
  console.log(`  전체 ${bills.length}건 (통과·공포 ${passed.length} / 나머지 ${rest.length})`);
  console.log(`  예산 $${BUDGET} → 최대 ${capacity}건`);
  console.log(`  이번에 처리: ${picked.length}건 · 예상 $${(picked.length * EST_PER_BILL).toFixed(2)}`);
  if (picked.length < bills.length)
    console.log(`  남는 ${bills.length - picked.length}건은 워커가 매시간 조금씩 채웁니다.`);
  if (days.length) {
    console.log(`\n[처리 소요일] 표본 ${days.length}건`);
    console.log(`  최단 ${days[0]}일 · 중앙값 ${q(.5)}일 · 최장 ${days.at(-1)}일`);
    console.log(`  p10 ${q(.1)}일  ← ⚡ 초고속 뱃지 기준`);
  }
  return picked;
}

/* ── 3. 제안이유 ───────────────────────── */
async function step3(picked) {
  const done = (await load('details.json')) || {};
  const todo = picked.filter(b => !done[b.billId]);
  console.log(`\n[3/4] 제안이유 수집 ${todo.length}건`);
  let ok = 0, fail = 0;
  for (const [i, b] of todo.entries()) {
    try {
      const rows = parseRows(await call(SVC.detail, { BILL_ID: b.billId, pIndex: '1', pSize: '5' }), SVC.detail);
      const body = rows.map(r => r[DETAIL_FIELD] || r.PROPOSE_REASON || r.SUMMARY || '')
        .filter(Boolean).join('\n').trim();
      if (body) { done[b.billId] = body; ok++; } else fail++;
    } catch { fail++; }
    if (i % 25 === 0) { process.stdout.write(`\r  ${i + 1}/${todo.length} · 성공 ${ok}`); await save('details.json', done); }
    await sleep(200);
  }
  await save('details.json', done);
  console.log(`\n  성공 ${ok} · 실패 ${fail}`);
  if (ok === 0 && todo.length)
    console.log('  ⚠ 전부 실패했습니다. DETAIL_FIELD 환경변수로 필드명을 지정하세요.');
  return done;
}

/* ── 4. 요약 (Batch API) ───────────────── */
async function step4(picked, details) {
  const out = (await load('summaries.json')) || {};
  const todo = picked.filter(b => details[b.billId]?.length > 60 && out[b.billId]?._v !== PROMPT_V);
  if (!todo.length) { console.log('\n[4/4] 요약할 건이 없습니다.'); return out; }
  if (DRY) { console.log(`\n[4/4] --dry · ${todo.length}건 대상, 예상 $${(todo.length * EST_PER_BILL).toFixed(2)}`); return out; }
  if (!AKEY) { console.error('\nANTHROPIC_API_KEY 가 없습니다.'); process.exit(1); }

  console.log(`\n[4/4] 요약 ${todo.length}건 · 예상 $${(todo.length * EST_PER_BILL).toFixed(2)}`);
  const H = { 'x-api-key': AKEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' };
  const batchIds = [];

  for (let i = 0; i < todo.length; i += 5000) {
    const chunk = todo.slice(i, i + 5000);
    const requests = chunk.map(b => ({
      custom_id: b.billId,
      params: { model: MODEL, max_tokens: 1200, system: SYSTEM,
        messages: [{ role: 'user', content:
          `법안명: ${b.name}\n소관위원회: ${b.committee || '미배정'}\n분야 목록: ${CATS.join(', ')}\n\n제안이유 및 주요내용\n---\n${details[b.billId].slice(0, 6000)}` }] },
    }));
    const r = await fetch('https://api.anthropic.com/v1/messages/batches',
      { method: 'POST', headers: H, body: JSON.stringify({ requests }) });
    const j = await r.json();
    if (!r.ok) throw new Error(JSON.stringify(j).slice(0, 300));
    console.log(`  배치 제출 ${j.id} · ${chunk.length}건`);
    batchIds.push(j.id);
  }

  console.log('  처리 대기 중 (몇 분~수십 분)');
  for (const id of batchIds) {
    for (;;) {
      const j = await (await fetch(`https://api.anthropic.com/v1/messages/batches/${id}`, { headers: H })).json();
      const c = j.request_counts || {};
      process.stdout.write(`\r  ${id} ${j.processing_status} · 완료 ${c.succeeded ?? 0}/${(c.succeeded ?? 0) + (c.processing ?? 0)}`);
      if (j.processing_status === 'ended') {
        const text = await (await fetch(j.results_url, { headers: H })).text();
        let ok = 0, bad = 0, stripped = 0, cost = 0;
        for (const line of text.split('\n')) {
          if (!line.trim()) continue;
          let r; try { r = JSON.parse(line); } catch { continue; }
          if (r.result?.type !== 'succeeded') { bad++; continue; }
          const u = r.result.message.usage || {};
          cost += (u.input_tokens || 0) / 1e6 * PRICE.in + (u.output_tokens || 0) / 1e6 * PRICE.out;
          const raw = r.result.message.content.map(c => c.text || '').join('').trim();
          let p; try { p = JSON.parse(raw.replace(/^```json\s*|```$/g, '').trim()); } catch { bad++; continue; }
          const src = details[r.custom_id] || '';
          const missing = (p.numbersUsed || []).filter(n => !src.includes(String(n)));
          if (missing.length) {
            p.case = String(p.case || '').replace(/\[\[(.+?)\]\]/g, (m, v) => missing.includes(v) ? v : m);
            if (!/\[\[/.test(p.case)) p.caseType = 'situation';
            p._unverified = missing; stripped++;
          }
          p.cats = (p.cats || []).filter(c => CATS.includes(c)).slice(0, 3);
          p._v = PROMPT_V;
          out[r.custom_id] = p; ok++;
        }
        console.log(`\n  성공 ${ok} · 실패 ${bad} · 미검증 수치 제거 ${stripped}건 · 실제 비용 $${cost.toFixed(3)}`);
        break;
      }
      await sleep(20000);
    }
  }
  await save('summaries.json', out);
  return out;
}

/* ── 5. 적재 SQL ───────────────────────── */
async function step5(bills, sums) {
  const esc = v => v == null ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`;
  const rows = bills.map(b => {
    const s = sums[b.billId] || {};
    return `(${[esc(b.billId), esc(b.billNo), esc(b.name), esc(b.rst), b.publN, 'NULL',
      esc(b.committee), esc(b.proposeDt), esc(b.procDt), esc(b.procResult), b.stage,
      esc(JSON.stringify(s.cats || [])), esc(s.cats?.length ? 'llm' : 'cmt'),
      esc(s.gist), esc(s.changes ? JSON.stringify(s.changes) : null),
      esc(s.caseType), esc(s.case), esc(s.who), esc(s._v),
      esc(b.link), `datetime('now')`].join(',')})`;
  });
  const COLS = 'bill_id,bill_no,name,rst,publ_count,party,committee,propose_dt,proc_dt,proc_result,stage,cats,cat_source,gist,changes,case_type,case_text,who,summary_v,link,updated_at';
  let n = 0;
  for (let i = 0; i < rows.length; i += 500) {
    await writeFile(OUT + `seed-${String(++n).padStart(3, '0')}.sql`,
      `INSERT OR REPLACE INTO bills (${COLS}) VALUES\n${rows.slice(i, i + 500).join(',\n')};\n`);
  }
  console.log(`\n[적재 파일] ${rows.length}건 → data/seed-*.sql ${n}개`);
  console.log(`  요약 붙은 건 ${Object.keys(sums).length}건`);
  console.log('\n다음 명령으로 D1에 넣으세요.');
  console.log('  cd ../worker');
  console.log('  for %f in (..\\scripts\\data\\seed-*.sql) do wrangler d1 execute ttangttang --remote --file=%f   :: Windows');
  console.log('  for f in ../scripts/data/seed-*.sql; do wrangler d1 execute ttangttang --remote --file=$f; done  # Mac/Linux');
}

/* ── 실행 ──────────────────────────────── */
try {
  const bills = await step1();
  const picked = step2(bills);
  const details = await step3(picked);
  const sums = await step4(picked, details);
  await step5(bills, sums);
  console.log('\n끝났습니다. 나머지는 워커가 매시간 알아서 채웁니다.');
} catch (e) {
  console.error('\n오류:', e.message);
  process.exit(1);
}
