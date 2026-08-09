#!/usr/bin/env node
/**
 * 열린국회정보에서 제22대 발의법률안을 전량 수집한다.
 *
 *   node fetch-bills.mjs list            # 목록 전량 → data/bills.json
 *   node fetch-bills.mjs probe           # 상세 API 원본 응답 1건 덤프 (필드명 확인용)
 *   node fetch-bills.mjs detail [N]      # 제안이유 수집 → data/details.json
 *
 * 인증키는 환경변수 ASSEMBLY_KEY 로만 받는다. 코드에 박지 않는다.
 */
import { writeFile, readFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';

const KEY = process.env.ASSEMBLY_KEY;
if (!KEY) {
  console.error('환경변수 ASSEMBLY_KEY 가 없습니다.\n  export ASSEMBLY_KEY="발급받은키"');
  process.exit(1);
}

const BASE = 'https://open.assembly.go.kr/portal/openapi';
const AGE = process.env.ASSEMBLY_AGE || '22';
const OUT = new URL('../data/', import.meta.url).pathname;

/** 서비스 ID */
const SVC = {
  proposed: 'nzmimeepazxkubdpn',   // 국회의원 발의법률안
  detail:   'BILLINFODETAIL',      // 의안 상세 (제안이유 및 주요내용)
};

const sleep = ms => new Promise(r => setTimeout(r, ms));

/**
 * 열린국회정보 응답은 최상위 키가 서비스ID이고
 * 배열 0번이 head, 1번이 row 다. 오류는 { RESULT: {...} } 로 온다.
 */
function parseRows(json, svc) {
  if (json?.RESULT) {
    const code = json.RESULT.CODE || '';
    if (code.startsWith('INFO-200')) return [];        // 데이터 없음 = 정상 종료
    throw new Error(`${code} ${json.RESULT.MESSAGE || ''}`);
  }
  const arr = json?.[svc];
  if (!Array.isArray(arr)) return [];
  const head = arr.find(x => x.head)?.head;
  const res = head?.find(h => h.RESULT)?.RESULT;
  if (res && res.CODE && !res.CODE.startsWith('INFO-000')) {
    if (res.CODE.startsWith('INFO-200')) return [];
    throw new Error(`${res.CODE} ${res.MESSAGE || ''}`);
  }
  return arr.find(x => x.row)?.row ?? [];
}

async function call(svc, params = {}) {
  const qs = new URLSearchParams({ KEY, Type: 'json', ...params });
  const url = `${BASE}/${svc}?${qs}`;
  const res = await fetch(url);
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); }
  catch { throw new Error(`JSON 파싱 실패 (${res.status}): ${text.slice(0, 200)}`); }
  return json;
}

/* ── 목록 전량 ─────────────────────────── */
async function cmdList() {
  const all = [];
  const seen = new Set();
  for (let page = 1; page <= 300; page++) {
    const json = await call(SVC.proposed, { AGE, pIndex: String(page), pSize: '100' });
    const rows = parseRows(json, SVC.proposed);
    if (!rows.length) break;
    for (const r of rows) {
      if (seen.has(r.BILL_ID)) continue;
      seen.add(r.BILL_ID);
      all.push(normalize(r));
    }
    process.stdout.write(`\r  ${page}쪽 · 누적 ${all.length}건`);
    await sleep(250);
  }
  console.log(`\n총 ${all.length}건`);
  await save('bills.json', all);
  summarizeStats(all);
}

function normalize(r) {
  const publ = (r.PUBL_PROPOSER || '').split(',').map(s => s.trim()).filter(Boolean);
  return {
    billId:   r.BILL_ID,
    billNo:   r.BILL_NO,
    name:     r.BILL_NAME,
    rst:      r.RST_PROPOSER || null,
    publ,
    proposer: r.PROPOSER || null,
    committee: r.COMMITTEE || null,
    proposeDt: r.PROPOSE_DT || null,
    procDt:    r.PROC_DT || null,
    procResult: r.PROC_RESULT || null,
    link:      r.DETAIL_LINK || null,
    stage:     r.PROC_RESULT ? 2 : (r.COMMITTEE ? 1 : 0),
  };
}

