/**
 * 땅땅 API 서버 (Cloudflare Workers + D1)
 *
 * 한 시간마다 알아서:
 *   1) 국회에서 신규 발의·처리결과를 가져와 DB에 넣고
 *   2) 설명이 없는 법안 몇 건을 골라 제안이유를 받아
 *   3) Claude로 쉬운 설명을 만들고 수치를 검증해 저장한다
 *
 * 월 예산 상한(MONTHLY_BUDGET)을 넘으면 요약을 자동으로 멈춘다.
 *
 *   GET  /api/bills?stage=0&page=1&cat=&q=
 *   GET  /api/bills/:billNo
 *   GET  /api/stats
 *   GET  /api/parties
 *   GET  /api/health          ← 마지막 동작 시각·지출 확인
 *   POST /api/sync            ← 수동 실행 (x-sync-token)
 */

const SVC_PROPOSED = 'nzmimeepazxkubdpn';
const SVC_DETAIL   = 'BILLINFODETAIL';
const ASSEMBLY     = 'https://open.assembly.go.kr/portal/openapi';
const ANTHROPIC    = 'https://api.anthropic.com/v1/messages';
const MODEL        = 'claude-haiku-4-5-20251001';

const PER_RUN      = 8;      // 한 번 돌 때 요약할 건수
const PROMPT_V     = 'v1';
const MAX_TRY      = 3;

// Haiku 4.5 일반 호출 단가 (USD / 1M tokens)
const PRICE_IN  = 1.0;
const PRICE_OUT = 5.0;

const CATS = ['집·전월세','세금','일하는 조건','배달·이륜차','교통·차',
              '스마트폰·정보','돈·금융','건강·병원','육아·교육','자격증·창업'];

const SYSTEM = `당신은 국회 법률안의 제안이유를 일반인이 읽을 수 있게 옮깁니다.

절대 규칙
1. 숫자는 입력 원문에 그대로 등장하는 것만 씁니다. 계산·추정·환산 금지.
2. 원문에 숫자가 없으면 caseType을 "situation"으로 두고 숫자 없는 상황 묘사만 씁니다.
3. case 안에서 원문 수치를 쓸 때는 [[값]] 으로 감쌉니다. 예: 최대 [[5]]%까지
4. 법률 용어를 쓰지 않습니다. "제3항을 신설하여" 대신 "새로 넣어".
5. 좋다/나쁘다 평가하지 않습니다. 무엇이 달라지는지만 씁니다.
6. cats는 주어진 목록에 있는 값만, 최대 3개.

JSON만 출력. 코드펜스·설명 금지.
{"gist":"한 문장 40자 내외","changes":["30자 내외 3개"],"caseType":"numeric|situation",
"case":"2~3문장","numbersUsed":["원문 표기 그대로"],"who":"쉼표로 2~3개","cats":["분야"]}`;

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'content-type,x-sync-token',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
};
const json = (d, s = 200) => new Response(JSON.stringify(d), {
  status: s, headers: { 'content-type': 'application/json; charset=utf-8', ...CORS } });

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
    const url = new URL(req.url), p = url.pathname;
    try {
      if (p === '/api/bills')  return await listBills(url, env);
      if (p.startsWith('/api/bills/')) return await oneBill(p.split('/').pop(), env);
      if (p === '/api/stats')  return json(await speedStats(env));
      if (p === '/api/parties') return await parties(env);
      if (p === '/api/health') return await health(env);
      if (p === '/api/sync' && req.method === 'POST') {
        if (req.headers.get('x-sync-token') !== env.SYNC_TOKEN)
          return json({ error: 'unauthorized' }, 401);
        return json({ sync: await syncList(env), summary: await summarizeBatch(env) });
      }
      return json({ error: 'not found' }, 404);
    } catch (e) { return json({ error: e.message }, 500); }
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil((async () => {
      await syncList(env);
      await summarizeBatch(env);
    })());
  },
};

