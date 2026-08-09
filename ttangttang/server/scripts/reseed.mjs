#!/usr/bin/env node
/**
 * 이미 받아둔 data/bills.json 으로 D1 적재 SQL 을 다시 만든다.
 * 각 행을 개별 INSERT 문으로 쪼개 SQLITE_TOOBIG(문장 길이 제한)을 피한다.
 *
 *   node reseed.mjs
 *
 * 출력: data/seed-001.sql ~ (한 파일에 여러 INSERT, 파일당 약 800건)
 */
import { readFile, writeFile, readdir, unlink, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const OUT = path.join(process.cwd(), 'data') + path.sep;
if (!existsSync(OUT + 'bills.json')) {
  console.error('data/bills.json 이 없습니다. 먼저 backfill 을 돌려 목록을 받으세요.');
  process.exit(1);
}

const bills = JSON.parse(await readFile(OUT + 'bills.json', 'utf8'));
const sums = existsSync(OUT + 'summaries.json')
  ? JSON.parse(await readFile(OUT + 'summaries.json', 'utf8')) : {};

const esc = v => v == null ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`;
const COLS = 'bill_id,bill_no,name,rst,publ_count,party,committee,propose_dt,proc_dt,proc_result,stage,cats,cat_source,gist,changes,case_type,case_text,who,summary_v,link,updated_at';

// 기존 seed 파일 삭제
for (const f of await readdir(OUT)) {
  if (f.startsWith('seed-') && f.endsWith('.sql')) await unlink(OUT + f);
}

// 각 행 = 개별 INSERT 문 (세미콜론으로 끝남 → D1이 문장 단위로 나눠 실행)
const stmts = bills.map(b => {
  const s = sums[b.billId] || {};
  const vals = [
    esc(b.billId), esc(b.billNo), esc(b.name), esc(b.rst), b.publN ?? 0, 'NULL',
    esc(b.committee), esc(b.proposeDt), esc(b.procDt), esc(b.procResult), b.stage ?? 0,
    esc(JSON.stringify(s.cats || [])), esc(s.cats?.length ? 'llm' : 'cmt'),
    esc(s.gist), esc(s.changes ? JSON.stringify(s.changes) : null),
    esc(s.caseType), esc(s.case), esc(s.who), esc(s._v),
    esc(b.link), `datetime('now')`,
  ].join(',');
  return `INSERT OR REPLACE INTO bills (${COLS}) VALUES (${vals});`;
});

// 파일당 800문장 (D1 한 파일 실행 한도 안쪽)
const PER_FILE = 800;
await mkdir(OUT, { recursive: true });
let n = 0;
for (let i = 0; i < stmts.length; i += PER_FILE) {
  const name = `seed-${String(++n).padStart(3, '0')}.sql`;
  await writeFile(OUT + name, stmts.slice(i, i + PER_FILE).join('\n') + '\n', 'utf8');
}
console.log(`${bills.length}건 → ${n}개 파일로 다시 만들었습니다.`);
console.log(`파일당 최대 ${PER_FILE}건, 각 행이 개별 INSERT 라 SQLITE_TOOBIG 안 납니다.`);
