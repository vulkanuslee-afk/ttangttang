-- 땅땅 D1 스키마
DROP TABLE IF EXISTS bills;
DROP TABLE IF EXISTS meta;

CREATE TABLE bills (
  bill_id      TEXT PRIMARY KEY,
  bill_no      TEXT UNIQUE,
  name         TEXT NOT NULL,
  rst          TEXT,
  publ_count   INTEGER DEFAULT 0,
  party        TEXT,
  committee    TEXT,

  propose_dt   TEXT,
  refer_dt     TEXT,
  proc_dt      TEXT,
  proc_result  TEXT,
  effect_dt    TEXT,
  stage        INTEGER DEFAULT 0,      -- 0 발의 1 심사 2 통과 3 공포

  open_time    TEXT,
  session_end  INTEGER DEFAULT 0,
  vote_y       INTEGER,
  vote_n       INTEGER,
  vote_a       INTEGER,

  cats         TEXT,
  cat_source   TEXT DEFAULT 'cmt',
  gist         TEXT,
  changes      TEXT,
  case_type    TEXT,
  case_text    TEXT,
  who          TEXT,
  summary_v    TEXT,
  summary_try  INTEGER DEFAULT 0,      -- 요약 시도 횟수 (실패 무한재시도 방지)

  link         TEXT,
  updated_at   TEXT
);

CREATE INDEX idx_stage   ON bills(stage, proc_dt DESC, propose_dt DESC);
CREATE INDEX idx_propose ON bills(propose_dt DESC);
CREATE INDEX idx_party   ON bills(party, stage);
CREATE INDEX idx_name    ON bills(name);
CREATE INDEX idx_pending ON bills(gist, summary_try, stage, propose_dt DESC);

-- 지출·상태 기록
CREATE TABLE meta (k TEXT PRIMARY KEY, v TEXT);

INSERT INTO meta (k, v) VALUES
  ('spend_total', '0'),
  ('spend_month', '0'),
  ('spend_month_at', ''),
  ('last_sync', ''),
  ('last_summary', '');
