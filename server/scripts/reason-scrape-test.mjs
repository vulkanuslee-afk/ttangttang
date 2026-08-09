#!/usr/bin/env node
/**
 * 의안 상세 페이지에서 "제안이유 및 주요내용"이 텍스트로 긁히는지 한 건 테스트.
 *   node reason-scrape-test.mjs
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const OUT = path.join(process.cwd(), 'data') + path.sep;
const bills = JSON.parse(await readFile(OUT + 'bills.json', 'utf8'));
// 통과 법안 하나
const b = bills.find(x => x.stage >= 2 && x.link) || bills.find(x => x.link);
console.log(`대상: ${b.name}`);
console.log(`BILL_ID: ${b.billId}`);
console.log(`링크: ${b.link}\n`);

// 의안정보시스템 상세는 별도 조회 URL 로 본문을 준다.
// 1) 목록 링크(billDetail)  2) 제안이유 팝업(summaryDetail 형태) 후보를 둘 다 시도
const urls = [
  b.link,
  `https://likms.assembly.go.kr/bill/summaryMessage.do?billId=${b.billId}`,
  `https://likms.assembly.go.kr/bill/billDetail.do?billId=${b.billId}`,
];

for (const url of urls) {
  console.log(`\n══════ ${url.slice(0, 80)} ══════`);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    const html = await res.text();
    console.log(`  HTTP ${res.status} · ${html.length}자`);

    // 제안이유 관련 키워드 주변 텍스트 찾기
    const stripped = html.replace(/<script[\s\S]*?<\/script>/gi, '')
                         .replace(/<style[\s\S]*?<\/style>/gi, '')
                         .replace(/<[^>]+>/g, ' ')
                         .replace(/&nbsp;/g, ' ')
                         .replace(/\s+/g, ' ')
                         .trim();
    const idx = stripped.indexOf('제안이유');
    const idx2 = stripped.indexOf('주요내용');
    if (idx >= 0 || idx2 >= 0) {
      const start = Math.max(0, (idx >= 0 ? idx : idx2) - 10);
      console.log(`  ✅ "제안이유/주요내용" 발견!`);
      console.log(`  ─── 본문 미리보기 (400자) ───`);
      console.log('  ' + stripped.slice(start, start + 400));
    } else {
      console.log(`  ✗ 제안이유 텍스트 없음 (첨부파일에만 있을 가능성)`);
      // 그래도 본문 일부 보여줌
      console.log(`  본문 앞부분: ${stripped.slice(0, 150)}`);
    }
  } catch (e) {
    console.log(`  → 실패: ${e.message}`);
  }
}
console.log('\n어느 URL에서 "✅ 제안이유 발견"이 뜨고 실제 본문이 보이면 그 방식으로 전체를 긁습니다.');