/* ══ 조회 ══════════════════════════════ */
async function listBills(url, env) {
  const stage = url.searchParams.get('stage');
  const cat = url.searchParams.get('cat'), q = url.searchParams.get('q');
  const page = Math.max(1, +(url.searchParams.get('page') || 1));
  const size = Math.min(100, +(url.searchParams.get('size') || 30));
  const where = [], bind = [];
  if (stage) { where.push('stage = ?'); bind.push(+stage); }
  else if (stage === '0') { where.push('stage = 0'); }
  if (cat) { where.push('cats LIKE ?'); bind.push(`%${cat}%`); }
  if (q) { where.push('(name LIKE ? OR gist LIKE ?)'); bind.push(`%${q}%`, `%${q}%`); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';

  const rs = await env.DB.prepare(
    `SELECT * FROM bills ${w} ORDER BY COALESCE(proc_dt, propose_dt) DESC LIMIT ? OFFSET ?`
  ).bind(...bind, size, (page - 1) * size).all();
  const cnt = await env.DB.prepare(`SELECT COUNT(*) n FROM bills ${w}`).bind(...bind).first();
  const st = await speedStats(env);
  return json({ page, size, total: cnt?.n ?? 0, stats: st,
                bills: (rs.results || []).map(r => shape(r, st)) });
}

async function oneBill(no, env) {
  const r = await env.DB.prepare('SELECT * FROM bills WHERE bill_no = ?').bind(no).first();
  return r ? json(shape(r, await speedStats(env))) : json({ error: 'not found' }, 404);
}

function shape(r, st) {
  const d = (r.proc_dt && r.propose_dt)
    ? Math.round((Date.parse(r.proc_dt) - Date.parse(r.propose_dt)) / 864e5) : null;
  const flags = [];
  if (r.stage >= 2) {
    if (d != null && st.p10 != null && d <= st.p10) flags.push({ k: 'fast', t: `⚡ 초고속 ${d}일` });
    if (r.session_end) flags.push({ k: 'endsess', t: '📅 회기 말' });
    if (r.open_time && +r.open_time.slice(0, 2) >= 22) flags.push({ k: 'night', t: `🌙 심야 ${r.open_time}` });
    const tot = (r.vote_y || 0) + (r.vote_n || 0) + (r.vote_a || 0);
    if (tot && (r.vote_n || 0) / tot < 0.05) flags.push({ k: 'nodebate', t: '🤝 이견 적음' });
  }
  return {
    no: r.bill_no, billId: r.bill_id, name: r.name, rst: r.rst, extra: r.publ_count,
    party: r.party || '미매핑', cmt: r.committee,
    propose: r.propose_dt, refer: r.refer_dt, proc: r.proc_dt,
    result: r.proc_result, effect: r.effect_dt, stage: r.stage,
    openTime: r.open_time, sessionEnd: !!r.session_end,
    y: r.vote_y, n: r.vote_n, a: r.vote_a,
    cats: r.cats ? JSON.parse(r.cats) : [], csrc: r.cat_source || 'cmt',
    gist: r.gist, changes: r.changes ? JSON.parse(r.changes) : [],
    caseType: r.case_type, case: r.case_text, who: r.who,
    pending: !r.gist, days: d, flags, link: r.link,
  };
}

let _st = null, _stAt = 0;
async function speedStats(env) {
  if (_st && Date.now() - _stAt < 36e5) return _st;
  const rs = await env.DB.prepare(
    `SELECT CAST(julianday(proc_dt) - julianday(propose_dt) AS INTEGER) d FROM bills
     WHERE proc_dt IS NOT NULL AND propose_dt IS NOT NULL ORDER BY d`).all();
  const a = (rs.results || []).map(r => r.d).filter(d => d != null && d >= 0);
  if (!a.length) return (_st = { n: 0 });
  const q = p => a[Math.floor(a.length * p)];
  _st = { n: a.length, min: a[0], max: a.at(-1), p10: q(.1), med: q(.5), p90: q(.9) };
  _stAt = Date.now();
  return _st;
}

async function parties(env) {
  const rs = await env.DB.prepare(
    `SELECT party, COUNT(*) proposed, SUM(CASE WHEN stage>=2 THEN 1 ELSE 0 END) passed
     FROM bills WHERE party IS NOT NULL GROUP BY party`).all();
  const out = [];
  for (const p of rs.results || []) {
    const cr = await env.DB.prepare(
      'SELECT cats FROM bills WHERE party = ? AND stage >= 2').bind(p.party).all();
    const dist = {};
    for (const row of cr.results || [])
      for (const c of JSON.parse(row.cats || '[]')) dist[c] = (dist[c] || 0) + 1;
    out.push({ ...p, rate: p.proposed ? Math.round(p.passed / p.proposed * 100) : 0, dist });
  }
  return json(out.sort((a, b) => b.passed - a.passed));
}

/* ══ 상태 확인 ═════════════════════════ */
async function health(env) {
  const m = await metaAll(env);
  const c = await env.DB.prepare(
    `SELECT COUNT(*) total,
            SUM(CASE WHEN gist IS NOT NULL THEN 1 ELSE 0 END) done,
            SUM(CASE WHEN gist IS NULL AND summary_try < ${MAX_TRY} THEN 1 ELSE 0 END) queued
     FROM bills`).first();
  const budget = +(env.MONTHLY_BUDGET || 4);
  const stale = m.last_sync ? (Date.now() - Date.parse(m.last_sync)) / 36e5 : null;
  return json({
    ok: stale == null || stale < 12,
    bills: c,
    lastSync: m.last_sync, lastSummary: m.last_summary,
    hoursSinceSync: stale == null ? null : +stale.toFixed(1),
    spend: { total: +(+m.spend_total).toFixed(3),
             month: +(+m.spend_month).toFixed(3),
             monthlyBudget: budget,
             paused: +m.spend_month >= budget },
  });
}

const metaAll = async env => Object.fromEntries(
  ((await env.DB.prepare('SELECT k,v FROM meta').all()).results || []).map(r => [r.k, r.v]));
const metaSet = (env, k, v) =>
  env.DB.prepare('INSERT INTO meta (k,v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v')
    .bind(k, String(v)).run();

/* ══ 1단계: 목록 동기화 ════════════════ */
async function syncList(env) {
  const last = (await env.DB.prepare('SELECT MAX(propose_dt) d FROM bills').first())?.d || null;
  let touched = 0;
  for (let page = 1; page <= 20; page++) {
    const qs = new URLSearchParams({ KEY: env.ASSEMBLY_KEY, Type: 'json',
      AGE: env.AGE || '22', pIndex: String(page), pSize: '100' });
    const j = await (await fetch(`${ASSEMBLY}/${SVC_PROPOSED}?${qs}`)).json();
    if (j?.RESULT) break;
    const rows = j?.[SVC_PROPOSED]?.find(x => x.row)?.row || [];
    if (!rows.length) break;

    const stmt = env.DB.prepare(`
      INSERT INTO bills (bill_id,bill_no,name,rst,publ_count,committee,
                         propose_dt,proc_dt,proc_result,link,stage,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,datetime('now'))
      ON CONFLICT(bill_id) DO UPDATE SET
        proc_dt=excluded.proc_dt, proc_result=excluded.proc_result,
        stage=excluded.stage, updated_at=datetime('now')`);
    await env.DB.batch(rows.map(r => stmt.bind(
      r.BILL_ID, r.BILL_NO, r.BILL_NAME, r.RST_PROPOSER || null,
      (r.PUBL_PROPOSER || '').split(',').filter(Boolean).length,
      r.COMMITTEE || null, r.PROPOSE_DT || null, r.PROC_DT || null,
      r.PROC_RESULT || null, r.DETAIL_LINK || null,
      r.PROC_RESULT ? 2 : (r.COMMITTEE ? 1 : 0))));
    touched += rows.length;
    if (last && rows.some(r => r.PROPOSE_DT && r.PROPOSE_DT <= last)) break;
  }
  _st = null;
  await metaSet(env, 'last_sync', new Date().toISOString());
  return { touched };
}

/* ══ 2단계: 자동 요약 ══════════════════ */
async function summarizeBatch(env) {
  const m = await metaAll(env);
  const budget = +(env.MONTHLY_BUDGET || 4);

  // 달이 바뀌면 월 지출 초기화
  const ym = new Date().toISOString().slice(0, 7);
  let spentMonth = +m.spend_month || 0;
  if (m.spend_month_at !== ym) {
    spentMonth = 0;
    await metaSet(env, 'spend_month', 0);
    await metaSet(env, 'spend_month_at', ym);
  }
  if (spentMonth >= budget) return { skipped: 'monthly budget reached', spentMonth };

  // 우선순위: 통과·공포 → 최신 발의 순
  const rs = await env.DB.prepare(`
    SELECT bill_id, bill_no, name, committee FROM bills
    WHERE gist IS NULL AND summary_try < ?
    ORDER BY (CASE WHEN stage >= 2 THEN 0 ELSE 1 END), propose_dt DESC
    LIMIT ?`).bind(MAX_TRY, PER_RUN).all();
  const todo = rs.results || [];
  if (!todo.length) return { done: 0, note: 'nothing queued' };

  let done = 0, failed = 0, spent = 0;
  for (const b of todo) {
    try {
      const body = await fetchDetail(env, b.bill_id);
      if (!body || body.length < 60) { await bump(env, b.bill_id); failed++; continue; }
      const { parsed, cost } = await askClaude(env, b, body);
      spent += cost;
      verifyNumbers(parsed, body);
      await save(env, b.bill_id, parsed);
      done++;
    } catch { await bump(env, b.bill_id); failed++; }
    if (spentMonth + spent >= budget) break;
  }

  await metaSet(env, 'spend_month', spentMonth + spent);
  await metaSet(env, 'spend_total', (+m.spend_total || 0) + spent);
  await metaSet(env, 'last_summary', new Date().toISOString());
  return { done, failed, spent: +spent.toFixed(4), spentMonth: +(spentMonth + spent).toFixed(3) };
}

async function fetchDetail(env, billId) {
  const qs = new URLSearchParams({ KEY: env.ASSEMBLY_KEY, Type: 'json',
    BILL_ID: billId, pIndex: '1', pSize: '5' });
  const j = await (await fetch(`${ASSEMBLY}/${SVC_DETAIL}?${qs}`)).json();
  if (j?.RESULT) return null;
  const rows = j?.[SVC_DETAIL]?.find(x => x.row)?.row || [];
  const field = env.DETAIL_FIELD || 'DETAIL_CONTENT';
  return rows.map(r => r[field] || r.PROPOSE_REASON || r.SUMMARY || '')
             .filter(Boolean).join('\n').trim();
}

async function askClaude(env, b, body) {
  const res = await fetch(ANTHROPIC, {
    method: 'POST',
    headers: { 'x-api-key': env.ANTHROPIC_API_KEY,
               'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: MODEL, max_tokens: 1200, system: SYSTEM,
      messages: [{ role: 'user', content:
        `법안명: ${b.name}\n소관위원회: ${b.committee || '미배정'}\n분야 목록: ${CATS.join(', ')}\n\n제안이유 및 주요내용\n---\n${body.slice(0, 6000)}` }],
    }),
  });
  const j = await res.json();
  if (!res.ok) throw new Error(j?.error?.message || `HTTP ${res.status}`);
  const u = j.usage || {};
  const cost = (u.input_tokens || 0) / 1e6 * PRICE_IN + (u.output_tokens || 0) / 1e6 * PRICE_OUT;
  const raw = (j.content || []).map(c => c.text || '').join('').trim();
  const parsed = JSON.parse(raw.replace(/^```json\s*|```$/g, '').trim());
  return { parsed, cost };
}