/* ── 통계: 처리 속도 임계값 ─────────────── */
function summarizeStats(bills) {
  const days = bills
    .filter(b => b.procDt && b.proposeDt)
    .map(b => Math.round((new Date(b.procDt) - new Date(b.proposeDt)) / 864e5))
    .filter(d => Number.isFinite(d) && d >= 0)
    .sort((a, b) => a - b);
  if (!days.length) return console.log('처리된 법안이 없어 통계를 낼 수 없습니다.');
  const q = p => days[Math.floor(days.length * p)];
  console.log('\n[처리 소요일]');
  console.log(`  표본 ${days.length}건 · 최단 ${days[0]}일 · 최장 ${days.at(-1)}일`);
  console.log(`  p10 ${q(.1)}일  ← 초고속 뱃지 기준`);
  console.log(`  중앙값 ${q(.5)}일 · p90 ${q(.9)}일`);
}

/* ── 상세 프로브 ───────────────────────── */
async function cmdProbe() {
  const bills = JSON.parse(await readFile(OUT + 'bills.json', 'utf8'));
  const b = bills.find(x => x.billId);
  console.log(`대상: ${b.name} (${b.billId})\n`);
  for (const p of [{ BILL_ID: b.billId }, { BILL_NO: b.billNo }]) {
    console.log(`── ${SVC.detail} ${JSON.stringify(p)} ──`);
    try {
      const json = await call(SVC.detail, { ...p, pIndex: '1', pSize: '5' });
      console.log(JSON.stringify(json, null, 2).slice(0, 3000));
    } catch (e) { console.log('실패:', e.message); }
    console.log();
    await sleep(400);
  }
  console.log('위 출력에서 제안이유 본문이 담긴 필드명을 확인한 뒤 DETAIL_FIELD 를 고치세요.');
}

/* ── 제안이유 수집 ─────────────────────── */
const DETAIL_FIELD = process.env.DETAIL_FIELD || 'DETAIL_CONTENT';

async function cmdDetail(limit) {
  const bills = JSON.parse(await readFile(OUT + 'bills.json', 'utf8'));
  const done = existsSync(OUT + 'details.json')
    ? JSON.parse(await readFile(OUT + 'details.json', 'utf8')) : {};
  const todo = bills.filter(b => !done[b.billId]).slice(0, limit || bills.length);
  console.log(`대상 ${todo.length}건 (완료 ${Object.keys(done).length}건)`);

  let ok = 0, fail = 0;
  for (const [i, b] of todo.entries()) {
    try {
      const json = await call(SVC.detail, { BILL_ID: b.billId, pIndex: '1', pSize: '5' });
      const rows = parseRows(json, SVC.detail);
      const body = rows.map(r => r[DETAIL_FIELD]).filter(Boolean).join('\n').trim();
      if (body) { done[b.billId] = body; ok++; } else fail++;
    } catch { fail++; }
    if (i % 20 === 0) {
      process.stdout.write(`\r  ${i + 1}/${todo.length} · 성공 ${ok} 실패 ${fail}`);
      await save('details.json', done);
    }
    await sleep(220);
  }
  await save('details.json', done);
  console.log(`\n완료 · 성공 ${ok} 실패 ${fail}`);
  if (ok === 0) console.log('전부 실패했다면 `probe` 로 필드명을 먼저 확인하세요.');
}

async function save(name, data) {
  await mkdir(OUT, { recursive: true });
  await writeFile(OUT + name, JSON.stringify(data, null, 1));
}

/* ── 진입점 ────────────────────────────── */
const [cmd, arg] = process.argv.slice(2);
try {
  if (cmd === 'list') await cmdList();
  else if (cmd === 'probe') await cmdProbe();
  else if (cmd === 'detail') await cmdDetail(arg ? +arg : 0);
  else console.log('사용법: node fetch-bills.mjs [list|probe|detail N]');
} catch (e) {
  console.error('\n오류:', e.message);
  process.exit(1);
}
