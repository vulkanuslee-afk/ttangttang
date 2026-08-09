#!/usr/bin/env node
/**
 * 국회의원 이름 → 정당 맵을 만들고, bills 의 대표발의자에 정당을 붙이는 SQL 을 만든다.
 *   node party-map.mjs
 * 출력: data/party-update.sql  (wrangler 로 D1에 적용)
 */
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const KEY = process.env.ASSEMBLY_KEY;
if (!KEY) { console.error('ASSEMBLY_KEY 가 없습니다.'); process.exit(1); }

const BASE = 'https://open.assembly.go.kr/portal/openapi';
const SVC = 'nwvrqwxyaytdsfvhu';   // 국회의원 인적사항 (POLY_NM 이 정당)
const OUT = path.join(process.cwd(), 'data') + path.sep;
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* 1) 의원 명단 전량 → 이름:정당 맵 */
console.log('[1/3] 국회의원 명단 수집');
const nameToParty = new Map();
for (let page = 1; page <= 20; page++) {
  const qs = new URLSearchParams({ KEY, Type: 'json', pIndex: String(page), pSize: '100' });
  const j = await (await fetch(`${BASE}/${SVC}?${qs}`)).json();
  if (j?.RESULT) break;
  const rows = j?.[SVC]?.find(x => x.row)?.row || [];
  if (!rows.length) break;
  for (const r of rows) {
    // 이름 필드 후보 (API 마다 다름) — 있는 걸 쓴다
    const name = r.HG_NM || r.NAAS_NM || r.EMP_NM || r.MEM_NM || r.NM;
    const party = r.POLY_NM || r.PLPT_NM || r.PARTY_NM;
    if (name && party) nameToParty.set(String(name).trim(), String(party).trim());
  }
  process.stdout.write(`\r  ${page}쪽 · 누적 ${nameToParty.size}명`);
  await sleep(200);
}
console.log(`\n  총 ${nameToParty.size}명`);
if (nameToParty.size === 0) {
  console.error('이름·정당을 못 뽑았습니다. 응답 필드명을 확인하세요.');
  process.exit(1);
}
// 확인용 샘플
console.log('  예:', [...nameToParty.entries()].slice(0, 3).map(([n, p]) => `${n}→${p}`).join(', '));

/* 2) bills 의 대표발의자 이름 뽑기 */
console.log('\n[2/3] 법안 발의자와 매칭');
const bills = JSON.parse(await readFile(OUT + 'bills.json', 'utf8'));

// rst 필드는 "김남희" 또는 "김남희의원" 형태 → 뒤의 '의원' 제거
const cleanName = s => String(s || '').replace(/의원.*$/, '').replace(/\s+/g, '').trim();

const esc = v => `'${String(v).replace(/'/g, "''")}'`;
const updates = [];
let matched = 0, unmatched = 0;
const partyCount = {};

for (const b of bills) {
  const nm = cleanName(b.rst);
  const party = nameToParty.get(nm);
  if (party) {
    updates.push(`UPDATE bills SET party=${esc(party)} WHERE bill_id=${esc(b.billId)};`);
    partyCount[party] = (partyCount[party] || 0) + 1;
    matched++;
  } else {
    // 정부·위원장안 등은 발의자가 위원회명
    if (/위원장|정부/.test(b.rst || '')) {
      updates.push(`UPDATE bills SET party='정부·위원회' WHERE bill_id=${esc(b.billId)};`);
      partyCount['정부·위원회'] = (partyCount['정부·위원회'] || 0) + 1;
      matched++;
    } else unmatched++;
  }
}
console.log(`  매칭 ${matched}건 · 실패 ${unmatched}건`);
console.log('  정당별 분포:');
for (const [p, n] of Object.entries(partyCount).sort((a, b) => b[1] - a[1]))
  console.log(`    ${p.padEnd(12)} ${n}건`);

/* 3) SQL 파일로 저장 (파일당 800문장) */
console.log('\n[3/3] 적용 SQL 생성');
let fn = 0;
for (let i = 0; i < updates.length; i += 800) {
  const name = `party-${String(++fn).padStart(3, '0')}.sql`;
  await writeFile(OUT + name, updates.slice(i, i + 800).join('\n') + '\n', 'utf8');
}
console.log(`  data/party-*.sql ${fn}개`);
console.log('\n다음 명령으로 D1에 적용하세요 (worker 폴더에서):');
console.log('  cd ..\\worker');
console.log('  Get-ChildItem ..\\scripts\\data\\party-*.sql | Sort-Object Name | ForEach-Object { wrangler d1 execute ttangttang --remote --file="$($_.FullName)" --yes }');