/** 모델이 쓴 숫자가 원문에 실제로 있는지 대조. 없으면 강조를 벗긴다. */
function verifyNumbers(p, source) {
  const nums = Array.isArray(p.numbersUsed) ? p.numbersUsed : [];
  const missing = nums.filter(n => !source.includes(String(n)));
  if (missing.length) {
    p.case = String(p.case || '').replace(/\[\[(.+?)\]\]/g,
      (m, v) => missing.includes(v) ? v : m);
    if (!/\[\[/.test(p.case)) p.caseType = 'situation';
  }
  p.cats = (p.cats || []).filter(c => CATS.includes(c)).slice(0, 3);
}

const bump = (env, id) =>
  env.DB.prepare('UPDATE bills SET summary_try = summary_try + 1 WHERE bill_id = ?').bind(id).run();

const save = (env, id, p) => env.DB.prepare(`
  UPDATE bills SET gist=?, changes=?, case_type=?, case_text=?, who=?,
                   cats=?, cat_source='llm', summary_v=?,
                   summary_try=summary_try+1, updated_at=datetime('now')
  WHERE bill_id=?`).bind(
    p.gist || null, JSON.stringify(p.changes || []), p.caseType || 'situation',
    p.case || null, p.who || null, JSON.stringify(p.cats || []), PROMPT_V, id).run();
