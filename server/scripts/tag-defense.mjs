#!/usr/bin/env node
/**
 * 법안 이름 기반으로 국방·안보 등 "이름만 봐도 확실한" 분야를 직접 태깅한다.
 * 요약/AI 없이 규칙으로 cats 를 채운다. 돈 안 듦.
 *   node tag-defense.mjs
 * 출력: data/nametag-*.sql
 */
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const OUT = path.join(process.cwd(), 'data') + path.sep;
const bills = JSON.parse(await readFile(OUT + 'bills.json', 'utf8'));

// 이름 키워드 → 분야. 이름에 이게 들어가면 그 분야를 확실히 붙인다.
const RULES = [
  ['국방·안보', /국방|병역|군인|군사|방위사업|국군|예비군|병무|부사관|장교|군무원|재향군인|전몰|참전|보훈|병역판정/],
  ['부동산·재건축', /재건축|재개발|도시정비|주택정비|부동산|택지|분양|정비사업/],
  ['집·전월세', /임대차|전세|월세|주택임대|공공주택|주거급여/],
  ['세금', /조세|세법|관세|부가가치세|소득세|법인세|종합부동산세|상속세|증여세|과세/],
  ['일자리·노동', /근로기준|노동조합|최저임금|산업안전|고용|노동/],
  ['배달·플랫폼노동', /플랫폼종사자|배달|택배|특수고용|플랫폼노동/],
  ['이륜차·자동차', /자동차관리|이륜차|오토바이|도로교통|운전면허/],
  ['교통·대중교통', /대중교통|철도|버스|지하철|택시|여객자동차/],
  ['건강·의료', /의료법|건강보험|국민건강|약사법|의료기기|응급의료|감염병|정신건강/],
  ['복지·연금', /국민연금|기초연금|장애인복지|노인복지|사회보장|기초생활|한부모/],
  ['육아·보육', /영유아보육|아동수당|육아휴직|모성보호|저출산/],
  ['교육·학교', /초·중등교육|고등교육|학교|교육기본|사립학교|교원|대학/],
  ['환경·에너지', /환경정책|대기환경|물환경|탄소중립|신재생에너지|전기사업|폐기물|기후위기/],
  ['안전·재난', /재난안전|재난및안전|소방|자연재해|산업재해|중대재해/],
  ['스마트폰·개인정보', /개인정보|정보통신망|전기통신|정보보호|데이터/],
  ['돈·금융', /금융소비자|은행법|보험업|자본시장|여신전문|대부업|신용/],
  ['자영업·소상공인', /소상공인|전통시장|상점가|자영업|가맹사업|프랜차이즈/],
  ['소비자·쇼핑', /소비자기본|전자상거래|표시광고|약관규제|방문판매/],
  ['자격증·창업', /자격기본|국가기술자격|창업지원|벤처기업/],
];

const esc = v => `'${String(v).replace(/'/g, "''")}'`;
const updates = [];
const count = {};

for (const b of bills) {
  const name = b.name || '';
  const hit = [];
  for (const [cat, re] of RULES) {
    if (re.test(name) && !hit.includes(cat)) hit.push(cat);
    if (hit.length >= 3) break;
  }
  if (!hit.length) continue;
  // 기존 cats 가 비어있을 때만 채운다 (이미 요약분류된 건 존중)
  updates.push(
    `UPDATE bills SET cats=${esc(JSON.stringify(hit))} ` +
    `WHERE bill_id=${esc(b.billId)} AND (cats IS NULL OR cats='[]' OR cats='');`);
  hit.forEach(c => count[c] = (count[c] || 0) + 1);
}

console.log(`이름 기반 태깅 대상 ${updates.length}건`);
console.log('분야별:');
for (const [c, n] of Object.entries(count).sort((a, b) => b[1] - a[1]))
  console.log(`  ${c.padEnd(16)} ${n}건`);

await mkdir(OUT, { recursive: true });
let fn = 0;
for (let i = 0; i < updates.length; i += 800) {
  await writeFile(OUT + `nametag-${String(++fn).padStart(3, '0')}.sql`,
    updates.slice(i, i + 800).join('\n') + '\n', 'utf8');
}
console.log(`\ndata/nametag-*.sql ${fn}개`);
console.log('\n적용 (worker 폴더에서):');
console.log('  cd ..\\worker');
console.log('  Get-ChildItem ..\\scripts\\data\\nametag-*.sql | Sort-Object Name | ForEach-Object { wrangler d1 execute ttangttang --remote --file="$($_.FullName)" --yes }');
