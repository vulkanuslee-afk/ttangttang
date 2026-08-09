#!/usr/bin/env node
/**
 * 제안이유 본문이 담긴 API 를 찾는다. 여러 서비스 후보를 인자 조합과 함께 찔러본다.
 *   node reason-probe.mjs
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const KEY = process.env.ASSEMBLY_KEY;
if (!KEY) { console.error('ASSEMBLY_KEY 가 없습니다.'); process.exit(1); }
const BASE = 'https://open.assembly.go.kr/portal/openapi';
const OUT = path.join(process.cwd(), 'data') + path.sep;

const bills = JSON.parse(await readFile(OUT + 'bills.json', 'utf8'));
const b = bills.find(x => x.stage >= 2) || bills[0];
console.log(`대상: ${b.name}\n  BILL_ID=${b.billId}  BILL_NO=${b.billNo}  AGE=22\n`);

// 제안이유/원문 관련 서비스 후보. 인자 조합도 여러 개 시도.
const TRIES = [
  ['TVBPMBILL11', { BILL_ID: b.billId }],
  ['TVBPMBILL11', { BILL_NO: b.billNo }],
  ['VCONFBILLLIST', { BILL_ID: b.billId }],
  ['nzmimeepazxkubdpn', { AGE: '22', BILL_ID: b.billId }],
  ['nzmimeepazxkubdpn', { AGE: '22', BILL_NO: b.billNo }],
  ['BILLINFOPPSR', { BILL_ID: b.billId }],
  ['ncocpgfiaoituanbr', { AGE: '22', BILL_ID: b.billId }],
];

for (const [svc, extra] of TRIES) {
  const qs = new URLSearchParams({ KEY, Type: 'json', pIndex: '1', pSize: '2', ...extra });
  console.log(`\n══════ ${svc}  ${JSON.stringify(extra)} ══════`);
  try {
    const res = await fetch(`${BASE}/${svc}?${qs}`);
    const text = await res.text();
    let j; try { j = JSON.parse(text); } catch { console.log('  → JSON 아님:', text.slice(0, 120)); continue; }
    if (j?.RESULT) { console.log('  →', j.RESULT.CODE, j.RESULT.MESSAGE); continue; }
    const key = Object.keys(j)[0];
    const rows = j?.[key]?.find(x => x.row)?.row || [];
    if (!rows.length) { console.log('  → 데이터 없음'); continue; }
    console.log('  ✅ 응답! 필드 (글자수):');
    let maxField = '', maxLen = 0;
    for (const [k, v] of Object.entries(rows[0])) {
      const len = String(v ?? '').length;
      if (len > maxLen) { maxLen = len; maxField = k; }
      console.log(`    ${k.padEnd(20)} [${String(len).padStart(5)}자] ${String(v ?? '').replace(/\s+/g,' ').slice(0,50)}`);
    }
    console.log(`\n  → 가장 긴 필드: ${maxField} (${maxLen}자) ← 제안이유일 가능성`);
  } catch (e) {
    console.log('  → 실패:', e.message);
  }
}
console.log('\n어느 서비스든 "✅ 응답"이 뜨고 수백 자 이상 필드가 있으면 그게 제안이유 소스입니다.');
