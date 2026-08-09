#!/usr/bin/env node
/**
 * 국회의원 인적사항 API 응답을 눈으로 확인한다. (이름 → 정당 필드가 뭔지)
 *   node member-probe.mjs
 * 키는 환경변수 ASSEMBLY_KEY.
 */
const KEY = process.env.ASSEMBLY_KEY;
if (!KEY) { console.error('ASSEMBLY_KEY 가 없습니다.'); process.exit(1); }

const BASE = 'https://open.assembly.go.kr/portal/openapi';

// 국회의원 인적사항 후보 서비스들 — 어느 게 응답하는지 다 찔러본다
const CANDIDATES = ['nwvrqwxyaytdsfvhu', 'ALLNAMEMBER', 'nprlapfmaugmqgori'];

for (const svc of CANDIDATES) {
  const qs = new URLSearchParams({ KEY, Type: 'json', pIndex: '1', pSize: '3' });
  console.log(`\n══════ ${svc} ══════`);
  try {
    const j = await (await fetch(`${BASE}/${svc}?${qs}`)).json();
    if (j?.RESULT) { console.log('  →', j.RESULT.CODE, j.RESULT.MESSAGE); continue; }
    const rows = j?.[svc]?.find(x => x.row)?.row || [];
    if (!rows.length) { console.log('  → 데이터 없음'); continue; }
    // 첫 행의 모든 필드명과 값을 보여준다
    console.log('  필드 목록:');
    for (const [k, v] of Object.entries(rows[0])) {
      const val = String(v ?? '').slice(0, 30);
      console.log(`    ${k.padEnd(18)} = ${val}`);
    }
    console.log(`\n  (이 서비스가 이름·정당을 준다면 위에서 찾으세요. AGE 인자가 필요할 수도 있습니다.)`);
  } catch (e) {
    console.log('  → 실패:', e.message);
  }
}
