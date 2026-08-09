#!/usr/bin/env node
/**
 * 각 법안의 상세(BILLINFOPPSR)를 호출해 정당(PPSR_POLY_NM)을 가져와
 * bills 의 party 를 채우는 SQL 을 만든다.
 *   node party-direct.mjs
 * 18,671건 호출이라 20~30분 걸린다. 중간에 끊겨도 이어서 돌면 캐시로 건너뛴다.
 * 출력: data/party-*.sql,  진행 캐시: data/party-cache.json
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const KEY = process.env.ASSEMBLY_KEY;
if (!KEY) { console.error('ASSEMBLY_KEY 가 없습니다.'); process.exit(1); }

const BASE = 'https://open.assembly.go.kr/portal/openapi';
const SVC = 'BILLINFOPPSR';
const OUT = path.join(process.cwd(), 'data') + path.sep;
const sleep = ms => new Promise(r => setTimeout(r, ms));

const bills = JSON.parse(await readFile(OUT + 'bills.json', 'utf8'));
const cache = existsSync(OUT + 'party-cache.json')
  ? JSON.parse(await readFile(OUT + 'party-cache.json', 'utf8')) : {};

const todo = bills.filter(b => cache[b.billId] === undefined);
console.log(`[1/2] 정당 수집 · 대상 ${todo.length}건 (완료 ${Object.keys(cache).length}건)`);

let done = 0;
for (const b of todo) {
  let party = null;
  try {
    const qs = new URLSearchParams({ KEY, Type: 'json', BILL_ID: b.billId, pIndex: '1', pSize: '3' });
    const j = await (await fetch(`${BASE}/${SVC}?${qs}`)).json();
    if (!j?.RESULT) {
      const rows = j?.[SVC]?.find(x => x.row)?.row || [];
      const rep = rows.find(r => (r.PPSR_ROLE || '').includes('대표')) || rows[0];
      party = (rep?.PPSR_POLY_NM || '').trim() || null;
    }
  } catch {}
  // 정부·위원장안
  if (!party && /위원장|정부/.test(b.rst || '')) party = '정부·위원회';
  cache[b.billId] = party || '';   // 빈 문자열 = 시도했으나 정당 없음
  done++;
  if (done % 50 === 0) {
    process.stdout.write(`\r  ${done}/${todo.length}`);
    await save('party-cache.json', cache);
  }
  await sleep(120);
}
await save('party-cache.json', cache);
console.log(`\n  수집 완료`);

// 분포
const count = {};
for (const p of Object.values(cache)) if (p) count[p] = (count[p] || 0) + 1;
console.log('  정당별 분포:');
for (const [p, n] of Object.entries(count).sort((a, b) => b[1] - a[1]))
  console.log(`    ${p.padEnd(14)} ${n}건`);

console.log('\n[2/2] 적용 SQL 생성');
const esc = v => `'${String(v).replace(/'/g, "''")}'`;
const updates = Object.entries(cache)
  .filter(([, p]) => p)
  .map(([id, p]) => `UPDATE bills SET party=${esc(p)} WHERE bill_id=${esc(id)};`);
let fn = 0;
for (let i = 0; i < updates.length; i += 800) {
  await writeFile(OUT + `party-${String(++fn).padStart(3, '0')}.sql`,
    updates.slice(i, i + 800).join('\n') + '\n', 'utf8');
}
console.log(`  data/party-*.sql ${fn}개 (${updates.length}건)`);
console.log('\n적용 (worker 폴더에서):');
console.log('  cd ..\\worker');
console.log('  Get-ChildItem ..\\scripts\\data\\party-*.sql | Sort-Object Name | ForEach-Object { wrangler d1 execute ttangttang --remote --file="$($_.FullName)" --yes }');

async function save(n, d) { await mkdir(OUT, { recursive: true }); await writeFile(OUT + n, JSON.stringify(d), 'utf8'); }
