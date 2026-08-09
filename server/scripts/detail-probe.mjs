#!/usr/bin/env node
/**
 * 의안 상세 API의 원본 응답을 보여준다. 제안이유 본문이 어느 필드인지 확인용.
 *   node detail-probe.mjs
 * 키는 환경변수 ASSEMBLY_KEY.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const KEY = process.env.ASSEMBLY_KEY;
if (!KEY) { console.error('ASSEMBLY_KEY 가 없습니다.'); process.exit(1); }

const BASE = 'https://open.assembly.go.kr/portal/openapi';
const OUT = path.join(process.cwd(), 'data') + path.sep;

const bills = JSON.parse(await readFile(OUT + 'bills.json', 'utf8'));
// 통과된 법안 하나를 고른다 (제안이유가 확실히 있음)
const b = bills.find(x => x.stage >= 2) || bills[0];
console.log(`대상: ${b.name}\n  BILL_ID=${b.billId}  BILL_NO=${b.billNo}\n`);

// 상세 API 후보 여러 개를 찔러본다
const CANDIDATES = ['BILLINFODETAIL', 'nzmimeepazxkubdpn'];

for (const svc of CANDIDATES) {
  for (const p of [{ BILL_ID: b.billId }, { BILL_NO: b.billNo }]) {
    const qs = new URLSearchParams({ KEY, Type: 'json', ...p, pIndex: '1', pSize: '3' });
    console.log(`\n══════ ${svc}  ${JSON.stringify(p)} ══════`);
    try {
      const j = await (await fetch(`${BASE}/${svc}?${qs}`)).json();
      if (j?.RESULT) { console.log('  →', j.RESULT.CODE, j.RESULT.MESSAGE); continue; }
      const rows = j?.[svc]?.find(x => x.row)?.row || [];
      if (!rows.length) { console.log('  → 데이터 없음'); continue; }
      console.log('  필드 목록 (값은 앞 60자):');
      for (const [k, v] of Object.entries(rows[0])) {
        const val = String(v ?? '').replace(/\s+/g, ' ').slice(0, 60);
        const len = String(v ?? '').length;
        console.log(`    ${k.padEnd(18)} [${String(len).padStart(4)}자] ${val}`);
      }
      console.log('\n  ↑ [글자수]가 큰 필드가 제안이유 본문입니다. 그 필드명을 기억하세요.');
    } catch (e) {
      console.log('  → 실패:', e.message);
    }
  }
}
