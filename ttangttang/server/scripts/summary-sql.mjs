#!/usr/bin/env node
/**
 * summaries.json 을 읽어 bills 의 gist/changes/case/who/cats 를 채우는 SQL 을 만든다.
 *   node summary-sql.mjs
 * 출력: data/summary-*.sql (파일당 800건, 개별 UPDATE)
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const OUT = path.join(process.cwd(), 'data') + path.sep;
if (!existsSync(OUT + 'summaries.json')) {
  console.error('data/summaries.json 이 없습니다. 먼저 collect 하세요.');
  process.exit(1);
}
const sums = JSON.parse(await readFile(OUT + 'summaries.json', 'utf8'));

const esc = v => v == null ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`;
const updates = [];
for (const [billId, s] of Object.entries(sums)) {
  if (!s.gist) continue;
  updates.push(
    `UPDATE bills SET ` +
    `gist=${esc(s.gist)}, ` +
    `changes=${esc(JSON.stringify(s.changes || []))}, ` +
    `case_type=${esc(s.caseType || 'situation')}, ` +
    `case_text=${esc(s.case)}, ` +
    `who=${esc(s.who)}, ` +
    `cats=${esc(JSON.stringify(s.cats || []))}, ` +
    `cat_source='llm', ` +
    `summary_v=${esc(s._v || 'name-v1')} ` +
    `WHERE bill_id=${esc(billId)};`
  );
}

console.log(`요약 ${updates.length}건 → SQL 생성`);
await mkdir(OUT, { recursive: true });
let fn = 0;
for (let i = 0; i < updates.length; i += 800) {
  await writeFile(OUT + `summary-${String(++fn).padStart(3, '0')}.sql`,
    updates.slice(i, i + 800).join('\n') + '\n', 'utf8');
}
console.log(`  data/summary-*.sql ${fn}개`);
console.log('\n적용 (worker 폴더에서):');
console.log('  cd ..\\worker');
console.log('  Get-ChildItem ..\\scripts\\data\\summary-*.sql | Sort-Object Name | ForEach-Object { wrangler d1 execute ttangttang --remote --file="$($_.FullName)" --yes }');
