-- The state store's schema at schema number 0, and its only copy. tools/store-db.mjs runs this file to create a
-- store. A composite foreign key is not checked while any of its columns is null, so each one whose child columns
-- may be null has a CHECK that keeps the finer column from standing without the coarser one. A trigger that keeps a
-- pair in agreement stays silent when a row it reads is missing, so the foreign key names that failure.

-- Store

CREATE TABLE store_meta(key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL) STRICT, WITHOUT ROWID;
CREATE TABLE migration(version INTEGER PRIMARY KEY NOT NULL, name TEXT NOT NULL, source_sha256 TEXT NOT NULL,
  applied_at INTEGER NOT NULL, tool_version TEXT NOT NULL) STRICT;

CREATE TABLE block_status(value TEXT PRIMARY KEY NOT NULL, is_retired INTEGER NOT NULL DEFAULT 0 CHECK (is_retired IN (0, 1)), note TEXT) STRICT, WITHOUT ROWID;
CREATE TABLE block_mode(value TEXT PRIMARY KEY NOT NULL, is_retired INTEGER NOT NULL DEFAULT 0 CHECK (is_retired IN (0, 1)), note TEXT) STRICT, WITHOUT ROWID;
CREATE TABLE gate(value TEXT PRIMARY KEY NOT NULL, is_retired INTEGER NOT NULL DEFAULT 0 CHECK (is_retired IN (0, 1)), note TEXT) STRICT, WITHOUT ROWID;
CREATE TABLE plan_kind(value TEXT PRIMARY KEY NOT NULL, is_retired INTEGER NOT NULL DEFAULT 0 CHECK (is_retired IN (0, 1)), note TEXT) STRICT, WITHOUT ROWID;
CREATE TABLE plan_state(value TEXT PRIMARY KEY NOT NULL, is_retired INTEGER NOT NULL DEFAULT 0 CHECK (is_retired IN (0, 1)), note TEXT) STRICT, WITHOUT ROWID;
CREATE TABLE revision_kind(value TEXT PRIMARY KEY NOT NULL, is_retired INTEGER NOT NULL DEFAULT 0 CHECK (is_retired IN (0, 1)), note TEXT) STRICT, WITHOUT ROWID;
CREATE TABLE entry_status(value TEXT PRIMARY KEY NOT NULL, is_retired INTEGER NOT NULL DEFAULT 0 CHECK (is_retired IN (0, 1)), note TEXT) STRICT, WITHOUT ROWID;
CREATE TABLE entry_decision(value TEXT PRIMARY KEY NOT NULL, is_retired INTEGER NOT NULL DEFAULT 0 CHECK (is_retired IN (0, 1)), note TEXT) STRICT, WITHOUT ROWID;
CREATE TABLE entry_kind(value TEXT PRIMARY KEY NOT NULL, is_retired INTEGER NOT NULL DEFAULT 0 CHECK (is_retired IN (0, 1)), note TEXT) STRICT, WITHOUT ROWID;
CREATE TABLE entry_source(value TEXT PRIMARY KEY NOT NULL, is_retired INTEGER NOT NULL DEFAULT 0 CHECK (is_retired IN (0, 1)), note TEXT) STRICT, WITHOUT ROWID;
CREATE TABLE severity(value TEXT PRIMARY KEY NOT NULL, is_retired INTEGER NOT NULL DEFAULT 0 CHECK (is_retired IN (0, 1)), note TEXT) STRICT, WITHOUT ROWID;
CREATE TABLE impact(value TEXT PRIMARY KEY NOT NULL, is_retired INTEGER NOT NULL DEFAULT 0 CHECK (is_retired IN (0, 1)), note TEXT) STRICT, WITHOUT ROWID;
CREATE TABLE size(value TEXT PRIMARY KEY NOT NULL, is_retired INTEGER NOT NULL DEFAULT 0 CHECK (is_retired IN (0, 1)), note TEXT) STRICT, WITHOUT ROWID;
CREATE TABLE priority(value TEXT PRIMARY KEY NOT NULL, is_retired INTEGER NOT NULL DEFAULT 0 CHECK (is_retired IN (0, 1)), note TEXT) STRICT, WITHOUT ROWID;
CREATE TABLE dismissal_kind(value TEXT PRIMARY KEY NOT NULL, is_retired INTEGER NOT NULL DEFAULT 0 CHECK (is_retired IN (0, 1)), note TEXT) STRICT, WITHOUT ROWID;
CREATE TABLE later_case(value TEXT PRIMARY KEY NOT NULL, is_retired INTEGER NOT NULL DEFAULT 0 CHECK (is_retired IN (0, 1)), note TEXT) STRICT, WITHOUT ROWID;
CREATE TABLE resolution_outcome(value TEXT PRIMARY KEY NOT NULL, is_retired INTEGER NOT NULL DEFAULT 0 CHECK (is_retired IN (0, 1)), note TEXT) STRICT, WITHOUT ROWID;
CREATE TABLE question_state(value TEXT PRIMARY KEY NOT NULL, is_retired INTEGER NOT NULL DEFAULT 0 CHECK (is_retired IN (0, 1)), note TEXT) STRICT, WITHOUT ROWID;
CREATE TABLE report_status(value TEXT PRIMARY KEY NOT NULL, is_retired INTEGER NOT NULL DEFAULT 0 CHECK (is_retired IN (0, 1)), note TEXT) STRICT, WITHOUT ROWID;
CREATE TABLE actor(value TEXT PRIMARY KEY NOT NULL, is_retired INTEGER NOT NULL DEFAULT 0 CHECK (is_retired IN (0, 1)), note TEXT) STRICT, WITHOUT ROWID;
CREATE TABLE link_case(value TEXT PRIMARY KEY NOT NULL, is_retired INTEGER NOT NULL DEFAULT 0 CHECK (is_retired IN (0, 1)), note TEXT) STRICT, WITHOUT ROWID;
CREATE TABLE reserve_case(value TEXT PRIMARY KEY NOT NULL, is_retired INTEGER NOT NULL DEFAULT 0 CHECK (is_retired IN (0, 1)), note TEXT) STRICT, WITHOUT ROWID;
CREATE TABLE scope_case(value TEXT PRIMARY KEY NOT NULL, is_retired INTEGER NOT NULL DEFAULT 0 CHECK (is_retired IN (0, 1)), note TEXT) STRICT, WITHOUT ROWID;
CREATE TABLE unit_kind(value TEXT PRIMARY KEY NOT NULL, is_retired INTEGER NOT NULL DEFAULT 0 CHECK (is_retired IN (0, 1)), note TEXT) STRICT, WITHOUT ROWID;
CREATE TABLE pull_via(value TEXT PRIMARY KEY NOT NULL, is_retired INTEGER NOT NULL DEFAULT 0 CHECK (is_retired IN (0, 1)), note TEXT) STRICT, WITHOUT ROWID;
CREATE TABLE entry_link_kind(value TEXT PRIMARY KEY NOT NULL, is_retired INTEGER NOT NULL DEFAULT 0 CHECK (is_retired IN (0, 1)), note TEXT) STRICT, WITHOUT ROWID;
CREATE TABLE commit_link_kind(value TEXT PRIMARY KEY NOT NULL, is_retired INTEGER NOT NULL DEFAULT 0 CHECK (is_retired IN (0, 1)), note TEXT) STRICT, WITHOUT ROWID;
CREATE TABLE usage_source(value TEXT PRIMARY KEY NOT NULL, is_retired INTEGER NOT NULL DEFAULT 0 CHECK (is_retired IN (0, 1)), note TEXT) STRICT, WITHOUT ROWID;
CREATE TABLE plan_source(value TEXT PRIMARY KEY NOT NULL, is_retired INTEGER NOT NULL DEFAULT 0 CHECK (is_retired IN (0, 1)), note TEXT) STRICT, WITHOUT ROWID;

INSERT INTO block_status(value) VALUES ('todo'), ('done'), ('skip'), ('backlogged'), ('blocked'), ('parked');
INSERT INTO block_mode(value) VALUES ('feature'), ('section'), ('fix');
INSERT INTO gate(value) VALUES ('green'), ('red-baseline'), ('build-only');
INSERT INTO plan_kind(value) VALUES ('authored'), ('backlog'), ('audit-issues'), ('hand-inventory');
INSERT INTO plan_state(value) VALUES ('draft'), ('approved'), ('closed');
INSERT INTO revision_kind(value) VALUES ('draft'), ('refined'), ('approved'), ('amended'), ('launch-snapshot');
INSERT INTO entry_status(value) VALUES ('open'), ('needs-attention'), ('fixed'), ('stale'), ('dropped');
INSERT INTO entry_decision(value) VALUES ('ACTIONABLE'), ('NEEDS_USER'), ('DEFER'), ('SKIP');
INSERT INTO entry_kind(value) VALUES ('defect'), ('feature'), ('enhancement'), ('cleanup');
INSERT INTO entry_source(value) VALUES ('run'), ('park'), ('audit'), ('enhance'), ('survey'), ('operator');
INSERT INTO severity(value) VALUES ('critical'), ('high'), ('medium'), ('low'), ('nit');
INSERT INTO impact(value) VALUES ('transformative'), ('high'), ('moderate'), ('marginal');
INSERT INTO size(value) VALUES ('trivial'), ('small'), ('medium'), ('large');
INSERT INTO priority(value) VALUES ('urgent'), ('high'), ('normal'), ('low');
INSERT INTO dismissal_kind(value) VALUES ('skipped'), ('later'), ('escalated'), ('legacy-spec'), ('declined'),
  ('part-dropped'), ('user-ruled');
INSERT INTO later_case(value) VALUES ('prescribed'), ('excluded'), ('other-owner');
INSERT INTO resolution_outcome(value) VALUES ('closed'), ('declined'), ('amended'), ('backlogged'), ('open-gap'),
  ('open-nit');
INSERT INTO question_state(value) VALUES ('open'), ('answered'), ('moot');
INSERT INTO report_status(value) VALUES ('FIXED'), ('STALE'), ('SKIPPED'), ('FAILED'), ('UNREPORTED');
INSERT INTO actor(value) VALUES ('engine'), ('agent'), ('operator'), ('owner'), ('tool'), ('import');
INSERT INTO link_case(value) VALUES ('linked'), ('none'), ('unresolved');
INSERT INTO reserve_case(value) VALUES ('reserved'), ('unreserved'), ('imported');
INSERT INTO scope_case(value) VALUES ('project'), ('run'), ('launch'), ('unit'), ('round');
INSERT INTO unit_kind(value) VALUES ('block'), ('pass'), ('audit-unit'), ('main');
INSERT INTO pull_via(value) VALUES ('block'), ('pulled');
INSERT INTO entry_link_kind(value) VALUES ('supersedes'), ('carries-pulled'), ('reopens'), ('duplicate-of'),
  ('split-from');
INSERT INTO commit_link_kind(value) VALUES ('block-commit'), ('park-commit'), ('kept-branch');
INSERT INTO usage_source(value) VALUES ('transcript'), ('none');
INSERT INTO plan_source(value) VALUES ('store'), ('file');

CREATE TABLE known_value(domain TEXT NOT NULL, value TEXT NOT NULL, note TEXT, PRIMARY KEY(domain, value))
  STRICT, WITHOUT ROWID;

CREATE TABLE import_source(import_source_id INTEGER PRIMARY KEY NOT NULL, path TEXT NOT NULL, sha256 TEXT NOT NULL,
  body_id INTEGER NOT NULL REFERENCES document_body, imported_at INTEGER NOT NULL, importer_version TEXT NOT NULL,
  UNIQUE(path, sha256)) STRICT;

-- Prose

CREATE TABLE document_body(body_id INTEGER PRIMARY KEY NOT NULL, sha256 TEXT UNIQUE, bytes INTEGER NOT NULL,
  text TEXT NOT NULL, redacted_at INTEGER, created_at INTEGER NOT NULL,
  CHECK ((redacted_at IS NULL) = (sha256 IS NOT NULL))) STRICT;

-- Project and plan

CREATE TABLE project(project_id INTEGER PRIMARY KEY NOT NULL, key TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  settings_json TEXT NOT NULL, created_at INTEGER NOT NULL) STRICT;

CREATE TABLE plan(plan_id INTEGER PRIMARY KEY NOT NULL, project_id INTEGER NOT NULL REFERENCES project,
  name TEXT NOT NULL, kind TEXT NOT NULL REFERENCES plan_kind, state TEXT NOT NULL REFERENCES plan_state,
  working_path TEXT, source TEXT NOT NULL DEFAULT 'file' REFERENCES plan_source,
  working_body_id INTEGER REFERENCES document_body, file_synced_at INTEGER,
  writer_unit_id INTEGER REFERENCES unit, writer_block_id INTEGER REFERENCES block,
  writer_case TEXT NOT NULL REFERENCES link_case, created_at INTEGER NOT NULL,
  import_source_id INTEGER REFERENCES import_source, source_ordinal INTEGER,
  UNIQUE(project_id, name), UNIQUE(project_id, plan_id),
  CHECK ((writer_case = 'linked') = (writer_unit_id IS NOT NULL OR writer_block_id IS NOT NULL))) STRICT;
CREATE UNIQUE INDEX plan_working_path ON plan(working_path) WHERE working_path IS NOT NULL;

CREATE TABLE plan_revision(plan_revision_id INTEGER PRIMARY KEY NOT NULL, plan_id INTEGER NOT NULL REFERENCES plan,
  rev INTEGER NOT NULL, kind TEXT NOT NULL REFERENCES revision_kind, title TEXT, goal TEXT NOT NULL,
  is_ordered INTEGER NOT NULL CHECK (is_ordered IN (0, 1)), suite TEXT NOT NULL, sweep TEXT NOT NULL,
  preamble_body_id INTEGER REFERENCES document_body, source_path TEXT, source_sha256 TEXT,
  source_body_id INTEGER REFERENCES document_body, file_keys_json TEXT,
  loaded_by TEXT NOT NULL REFERENCES actor, note TEXT, created_at INTEGER NOT NULL,
  import_source_id INTEGER REFERENCES import_source, source_ordinal INTEGER,
  UNIQUE(plan_id, rev), UNIQUE(plan_id, plan_revision_id)) STRICT;

CREATE TABLE block(block_id INTEGER PRIMARY KEY NOT NULL, plan_id INTEGER NOT NULL REFERENCES plan, key TEXT NOT NULL,
  status TEXT NOT NULL REFERENCES block_status, created_at INTEGER NOT NULL,
  import_source_id INTEGER REFERENCES import_source, source_ordinal INTEGER,
  UNIQUE(plan_id, key), UNIQUE(plan_id, block_id)) STRICT;

CREATE TABLE block_revision(block_id INTEGER NOT NULL REFERENCES block,
  plan_revision_id INTEGER NOT NULL REFERENCES plan_revision, position INTEGER NOT NULL, title TEXT NOT NULL,
  mode TEXT NOT NULL REFERENCES block_mode, gate TEXT NOT NULL REFERENCES gate, model TEXT, effort TEXT,
  test_selector TEXT, depends_on TEXT, body_id INTEGER NOT NULL REFERENCES document_body,
  tail_body_id INTEGER REFERENCES document_body,
  PRIMARY KEY(block_id, plan_revision_id), UNIQUE(plan_revision_id, position)) STRICT, WITHOUT ROWID;
CREATE TRIGGER block_revision_plan_insert BEFORE INSERT ON block_revision
WHEN (SELECT plan_id FROM block WHERE block_id = NEW.block_id)
  <> (SELECT plan_id FROM plan_revision WHERE plan_revision_id = NEW.plan_revision_id)
BEGIN SELECT RAISE(ABORT, 'block_revision: the block and the revision belong to different plans'); END;
CREATE TRIGGER block_revision_plan_update BEFORE UPDATE OF block_id, plan_revision_id ON block_revision
WHEN (SELECT plan_id FROM block WHERE block_id = NEW.block_id)
  <> (SELECT plan_id FROM plan_revision WHERE plan_revision_id = NEW.plan_revision_id)
BEGIN SELECT RAISE(ABORT, 'block_revision: the block and the revision belong to different plans'); END;

CREATE TRIGGER plan_writer_insert BEFORE INSERT ON plan
WHEN EXISTS (SELECT 1 FROM unit, block WHERE unit_id = NEW.writer_unit_id AND block_id = NEW.writer_block_id)
  AND NOT EXISTS (SELECT 1 FROM unit_block WHERE unit_id = NEW.writer_unit_id AND block_id = NEW.writer_block_id)
BEGIN SELECT RAISE(ABORT, 'plan: the writer block is no member of the writer unit'); END;
CREATE TRIGGER plan_writer_update BEFORE UPDATE OF writer_unit_id, writer_block_id ON plan
WHEN EXISTS (SELECT 1 FROM unit, block WHERE unit_id = NEW.writer_unit_id AND block_id = NEW.writer_block_id)
  AND NOT EXISTS (SELECT 1 FROM unit_block WHERE unit_id = NEW.writer_unit_id AND block_id = NEW.writer_block_id)
BEGIN SELECT RAISE(ABORT, 'plan: the writer block is no member of the writer unit'); END;

CREATE TABLE revision_entry(plan_revision_id INTEGER NOT NULL REFERENCES plan_revision,
  entry_revision_id INTEGER NOT NULL REFERENCES entry_revision, block_id INTEGER NOT NULL REFERENCES block,
  position INTEGER NOT NULL,
  PRIMARY KEY(plan_revision_id, entry_revision_id), UNIQUE(plan_revision_id, block_id, position)) STRICT, WITHOUT ROWID;
CREATE TRIGGER revision_entry_plan_insert BEFORE INSERT ON revision_entry
WHEN (SELECT e.plan_id FROM entry_revision er JOIN entry e ON e.entry_id = er.entry_id
      WHERE er.entry_revision_id = NEW.entry_revision_id)
    <> (SELECT plan_id FROM plan_revision WHERE plan_revision_id = NEW.plan_revision_id)
  OR (SELECT plan_id FROM block WHERE block_id = NEW.block_id)
    <> (SELECT plan_id FROM plan_revision WHERE plan_revision_id = NEW.plan_revision_id)
BEGIN SELECT RAISE(ABORT, 'revision_entry: the entry or the block is not in the plan of the revision'); END;
-- A move changes entry.plan_id while an old plan revision keeps the entry, so an update checks the entry half only
-- when it changes the entry revision or the plan revision.
CREATE TRIGGER revision_entry_plan_update BEFORE UPDATE OF plan_revision_id, entry_revision_id, block_id
  ON revision_entry
WHEN ((NEW.entry_revision_id IS NOT OLD.entry_revision_id OR NEW.plan_revision_id IS NOT OLD.plan_revision_id)
    AND (SELECT e.plan_id FROM entry_revision er JOIN entry e ON e.entry_id = er.entry_id
      WHERE er.entry_revision_id = NEW.entry_revision_id)
    <> (SELECT plan_id FROM plan_revision WHERE plan_revision_id = NEW.plan_revision_id))
  OR (SELECT plan_id FROM block WHERE block_id = NEW.block_id)
    <> (SELECT plan_id FROM plan_revision WHERE plan_revision_id = NEW.plan_revision_id)
BEGIN SELECT RAISE(ABORT, 'revision_entry: the entry or the block is not in the plan of the revision'); END;
CREATE TRIGGER revision_entry_once_insert BEFORE INSERT ON revision_entry
WHEN EXISTS (SELECT 1 FROM revision_entry re JOIN entry_revision held ON held.entry_revision_id = re.entry_revision_id
    JOIN entry_revision added ON added.entry_revision_id = NEW.entry_revision_id
  WHERE re.plan_revision_id = NEW.plan_revision_id AND held.entry_id = added.entry_id
    AND re.entry_revision_id <> NEW.entry_revision_id)
BEGIN SELECT RAISE(ABORT, 'revision_entry: the revision already holds another revision of this entry'); END;
CREATE TRIGGER revision_entry_once_update BEFORE UPDATE OF plan_revision_id, entry_revision_id ON revision_entry
WHEN EXISTS (SELECT 1 FROM revision_entry re JOIN entry_revision held ON held.entry_revision_id = re.entry_revision_id
    JOIN entry_revision added ON added.entry_revision_id = NEW.entry_revision_id
  WHERE re.plan_revision_id = NEW.plan_revision_id AND held.entry_id = added.entry_id
    AND re.entry_revision_id <> NEW.entry_revision_id
    AND NOT (re.plan_revision_id = OLD.plan_revision_id AND re.entry_revision_id = OLD.entry_revision_id))
BEGIN SELECT RAISE(ABORT, 'revision_entry: the revision already holds another revision of this entry'); END;

CREATE TABLE launch_plan(launch_id INTEGER NOT NULL REFERENCES launch, plan_id INTEGER NOT NULL REFERENCES plan,
  read_revision_id INTEGER NOT NULL, written_revision_id INTEGER,
  PRIMARY KEY(launch_id, plan_id),
  FOREIGN KEY(plan_id, read_revision_id) REFERENCES plan_revision(plan_id, plan_revision_id),
  FOREIGN KEY(plan_id, written_revision_id) REFERENCES plan_revision(plan_id, plan_revision_id)) STRICT, WITHOUT ROWID;
CREATE TRIGGER launch_plan_project_insert BEFORE INSERT ON launch_plan
WHEN (SELECT r.project_id FROM launch l JOIN run r ON r.run_id = l.run_id WHERE l.launch_id = NEW.launch_id)
  <> (SELECT project_id FROM plan WHERE plan_id = NEW.plan_id)
BEGIN SELECT RAISE(ABORT, 'launch_plan: the launch and the plan belong to different projects'); END;
CREATE TRIGGER launch_plan_project_update BEFORE UPDATE OF launch_id, plan_id ON launch_plan
WHEN (SELECT r.project_id FROM launch l JOIN run r ON r.run_id = l.run_id WHERE l.launch_id = NEW.launch_id)
  <> (SELECT project_id FROM plan WHERE plan_id = NEW.plan_id)
BEGIN SELECT RAISE(ABORT, 'launch_plan: the launch and the plan belong to different projects'); END;

-- Entry

CREATE TABLE entry(entry_id INTEGER PRIMARY KEY NOT NULL, project_id INTEGER NOT NULL REFERENCES project,
  plan_id INTEGER NOT NULL, block_id INTEGER NOT NULL, key TEXT NOT NULL, original_key TEXT,
  status TEXT NOT NULL REFERENCES entry_status, decision TEXT NOT NULL REFERENCES entry_decision,
  kind TEXT REFERENCES entry_kind, source TEXT NOT NULL REFERENCES entry_source, source_ref TEXT, topic TEXT,
  severity TEXT REFERENCES severity, impact TEXT REFERENCES impact, priority TEXT REFERENCES priority,
  size TEXT REFERENCES size, lens TEXT, theme TEXT, loc INTEGER, branch TEXT,
  writer_unit_id INTEGER REFERENCES unit, writer_case TEXT NOT NULL REFERENCES link_case,
  source_finding_id INTEGER,
  held_for_block_id INTEGER REFERENCES block, held_case TEXT NOT NULL REFERENCES link_case, hold_note TEXT,
  closed_by_round_id INTEGER REFERENCES round, closed_by_case TEXT NOT NULL REFERENCES link_case,
  closed_by_note TEXT, is_placeholder INTEGER NOT NULL CHECK (is_placeholder IN (0, 1)),
  retired_at_launch_id INTEGER REFERENCES launch, gone_at INTEGER, keys_json TEXT, created_at INTEGER NOT NULL,
  created_by_call_id INTEGER REFERENCES agent_call, import_source_id INTEGER REFERENCES import_source,
  source_ordinal INTEGER,
  FOREIGN KEY(plan_id, block_id) REFERENCES block(plan_id, block_id),
  FOREIGN KEY(project_id, plan_id) REFERENCES plan(project_id, plan_id),
  CHECK ((writer_case = 'linked') = (writer_unit_id IS NOT NULL)),
  CHECK ((held_case = 'linked') = (held_for_block_id IS NOT NULL)),
  CHECK ((closed_by_case = 'linked') = (closed_by_round_id IS NOT NULL))) STRICT;
CREATE UNIQUE INDEX entry_key ON entry(project_id, key) WHERE retired_at_launch_id IS NULL;

CREATE TABLE entry_file(entry_id INTEGER NOT NULL REFERENCES entry, position INTEGER NOT NULL,
  file_path TEXT NOT NULL, line_from INTEGER, line_to INTEGER, PRIMARY KEY(entry_id, position)) STRICT, WITHOUT ROWID;

CREATE TABLE entry_revision(entry_revision_id INTEGER PRIMARY KEY NOT NULL, entry_id INTEGER NOT NULL REFERENCES entry,
  n INTEGER NOT NULL, title TEXT NOT NULL, what_body_id INTEGER NOT NULL REFERENCES document_body,
  fix_body_id INTEGER REFERENCES document_body, evidence_body_id INTEGER REFERENCES document_body,
  options_body_id INTEGER REFERENCES document_body, recommendation_body_id INTEGER REFERENCES document_body,
  actor TEXT NOT NULL REFERENCES actor, created_at INTEGER NOT NULL, created_by_call_id INTEGER REFERENCES agent_call,
  import_source_id INTEGER REFERENCES import_source, source_ordinal INTEGER,
  UNIQUE(entry_id, n), UNIQUE(entry_id, entry_revision_id)) STRICT;

CREATE TABLE entry_origin(entry_origin_id INTEGER PRIMARY KEY NOT NULL, entry_id INTEGER NOT NULL REFERENCES entry,
  block_id INTEGER REFERENCES block, parked_unit_id INTEGER REFERENCES unit,
  origin_case TEXT NOT NULL REFERENCES link_case, origin_text TEXT, created_at INTEGER NOT NULL,
  created_by_call_id INTEGER REFERENCES agent_call, import_source_id INTEGER REFERENCES import_source,
  source_ordinal INTEGER,
  CHECK ((origin_case = 'linked') = (block_id IS NOT NULL))) STRICT;

CREATE TABLE entry_link(from_entry_id INTEGER NOT NULL REFERENCES entry, to_entry_id INTEGER NOT NULL REFERENCES entry,
  kind TEXT NOT NULL REFERENCES entry_link_kind, PRIMARY KEY(from_entry_id, to_entry_id, kind)) STRICT, WITHOUT ROWID;

CREATE TABLE entry_note(entry_note_id INTEGER PRIMARY KEY NOT NULL, entry_id INTEGER NOT NULL REFERENCES entry,
  kind TEXT NOT NULL, actor TEXT NOT NULL REFERENCES actor, body_id INTEGER NOT NULL REFERENCES document_body,
  created_at INTEGER NOT NULL, created_by_call_id INTEGER REFERENCES agent_call,
  import_source_id INTEGER REFERENCES import_source, source_ordinal INTEGER) STRICT;

-- Run, launch, unit, round, call

CREATE TABLE run(run_id INTEGER PRIMARY KEY NOT NULL, project_id INTEGER NOT NULL REFERENCES project,
  key TEXT NOT NULL UNIQUE, run_id_arg TEXT NOT NULL, note TEXT, created_at INTEGER NOT NULL,
  import_source_id INTEGER REFERENCES import_source, source_ordinal INTEGER) STRICT;

CREATE TABLE launch(launch_id INTEGER PRIMARY KEY NOT NULL, run_id INTEGER NOT NULL REFERENCES run, n INTEGER NOT NULL,
  engine TEXT, kind TEXT, reserve_case TEXT NOT NULL REFERENCES reserve_case, target_repo TEXT,
  base_commit TEXT, key_secret TEXT, reserved_at INTEGER, launch_dir TEXT, created_at INTEGER NOT NULL,
  import_source_id INTEGER REFERENCES import_source, source_ordinal INTEGER,
  UNIQUE(run_id, n),
  CHECK ((reserve_case = 'reserved') = (key_secret IS NOT NULL)),
  CHECK ((reserve_case = 'reserved') = (reserved_at IS NOT NULL))) STRICT;

-- engine and target_repo hold what the runtime record states, so they may differ from the launch's copies.
CREATE TABLE workflow_run(workflow_run_id INTEGER PRIMARY KEY NOT NULL, launch_id INTEGER NOT NULL REFERENCES launch,
  wf_id TEXT NOT NULL UNIQUE, session_id TEXT, engine TEXT, target_repo TEXT,
  was_resumed INTEGER NOT NULL CHECK (was_resumed IN (0, 1)),
  engine_version TEXT, change_policy TEXT, delivery TEXT, args_json TEXT, status TEXT, outcome TEXT, halt_kind TEXT,
  halt_reason TEXT, started_at INTEGER, ended_at INTEGER, result_json TEXT,
  raw_record_document_id INTEGER REFERENCES document, journal_document_id INTEGER REFERENCES document,
  record_sha256 TEXT, ingested_at INTEGER, ingest_version TEXT, ingest_fault TEXT, folded_at INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE(launch_id, workflow_run_id)) STRICT;

CREATE TABLE launch_input(launch_id INTEGER NOT NULL REFERENCES launch, name TEXT NOT NULL,
  document_id INTEGER NOT NULL REFERENCES document, PRIMARY KEY(launch_id, name)) STRICT, WITHOUT ROWID;

CREATE TABLE unit(unit_id INTEGER PRIMARY KEY NOT NULL, launch_id INTEGER NOT NULL REFERENCES launch, key TEXT NOT NULL,
  kind TEXT NOT NULL REFERENCES unit_kind, model TEXT, effort TEXT, outcome TEXT, halt_kind TEXT,
  reported_rounds INTEGER, reported_closing_pass INTEGER, reported_regression INTEGER, reported_json TEXT,
  created_at INTEGER NOT NULL, import_source_id INTEGER REFERENCES import_source, source_ordinal INTEGER,
  UNIQUE(launch_id, key), UNIQUE(launch_id, unit_id)) STRICT;

CREATE TABLE unit_block(unit_id INTEGER NOT NULL REFERENCES unit, block_id INTEGER NOT NULL REFERENCES block,
  PRIMARY KEY(unit_id, block_id)) STRICT, WITHOUT ROWID;
CREATE TRIGGER unit_block_project_insert BEFORE INSERT ON unit_block
WHEN (SELECT r.project_id FROM unit u JOIN launch l ON l.launch_id = u.launch_id JOIN run r ON r.run_id = l.run_id
      WHERE u.unit_id = NEW.unit_id)
  <> (SELECT p.project_id FROM block b JOIN plan p ON p.plan_id = b.plan_id WHERE b.block_id = NEW.block_id)
BEGIN SELECT RAISE(ABORT, 'unit_block: the unit and the block belong to different projects'); END;
CREATE TRIGGER unit_block_project_update BEFORE UPDATE OF unit_id, block_id ON unit_block
WHEN (SELECT r.project_id FROM unit u JOIN launch l ON l.launch_id = u.launch_id JOIN run r ON r.run_id = l.run_id
      WHERE u.unit_id = NEW.unit_id)
  <> (SELECT p.project_id FROM block b JOIN plan p ON p.plan_id = b.plan_id WHERE b.block_id = NEW.block_id)
BEGIN SELECT RAISE(ABORT, 'unit_block: the unit and the block belong to different projects'); END;

CREATE TABLE unit_entry(unit_id INTEGER NOT NULL REFERENCES unit, entry_id INTEGER NOT NULL,
  via TEXT NOT NULL REFERENCES pull_via, entry_revision_id INTEGER NOT NULL,
  PRIMARY KEY(unit_id, entry_id, via),
  FOREIGN KEY(entry_id, entry_revision_id) REFERENCES entry_revision(entry_id, entry_revision_id)) STRICT, WITHOUT ROWID;

CREATE TABLE round(round_id INTEGER PRIMARY KEY NOT NULL, unit_id INTEGER NOT NULL REFERENCES unit, n INTEGER NOT NULL,
  is_closing INTEGER NOT NULL CHECK (is_closing IN (0, 1)), created_at INTEGER NOT NULL,
  import_source_id INTEGER REFERENCES import_source, source_ordinal INTEGER,
  UNIQUE(unit_id, n), UNIQUE(unit_id, round_id)) STRICT;

CREATE TABLE round_entry(round_id INTEGER NOT NULL REFERENCES round, entry_id INTEGER NOT NULL REFERENCES entry,
  report_status TEXT NOT NULL REFERENCES report_status, is_confirmed INTEGER CHECK (is_confirmed IN (0, 1)),
  PRIMARY KEY(round_id, entry_id)) STRICT, WITHOUT ROWID;

CREATE TABLE agent_call(agent_call_id INTEGER PRIMARY KEY NOT NULL, launch_id INTEGER NOT NULL REFERENCES launch,
  unit_id INTEGER, round_id INTEGER, role TEXT NOT NULL, part TEXT NOT NULL,
  scope_case TEXT NOT NULL REFERENCES scope_case, first_seen_at INTEGER, last_seen_at INTEGER,
  created_at INTEGER NOT NULL,
  FOREIGN KEY(launch_id, unit_id) REFERENCES unit(launch_id, unit_id),
  FOREIGN KEY(unit_id, round_id) REFERENCES round(unit_id, round_id),
  CHECK (round_id IS NULL OR unit_id IS NOT NULL),
  CHECK (scope_case = CASE WHEN round_id IS NOT NULL THEN 'round' WHEN unit_id IS NOT NULL THEN 'unit' ELSE 'launch' END)) STRICT;
CREATE UNIQUE INDEX agent_call_key ON agent_call(launch_id, ifnull(unit_id, 0), ifnull(round_id, 0), role, part);

CREATE TABLE agent_execution(agent_execution_id INTEGER PRIMARY KEY NOT NULL,
  agent_call_id INTEGER NOT NULL REFERENCES agent_call, workflow_run_id INTEGER NOT NULL REFERENCES workflow_run,
  runtime_agent_id TEXT, progress_index INTEGER, label TEXT NOT NULL, phase TEXT, model_requested TEXT,
  model_resolved TEXT, effort TEXT, speed TEXT, service_tier TEXT, state TEXT NOT NULL,
  is_cached INTEGER NOT NULL CHECK (is_cached IN (0, 1)), error TEXT, queued_at INTEGER, started_at INTEGER,
  ended_at INTEGER, tool_calls INTEGER, context_tokens INTEGER, usage_source TEXT NOT NULL REFERENCES usage_source,
  input_tokens INTEGER, output_tokens INTEGER, cache_read_tokens INTEGER, cache_write_5m_tokens INTEGER,
  cache_write_1h_tokens INTEGER, thinking_tokens INTEGER, web_search_requests INTEGER, web_fetch_requests INTEGER,
  turns INTEGER, partial_messages INTEGER, return_json TEXT, created_at INTEGER NOT NULL,
  CHECK (runtime_agent_id IS NOT NULL OR progress_index IS NOT NULL),
  CHECK (usage_source <> 'none' OR (input_tokens IS NULL AND output_tokens IS NULL AND cache_read_tokens IS NULL
    AND cache_write_5m_tokens IS NULL AND cache_write_1h_tokens IS NULL AND thinking_tokens IS NULL
    AND web_search_requests IS NULL AND web_fetch_requests IS NULL AND partial_messages IS NULL))) STRICT;
CREATE UNIQUE INDEX agent_execution_agent ON agent_execution(workflow_run_id, runtime_agent_id)
  WHERE runtime_agent_id IS NOT NULL;
-- A resume rewrites the record and gives an index to another execution, so the index is a key only without an agent id.
CREATE UNIQUE INDEX agent_execution_progress ON agent_execution(workflow_run_id, progress_index)
  WHERE runtime_agent_id IS NULL;
CREATE TRIGGER agent_execution_launch_insert BEFORE INSERT ON agent_execution
WHEN (SELECT launch_id FROM agent_call WHERE agent_call_id = NEW.agent_call_id)
  <> (SELECT launch_id FROM workflow_run WHERE workflow_run_id = NEW.workflow_run_id)
BEGIN SELECT RAISE(ABORT, 'agent_execution: the call and the workflow run belong to different launches'); END;
CREATE TRIGGER agent_execution_launch_update BEFORE UPDATE OF agent_call_id, workflow_run_id ON agent_execution
WHEN (SELECT launch_id FROM agent_call WHERE agent_call_id = NEW.agent_call_id)
  <> (SELECT launch_id FROM workflow_run WHERE workflow_run_id = NEW.workflow_run_id)
BEGIN SELECT RAISE(ABORT, 'agent_execution: the call and the workflow run belong to different launches'); END;

-- Documents

CREATE TABLE document(document_id INTEGER PRIMARY KEY NOT NULL, project_id INTEGER NOT NULL REFERENCES project,
  run_id INTEGER REFERENCES run, launch_id INTEGER REFERENCES launch, unit_id INTEGER, round_id INTEGER,
  part TEXT NOT NULL, kind TEXT NOT NULL,
  seq INTEGER NOT NULL, title TEXT, format TEXT NOT NULL, body_id INTEGER NOT NULL REFERENCES document_body,
  replaces_document_id INTEGER REFERENCES document, is_current INTEGER NOT NULL CHECK (is_current IN (0, 1)),
  scope_case TEXT NOT NULL REFERENCES scope_case, created_at INTEGER NOT NULL,
  created_by_call_id INTEGER REFERENCES agent_call, import_source_id INTEGER REFERENCES import_source,
  source_ordinal INTEGER,
  FOREIGN KEY(launch_id, unit_id) REFERENCES unit(launch_id, unit_id),
  FOREIGN KEY(unit_id, round_id) REFERENCES round(unit_id, round_id),
  CHECK (round_id IS NULL OR unit_id IS NOT NULL), CHECK (unit_id IS NULL OR launch_id IS NOT NULL),
  CHECK (run_id IS NULL OR launch_id IS NULL),
  CHECK (scope_case = CASE WHEN round_id IS NOT NULL THEN 'round' WHEN unit_id IS NOT NULL THEN 'unit'
    WHEN launch_id IS NOT NULL THEN 'launch' WHEN run_id IS NOT NULL THEN 'run' ELSE 'project' END)) STRICT;
CREATE UNIQUE INDEX document_key ON document(project_id, ifnull(run_id, 0), ifnull(launch_id, 0), ifnull(unit_id, 0),
  ifnull(round_id, 0), part, kind, seq) WHERE is_current = 1;
CREATE TRIGGER document_project_insert BEFORE INSERT ON document
WHEN NEW.launch_id IS NOT NULL AND (SELECT r.project_id FROM launch l JOIN run r ON r.run_id = l.run_id
  WHERE l.launch_id = NEW.launch_id) <> NEW.project_id
BEGIN SELECT RAISE(ABORT, 'document: the launch belongs to another project'); END;
CREATE TRIGGER document_project_update BEFORE UPDATE OF project_id, launch_id ON document
WHEN NEW.launch_id IS NOT NULL AND (SELECT r.project_id FROM launch l JOIN run r ON r.run_id = l.run_id
  WHERE l.launch_id = NEW.launch_id) <> NEW.project_id
BEGIN SELECT RAISE(ABORT, 'document: the launch belongs to another project'); END;
CREATE TRIGGER document_run_insert BEFORE INSERT ON document
WHEN NEW.run_id IS NOT NULL AND (SELECT project_id FROM run WHERE run_id = NEW.run_id) <> NEW.project_id
BEGIN SELECT RAISE(ABORT, 'document: the run belongs to another project'); END;
CREATE TRIGGER document_run_update BEFORE UPDATE OF project_id, run_id ON document
WHEN NEW.run_id IS NOT NULL AND (SELECT project_id FROM run WHERE run_id = NEW.run_id) <> NEW.project_id
BEGIN SELECT RAISE(ABORT, 'document: the run belongs to another project'); END;

-- Links that are identity. A pair trigger checks only the row it guards, so a parent that changed its own link would
-- leave the pairs of its children unchecked. An UPDATE that keeps the value passes, since a write of a row sets
-- every column. entry.plan_id is no identity, since a move changes it and an old plan revision keeps the entries it
-- held.

CREATE TRIGGER launch_run_id_fixed BEFORE UPDATE OF run_id ON launch WHEN NEW.run_id IS NOT OLD.run_id
BEGIN SELECT RAISE(ABORT, 'launch.run_id is identity and cannot change'); END;
CREATE TRIGGER unit_launch_id_fixed BEFORE UPDATE OF launch_id ON unit WHEN NEW.launch_id IS NOT OLD.launch_id
BEGIN SELECT RAISE(ABORT, 'unit.launch_id is identity and cannot change'); END;
CREATE TRIGGER round_unit_id_fixed BEFORE UPDATE OF unit_id ON round WHEN NEW.unit_id IS NOT OLD.unit_id
BEGIN SELECT RAISE(ABORT, 'round.unit_id is identity and cannot change'); END;
CREATE TRIGGER workflow_run_launch_id_fixed BEFORE UPDATE OF launch_id ON workflow_run
WHEN NEW.launch_id IS NOT OLD.launch_id
BEGIN SELECT RAISE(ABORT, 'workflow_run.launch_id is identity and cannot change'); END;
CREATE TRIGGER agent_call_launch_id_fixed BEFORE UPDATE OF launch_id ON agent_call
WHEN NEW.launch_id IS NOT OLD.launch_id
BEGIN SELECT RAISE(ABORT, 'agent_call.launch_id is identity and cannot change'); END;
CREATE TRIGGER block_plan_id_fixed BEFORE UPDATE OF plan_id ON block WHEN NEW.plan_id IS NOT OLD.plan_id
BEGIN SELECT RAISE(ABORT, 'block.plan_id is identity and cannot change'); END;
CREATE TRIGGER plan_revision_plan_id_fixed BEFORE UPDATE OF plan_id ON plan_revision
WHEN NEW.plan_id IS NOT OLD.plan_id
BEGIN SELECT RAISE(ABORT, 'plan_revision.plan_id is identity and cannot change'); END;
CREATE TRIGGER entry_revision_entry_id_fixed BEFORE UPDATE OF entry_id ON entry_revision
WHEN NEW.entry_id IS NOT OLD.entry_id
BEGIN SELECT RAISE(ABORT, 'entry_revision.entry_id is identity and cannot change'); END;
CREATE TRIGGER plan_project_id_fixed BEFORE UPDATE OF project_id ON plan WHEN NEW.project_id IS NOT OLD.project_id
BEGIN SELECT RAISE(ABORT, 'plan.project_id is identity and cannot change'); END;
CREATE TRIGGER run_project_id_fixed BEFORE UPDATE OF project_id ON run WHEN NEW.project_id IS NOT OLD.project_id
BEGIN SELECT RAISE(ABORT, 'run.project_id is identity and cannot change'); END;

-- Review records. content_key is the hash the store computes from the fields that make two rows one record.

CREATE TABLE dismissal(dismissal_id INTEGER PRIMARY KEY NOT NULL, run_id INTEGER NOT NULL REFERENCES run,
  unit_id INTEGER REFERENCES unit, round_id INTEGER, block_id INTEGER REFERENCES block, domain TEXT NOT NULL,
  kind TEXT NOT NULL REFERENCES dismissal_kind, file_path TEXT, line_from INTEGER, line_to INTEGER,
  place_class TEXT, gist TEXT NOT NULL, reason TEXT, later_case TEXT REFERENCES later_case, cited_path TEXT,
  cited_line INTEGER, question_id INTEGER REFERENCES question, retired_at_launch_id INTEGER REFERENCES launch,
  retired_by_call_id INTEGER REFERENCES agent_call, content_key TEXT NOT NULL, created_at INTEGER NOT NULL,
  created_by_call_id INTEGER REFERENCES agent_call, import_source_id INTEGER REFERENCES import_source,
  source_ordinal INTEGER,
  FOREIGN KEY(unit_id, round_id) REFERENCES round(unit_id, round_id),
  CHECK (round_id IS NULL OR unit_id IS NOT NULL), UNIQUE(run_id, content_key)) STRICT;

CREATE TABLE decision(decision_id INTEGER PRIMARY KEY NOT NULL, run_id INTEGER NOT NULL REFERENCES run,
  unit_id INTEGER REFERENCES unit, round_id INTEGER, block_id INTEGER REFERENCES block, kind TEXT NOT NULL,
  policy TEXT, file_path TEXT, line_from INTEGER, what_body_id INTEGER NOT NULL REFERENCES document_body,
  why_body_id INTEGER REFERENCES document_body, entry_id INTEGER REFERENCES entry,
  dismissal_id INTEGER REFERENCES dismissal, retired_at_launch_id INTEGER REFERENCES launch,
  content_key TEXT NOT NULL, created_at INTEGER NOT NULL, created_by_call_id INTEGER REFERENCES agent_call,
  import_source_id INTEGER REFERENCES import_source, source_ordinal INTEGER,
  FOREIGN KEY(unit_id, round_id) REFERENCES round(unit_id, round_id),
  CHECK (round_id IS NULL OR unit_id IS NOT NULL), UNIQUE(run_id, content_key)) STRICT;

CREATE TABLE amendment(amendment_id INTEGER PRIMARY KEY NOT NULL, run_id INTEGER NOT NULL REFERENCES run,
  unit_id INTEGER REFERENCES unit, round_id INTEGER, round_case TEXT NOT NULL REFERENCES link_case,
  block_id INTEGER REFERENCES block, body_id INTEGER NOT NULL REFERENCES document_body,
  clause_body_id INTEGER REFERENCES document_body, defect_path TEXT, defect_line INTEGER,
  defect_why_body_id INTEGER REFERENCES document_body, built_body_id INTEGER REFERENCES document_body,
  retired_at_launch_id INTEGER REFERENCES launch,
  folded_revision_id INTEGER REFERENCES plan_revision, folded_entry_revision_id INTEGER REFERENCES entry_revision,
  content_key TEXT NOT NULL, created_at INTEGER NOT NULL, created_by_call_id INTEGER REFERENCES agent_call,
  import_source_id INTEGER REFERENCES import_source, source_ordinal INTEGER,
  FOREIGN KEY(unit_id, round_id) REFERENCES round(unit_id, round_id),
  CHECK (round_id IS NULL OR unit_id IS NOT NULL),
  CHECK ((round_case = 'linked') = (round_id IS NOT NULL)), UNIQUE(run_id, content_key)) STRICT;

CREATE TABLE question(question_id INTEGER PRIMARY KEY NOT NULL, run_id INTEGER NOT NULL REFERENCES run,
  unit_id INTEGER REFERENCES unit, round_id INTEGER, block_id INTEGER REFERENCES block, finding_id INTEGER,
  entry_id INTEGER REFERENCES entry, body_id INTEGER NOT NULL REFERENCES document_body,
  state TEXT NOT NULL REFERENCES question_state, answer_body_id INTEGER REFERENCES document_body,
  answered_at INTEGER, answered_by TEXT REFERENCES actor, content_key TEXT NOT NULL, created_at INTEGER NOT NULL,
  created_by_call_id INTEGER REFERENCES agent_call, import_source_id INTEGER REFERENCES import_source,
  source_ordinal INTEGER,
  FOREIGN KEY(unit_id, round_id) REFERENCES round(unit_id, round_id),
  CHECK (round_id IS NULL OR unit_id IS NOT NULL), CHECK ((state = 'answered') = (answer_body_id IS NOT NULL)),
  UNIQUE(run_id, content_key)) STRICT;

CREATE TRIGGER dismissal_run_insert BEFORE INSERT ON dismissal
WHEN (NEW.unit_id IS NOT NULL AND (SELECT l.run_id FROM unit u JOIN launch l ON l.launch_id = u.launch_id
        WHERE u.unit_id = NEW.unit_id) <> NEW.run_id)
  OR (EXISTS (SELECT 1 FROM unit, block WHERE unit_id = NEW.unit_id AND block_id = NEW.block_id) AND NOT EXISTS
        (SELECT 1 FROM unit_block WHERE unit_id = NEW.unit_id AND block_id = NEW.block_id))
BEGIN SELECT RAISE(ABORT, 'dismissal: the unit belongs to another run, or the block is no member of the unit'); END;
CREATE TRIGGER dismissal_run_update BEFORE UPDATE OF run_id, unit_id, block_id ON dismissal
WHEN (NEW.unit_id IS NOT NULL AND (SELECT l.run_id FROM unit u JOIN launch l ON l.launch_id = u.launch_id
        WHERE u.unit_id = NEW.unit_id) <> NEW.run_id)
  OR (EXISTS (SELECT 1 FROM unit, block WHERE unit_id = NEW.unit_id AND block_id = NEW.block_id) AND NOT EXISTS
        (SELECT 1 FROM unit_block WHERE unit_id = NEW.unit_id AND block_id = NEW.block_id))
BEGIN SELECT RAISE(ABORT, 'dismissal: the unit belongs to another run, or the block is no member of the unit'); END;
CREATE TRIGGER decision_run_insert BEFORE INSERT ON decision
WHEN (NEW.unit_id IS NOT NULL AND (SELECT l.run_id FROM unit u JOIN launch l ON l.launch_id = u.launch_id
        WHERE u.unit_id = NEW.unit_id) <> NEW.run_id)
  OR (EXISTS (SELECT 1 FROM unit, block WHERE unit_id = NEW.unit_id AND block_id = NEW.block_id) AND NOT EXISTS
        (SELECT 1 FROM unit_block WHERE unit_id = NEW.unit_id AND block_id = NEW.block_id))
BEGIN SELECT RAISE(ABORT, 'decision: the unit belongs to another run, or the block is no member of the unit'); END;
CREATE TRIGGER decision_run_update BEFORE UPDATE OF run_id, unit_id, block_id ON decision
WHEN (NEW.unit_id IS NOT NULL AND (SELECT l.run_id FROM unit u JOIN launch l ON l.launch_id = u.launch_id
        WHERE u.unit_id = NEW.unit_id) <> NEW.run_id)
  OR (EXISTS (SELECT 1 FROM unit, block WHERE unit_id = NEW.unit_id AND block_id = NEW.block_id) AND NOT EXISTS
        (SELECT 1 FROM unit_block WHERE unit_id = NEW.unit_id AND block_id = NEW.block_id))
BEGIN SELECT RAISE(ABORT, 'decision: the unit belongs to another run, or the block is no member of the unit'); END;
CREATE TRIGGER amendment_run_insert BEFORE INSERT ON amendment
WHEN (NEW.unit_id IS NOT NULL AND (SELECT l.run_id FROM unit u JOIN launch l ON l.launch_id = u.launch_id
        WHERE u.unit_id = NEW.unit_id) <> NEW.run_id)
  OR (EXISTS (SELECT 1 FROM unit, block WHERE unit_id = NEW.unit_id AND block_id = NEW.block_id) AND NOT EXISTS
        (SELECT 1 FROM unit_block WHERE unit_id = NEW.unit_id AND block_id = NEW.block_id))
BEGIN SELECT RAISE(ABORT, 'amendment: the unit belongs to another run, or the block is no member of the unit'); END;
CREATE TRIGGER amendment_run_update BEFORE UPDATE OF run_id, unit_id, block_id ON amendment
WHEN (NEW.unit_id IS NOT NULL AND (SELECT l.run_id FROM unit u JOIN launch l ON l.launch_id = u.launch_id
        WHERE u.unit_id = NEW.unit_id) <> NEW.run_id)
  OR (EXISTS (SELECT 1 FROM unit, block WHERE unit_id = NEW.unit_id AND block_id = NEW.block_id) AND NOT EXISTS
        (SELECT 1 FROM unit_block WHERE unit_id = NEW.unit_id AND block_id = NEW.block_id))
BEGIN SELECT RAISE(ABORT, 'amendment: the unit belongs to another run, or the block is no member of the unit'); END;
CREATE TRIGGER question_run_insert BEFORE INSERT ON question
WHEN (NEW.unit_id IS NOT NULL AND (SELECT l.run_id FROM unit u JOIN launch l ON l.launch_id = u.launch_id
        WHERE u.unit_id = NEW.unit_id) <> NEW.run_id)
  OR (EXISTS (SELECT 1 FROM unit, block WHERE unit_id = NEW.unit_id AND block_id = NEW.block_id) AND NOT EXISTS
        (SELECT 1 FROM unit_block WHERE unit_id = NEW.unit_id AND block_id = NEW.block_id))
BEGIN SELECT RAISE(ABORT, 'question: the unit belongs to another run, or the block is no member of the unit'); END;
CREATE TRIGGER question_run_update BEFORE UPDATE OF run_id, unit_id, block_id ON question
WHEN (NEW.unit_id IS NOT NULL AND (SELECT l.run_id FROM unit u JOIN launch l ON l.launch_id = u.launch_id
        WHERE u.unit_id = NEW.unit_id) <> NEW.run_id)
  OR (EXISTS (SELECT 1 FROM unit, block WHERE unit_id = NEW.unit_id AND block_id = NEW.block_id) AND NOT EXISTS
        (SELECT 1 FROM unit_block WHERE unit_id = NEW.unit_id AND block_id = NEW.block_id))
BEGIN SELECT RAISE(ABORT, 'question: the unit belongs to another run, or the block is no member of the unit'); END;

-- Status changes

CREATE TABLE covered_field(subject_table TEXT NOT NULL, field TEXT NOT NULL, PRIMARY KEY(subject_table, field))
  STRICT, WITHOUT ROWID;
INSERT INTO covered_field(subject_table, field) VALUES ('block', 'status'), ('entry', 'status'),
  ('entry', 'decision'), ('entry', 'kind'), ('entry', 'severity'), ('entry', 'impact'), ('entry', 'priority'),
  ('entry', 'plan_id'), ('entry', 'block_id'), ('entry', 'held_for_block_id'), ('entry', 'held_case'),
  ('entry', 'closed_by_round_id'), ('entry', 'closed_by_case'), ('entry', 'retired_at_launch_id'), ('entry', 'gone_at'),
  ('plan', 'state'), ('question', 'state'), ('dismissal', 'retired_at_launch_id'),
  ('decision', 'retired_at_launch_id'), ('amendment', 'retired_at_launch_id');

CREATE TABLE status_edit(status_edit_id INTEGER PRIMARY KEY NOT NULL, launch_id INTEGER NOT NULL,
  workflow_run_id INTEGER NOT NULL, ordinal INTEGER NOT NULL, subject_table TEXT NOT NULL,
  subject_id INTEGER NOT NULL, field TEXT NOT NULL, value TEXT, guard_json TEXT, applied_at INTEGER,
  skipped_reason TEXT, created_at INTEGER NOT NULL,
  FOREIGN KEY(launch_id, workflow_run_id) REFERENCES workflow_run(launch_id, workflow_run_id),
  FOREIGN KEY(subject_table, field) REFERENCES covered_field(subject_table, field),
  UNIQUE(launch_id, subject_table, subject_id, field), UNIQUE(workflow_run_id, ordinal)) STRICT;

CREATE TABLE status_event(status_event_id INTEGER PRIMARY KEY NOT NULL, at INTEGER NOT NULL,
  effective_at INTEGER NOT NULL, subject_table TEXT NOT NULL, subject_id INTEGER NOT NULL, field TEXT NOT NULL,
  old_value TEXT, new_value TEXT, actor TEXT NOT NULL REFERENCES actor,
  cause_workflow_run_id INTEGER REFERENCES workflow_run, cause_call_id INTEGER REFERENCES agent_call, note TEXT,
  FOREIGN KEY(subject_table, field) REFERENCES covered_field(subject_table, field)) STRICT;
CREATE INDEX status_event_subject ON status_event(subject_table, subject_id, field, effective_at);
CREATE TRIGGER status_event_no_update BEFORE UPDATE ON status_event
BEGIN SELECT RAISE(ABORT, 'status_event: rows are append-only'); END;
CREATE TRIGGER status_event_no_delete BEFORE DELETE ON status_event
BEGIN SELECT RAISE(ABORT, 'status_event: rows are append-only'); END;

-- plan_path is in the form canonicalPath of tools/store-mode.mjs gives, so two spellings of one existing plan file share
-- a hold. The index compares exact text, so a missing file spelled in two cases gives two paths.
CREATE TABLE fold_hold(fold_hold_id INTEGER PRIMARY KEY NOT NULL,
  workflow_run_id INTEGER NOT NULL REFERENCES workflow_run, plan_path TEXT NOT NULL, unread_text TEXT NOT NULL,
  created_at INTEGER NOT NULL, cleared_at INTEGER) STRICT;
CREATE UNIQUE INDEX fold_hold_open ON fold_hold(workflow_run_id, plan_path) WHERE cleared_at IS NULL;

-- Git and survey

CREATE TABLE commit_link(commit_link_id INTEGER PRIMARY KEY NOT NULL, unit_id INTEGER NOT NULL REFERENCES unit,
  sha TEXT NOT NULL, kind TEXT NOT NULL REFERENCES commit_link_kind, created_at INTEGER NOT NULL,
  UNIQUE(unit_id, sha, kind)) STRICT;

CREATE TABLE survey_question(survey_question_id INTEGER PRIMARY KEY NOT NULL, survey_version INTEGER NOT NULL,
  n INTEGER NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL, UNIQUE(survey_version, n)) STRICT;
CREATE TABLE survey_answer(survey_answer_id INTEGER PRIMARY KEY NOT NULL,
  survey_question_id INTEGER NOT NULL REFERENCES survey_question,
  agent_execution_id INTEGER NOT NULL REFERENCES agent_execution, is_none INTEGER NOT NULL CHECK (is_none IN (0, 1)),
  body_id INTEGER NOT NULL REFERENCES document_body, created_at INTEGER NOT NULL,
  UNIQUE(survey_question_id, agent_execution_id)) STRICT;

-- Read views, the only objects an outside reader reads. Each returns one row per thing it names, so each sum and
-- count is grouped by its parent in a subquery before the join, since a join of two child tables repeats each row.
-- A row holds the id and the key of each parent up to the project. A row's own key, name or number takes its table's
-- name as a prefix, such as run_key, launch_n, plan_name and block_key. Any other column of the row's own table, of
-- the newest revision of its own thing, of its first path, or of a document's body keeps its name. A column of a
-- parent or a linked row takes that row's or that link's name as a prefix, such as plan_kind, writer_unit_key or
-- retired_at_launch_n, and the columns of an empty link are null. An own column whose name the id or key column of a
-- parent takes gets a prefix that names its link, such as origin_block_id.
-- api_v1_agent_execution keeps the names role, part and scope_case of its call, and api_v1_plan_revision keeps rev.
-- A time is ISO-8601 text in UTC with milliseconds in a column that is named at or ends in _at, and null where the
-- table holds null. A column that ends in _text or is named text holds the text of a body, and is null when the row
-- names no body. origin_text of api_v1_entry_origin is the one exception, an own column of entry_origin that keeps its
-- value. source_path is the path of the import_source the row names, and null when the row names none, apart from
-- that of api_v1_plan_revision, its revision's own column.
-- A count is 0 when the thing has no such child, and a sum is null when no child holds a value. The newest revision
-- of a plan is the one with the highest rev, and that of an entry the one with the highest n. The first path of an
-- entry is its entry_file row with the lowest position. A unit's and a round's executions are those whose call
-- names it.
-- Every sum of tokens is a sum over api_v1_agent_execution, so spent_tokens has one definition.
-- A parent's end is null while a child that started has no end, since the latest end of the other children would
-- show unfinished work as ended. A child with neither time, such as a cached execution whose transcript is gone,
-- leaves the end to the other children.

CREATE VIEW api_v1_agent_execution AS
SELECT e.agent_execution_id, e.runtime_agent_id, e.progress_index, e.workflow_run_id, w.wf_id, w.launch_id,
  l.n AS launch_n, l.run_id, r.key AS run_key, r.project_id, p.key AS project_key, c.unit_id, u.key AS unit_key,
  c.round_id, rd.n AS round_n, e.agent_call_id, c.role, c.part, c.scope_case, e.label, e.phase, e.model_requested,
  e.model_resolved, e.effort, e.speed, e.service_tier, e.state, e.is_cached, e.usage_source,
  strftime('%Y-%m-%dT%H:%M:%fZ', e.queued_at / 1000.0, 'unixepoch') AS queued_at,
  strftime('%Y-%m-%dT%H:%M:%fZ', e.started_at / 1000.0, 'unixepoch') AS started_at,
  strftime('%Y-%m-%dT%H:%M:%fZ', e.ended_at / 1000.0, 'unixepoch') AS ended_at, e.ended_at - e.started_at AS duration_ms,
  e.tool_calls, e.context_tokens, e.turns, e.partial_messages, e.input_tokens, e.output_tokens, e.cache_read_tokens,
  e.cache_write_5m_tokens, e.cache_write_1h_tokens, e.thinking_tokens, e.web_search_requests, e.web_fetch_requests,
  e.input_tokens + e.output_tokens + e.cache_read_tokens + e.cache_write_5m_tokens + e.cache_write_1h_tokens
    AS spent_tokens
FROM agent_execution e JOIN agent_call c ON c.agent_call_id = e.agent_call_id
  JOIN workflow_run w ON w.workflow_run_id = e.workflow_run_id JOIN launch l ON l.launch_id = w.launch_id
  JOIN run r ON r.run_id = l.run_id JOIN project p ON p.project_id = r.project_id
  LEFT JOIN unit u ON u.unit_id = c.unit_id LEFT JOIN round rd ON rd.round_id = c.round_id;

CREATE VIEW api_v1_run AS
SELECT r.run_id, r.key AS run_key, r.project_id, p.key AS project_key,
  strftime('%Y-%m-%dT%H:%M:%fZ', t.started_at / 1000.0, 'unixepoch') AS started_at,
  strftime('%Y-%m-%dT%H:%M:%fZ', t.ended_at / 1000.0, 'unixepoch') AS ended_at, t.ended_at - t.started_at AS duration_ms,
  ifnull(s.execution_count, 0) AS execution_count, ifnull(s.usage_none_count, 0) AS usage_none_count,
  s.input_tokens, s.output_tokens, s.cache_read_tokens, s.cache_write_5m_tokens, s.cache_write_1h_tokens, s.spent_tokens
FROM run r JOIN project p ON p.project_id = r.project_id
LEFT JOIN (SELECT l.run_id, min(w.started_at) AS started_at,
    CASE WHEN count(*) FILTER (WHERE w.started_at IS NOT NULL AND w.ended_at IS NULL) = 0 THEN max(w.ended_at) END
      AS ended_at
  FROM workflow_run w JOIN launch l ON l.launch_id = w.launch_id GROUP BY l.run_id) t ON t.run_id = r.run_id
LEFT JOIN (SELECT run_id, count(*) AS execution_count, count(*) FILTER (WHERE usage_source = 'none') AS usage_none_count,
    sum(input_tokens) AS input_tokens, sum(output_tokens) AS output_tokens, sum(cache_read_tokens) AS cache_read_tokens,
    sum(cache_write_5m_tokens) AS cache_write_5m_tokens, sum(cache_write_1h_tokens) AS cache_write_1h_tokens,
    sum(spent_tokens) AS spent_tokens
  FROM api_v1_agent_execution GROUP BY run_id) s ON s.run_id = r.run_id;

-- key_secret stays out of api_v1_launch, since an outside reader has no use for a launch's secret.
CREATE VIEW api_v1_launch AS
SELECT l.launch_id, l.n AS launch_n, l.run_id, r.key AS run_key, r.project_id, p.key AS project_key, l.engine, l.kind,
  l.reserve_case,
  strftime('%Y-%m-%dT%H:%M:%fZ', t.started_at / 1000.0, 'unixepoch') AS started_at,
  strftime('%Y-%m-%dT%H:%M:%fZ', t.ended_at / 1000.0, 'unixepoch') AS ended_at, t.ended_at - t.started_at AS duration_ms,
  ifnull(s.execution_count, 0) AS execution_count, ifnull(s.usage_none_count, 0) AS usage_none_count,
  s.input_tokens, s.output_tokens, s.cache_read_tokens, s.cache_write_5m_tokens, s.cache_write_1h_tokens, s.spent_tokens
FROM launch l JOIN run r ON r.run_id = l.run_id JOIN project p ON p.project_id = r.project_id
LEFT JOIN (SELECT launch_id, min(started_at) AS started_at,
    CASE WHEN count(*) FILTER (WHERE started_at IS NOT NULL AND ended_at IS NULL) = 0 THEN max(ended_at) END AS ended_at
  FROM workflow_run GROUP BY launch_id) t ON t.launch_id = l.launch_id
LEFT JOIN (SELECT launch_id, count(*) AS execution_count, count(*) FILTER (WHERE usage_source = 'none') AS usage_none_count,
    sum(input_tokens) AS input_tokens, sum(output_tokens) AS output_tokens, sum(cache_read_tokens) AS cache_read_tokens,
    sum(cache_write_5m_tokens) AS cache_write_5m_tokens, sum(cache_write_1h_tokens) AS cache_write_1h_tokens,
    sum(spent_tokens) AS spent_tokens
  FROM api_v1_agent_execution GROUP BY launch_id) s ON s.launch_id = l.launch_id;

CREATE VIEW api_v1_workflow_run AS
SELECT w.workflow_run_id, w.wf_id, w.launch_id, l.n AS launch_n, l.run_id, r.key AS run_key, r.project_id,
  p.key AS project_key, w.engine, w.target_repo, w.status, w.outcome, w.halt_kind, w.halt_reason, w.was_resumed,
  w.ingest_fault,
  strftime('%Y-%m-%dT%H:%M:%fZ', w.started_at / 1000.0, 'unixepoch') AS started_at,
  strftime('%Y-%m-%dT%H:%M:%fZ', w.ended_at / 1000.0, 'unixepoch') AS ended_at, w.ended_at - w.started_at AS duration_ms,
  ifnull(s.execution_count, 0) AS execution_count, ifnull(s.usage_none_count, 0) AS usage_none_count,
  s.input_tokens, s.output_tokens, s.cache_read_tokens, s.cache_write_5m_tokens, s.cache_write_1h_tokens, s.spent_tokens
FROM workflow_run w JOIN launch l ON l.launch_id = w.launch_id JOIN run r ON r.run_id = l.run_id
  JOIN project p ON p.project_id = r.project_id
LEFT JOIN (SELECT workflow_run_id, count(*) AS execution_count, count(*) FILTER (WHERE usage_source = 'none') AS usage_none_count,
    sum(input_tokens) AS input_tokens, sum(output_tokens) AS output_tokens, sum(cache_read_tokens) AS cache_read_tokens,
    sum(cache_write_5m_tokens) AS cache_write_5m_tokens, sum(cache_write_1h_tokens) AS cache_write_1h_tokens,
    sum(spent_tokens) AS spent_tokens
  FROM api_v1_agent_execution GROUP BY workflow_run_id) s ON s.workflow_run_id = w.workflow_run_id;

CREATE VIEW api_v1_unit AS
SELECT u.unit_id, u.key AS unit_key, u.launch_id, l.n AS launch_n, l.run_id, r.key AS run_key, r.project_id,
  p.key AS project_key, u.kind, u.outcome, u.halt_kind,
  strftime('%Y-%m-%dT%H:%M:%fZ', t.started_at / 1000.0, 'unixepoch') AS started_at,
  strftime('%Y-%m-%dT%H:%M:%fZ', t.ended_at / 1000.0, 'unixepoch') AS ended_at, t.ended_at - t.started_at AS duration_ms,
  ifnull(s.execution_count, 0) AS execution_count, ifnull(s.usage_none_count, 0) AS usage_none_count,
  s.input_tokens, s.output_tokens, s.cache_read_tokens, s.cache_write_5m_tokens, s.cache_write_1h_tokens, s.spent_tokens
FROM unit u JOIN launch l ON l.launch_id = u.launch_id JOIN run r ON r.run_id = l.run_id
  JOIN project p ON p.project_id = r.project_id
LEFT JOIN (SELECT c.unit_id, min(e.started_at) AS started_at,
    CASE WHEN count(*) FILTER (WHERE e.started_at IS NOT NULL AND e.ended_at IS NULL) = 0 THEN max(e.ended_at) END
      AS ended_at
  FROM agent_execution e JOIN agent_call c ON c.agent_call_id = e.agent_call_id GROUP BY c.unit_id) t
  ON t.unit_id = u.unit_id
LEFT JOIN (SELECT unit_id, count(*) AS execution_count, count(*) FILTER (WHERE usage_source = 'none') AS usage_none_count,
    sum(input_tokens) AS input_tokens, sum(output_tokens) AS output_tokens, sum(cache_read_tokens) AS cache_read_tokens,
    sum(cache_write_5m_tokens) AS cache_write_5m_tokens, sum(cache_write_1h_tokens) AS cache_write_1h_tokens,
    sum(spent_tokens) AS spent_tokens
  FROM api_v1_agent_execution GROUP BY unit_id) s ON s.unit_id = u.unit_id;

CREATE VIEW api_v1_round AS
SELECT rd.round_id, rd.n AS round_n, rd.unit_id, u.key AS unit_key, u.launch_id, l.n AS launch_n, l.run_id,
  r.key AS run_key, r.project_id, p.key AS project_key, rd.is_closing,
  strftime('%Y-%m-%dT%H:%M:%fZ', t.started_at / 1000.0, 'unixepoch') AS started_at,
  strftime('%Y-%m-%dT%H:%M:%fZ', t.ended_at / 1000.0, 'unixepoch') AS ended_at, t.ended_at - t.started_at AS duration_ms,
  ifnull(s.execution_count, 0) AS execution_count, ifnull(s.usage_none_count, 0) AS usage_none_count,
  s.input_tokens, s.output_tokens, s.cache_read_tokens, s.cache_write_5m_tokens, s.cache_write_1h_tokens, s.spent_tokens
FROM round rd JOIN unit u ON u.unit_id = rd.unit_id JOIN launch l ON l.launch_id = u.launch_id
  JOIN run r ON r.run_id = l.run_id JOIN project p ON p.project_id = r.project_id
LEFT JOIN (SELECT c.round_id, min(e.started_at) AS started_at,
    CASE WHEN count(*) FILTER (WHERE e.started_at IS NOT NULL AND e.ended_at IS NULL) = 0 THEN max(e.ended_at) END
      AS ended_at
  FROM agent_execution e JOIN agent_call c ON c.agent_call_id = e.agent_call_id GROUP BY c.round_id) t
  ON t.round_id = rd.round_id
LEFT JOIN (SELECT round_id, count(*) AS execution_count, count(*) FILTER (WHERE usage_source = 'none') AS usage_none_count,
    sum(input_tokens) AS input_tokens, sum(output_tokens) AS output_tokens, sum(cache_read_tokens) AS cache_read_tokens,
    sum(cache_write_5m_tokens) AS cache_write_5m_tokens, sum(cache_write_1h_tokens) AS cache_write_1h_tokens,
    sum(spent_tokens) AS spent_tokens
  FROM api_v1_agent_execution GROUP BY round_id) s ON s.round_id = rd.round_id;

-- api_v1_round_report holds one row per round of a develop-cycle or refine-cycle launch, a round with no call included.
-- The return of a role, develop, quality, acceptance, critic or editor, is the return_json of one execution of a call of
-- that role at the round: among those whose return_json is a JSON object, the one with the latest
-- coalesce(ended_at, started_at), then the highest agent_execution_id, a cached one included. An execution with neither
-- time ranks below each one with a time. The JSON guard sits in a nested CASE, since json_type raises on text that is
-- no valid JSON. A column holds its field as ->> gives it, so a boolean is 1 or 0 and a missing field or a JSON null
-- is null. A role with no return gives null in each of its columns, a _count column included, an exception to the
-- rule above that a count is 0 when the thing has no such child.
-- quality_is_nit_only is null when the quality return holds no defect_count or a JSON null there. Else it is 1 when
-- issue_count is above 0, defect_count is the number 0 and contested_dismissals is not above 0, each count compared
-- as a number as the develop engine does, so a missing count is 0, and it is 0 otherwise. The rule agrees with the
-- engine's nit-only rule wherever defect_count is not null and issue_count and contested_dismissals are each missing,
-- null, a number, a boolean or a string that is one decimal number with only ASCII whitespace around it.
CREATE VIEW api_v1_round_report AS
WITH ranked AS (SELECT c.round_id, c.role, e.return_json,
    row_number() OVER (PARTITION BY c.round_id, c.role
      ORDER BY coalesce(e.ended_at, e.started_at) DESC, e.agent_execution_id DESC) AS rank
  FROM agent_execution e JOIN agent_call c ON c.agent_call_id = e.agent_call_id
  WHERE c.role IN ('develop', 'quality', 'acceptance', 'critic', 'editor')
    AND CASE WHEN json_valid(e.return_json) THEN json_type(e.return_json) = 'object' END),
returned AS (SELECT round_id, max(CASE role WHEN 'develop' THEN return_json END) AS develop_json,
    max(CASE role WHEN 'quality' THEN return_json END) AS quality_json,
    max(CASE role WHEN 'acceptance' THEN return_json END) AS acceptance_json,
    max(CASE role WHEN 'critic' THEN return_json END) AS critic_json,
    max(CASE role WHEN 'editor' THEN return_json END) AS editor_json
  FROM ranked WHERE rank = 1 GROUP BY round_id)
SELECT rd.round_id, rd.n AS round_n, rd.unit_id, u.key AS unit_key, u.launch_id, l.n AS launch_n, l.run_id,
  r.key AS run_key, r.project_id, p.key AS project_key, rd.is_closing,
  x.develop_json ->> '$.build_passed' AS develop_build_passed, x.develop_json ->> '$.test_outcome' AS develop_test_outcome,
  x.develop_json ->> '$.tests_run_count' AS develop_tests_run_count,
  x.develop_json ->> '$.full_suite_outcome' AS develop_suite_outcome,
  x.develop_json ->> '$.review_needed' AS develop_review_needed,
  x.develop_json ->> '$.risk_snapshot' AS develop_risk_snapshot,
  x.develop_json ->> '$.plan_amendments' AS develop_plan_amendment_count,
  x.develop_json ->> '$.dismissed_count' AS develop_dismissed_count,
  x.develop_json ->> '$.backlog_entries' AS develop_backlog_entry_count,
  x.develop_json ->> '$.needs_user' AS develop_needs_user,
  x.quality_json ->> '$.clean' AS quality_clean, x.quality_json ->> '$.issue_count' AS quality_issue_count,
  x.quality_json ->> '$.defect_count' AS quality_defect_count,
  x.quality_json ->> '$.contested_dismissals' AS quality_contested_dismissal_count,
  CASE WHEN x.quality_json ->> '$.defect_count' IS NULL THEN NULL
    WHEN CAST(x.quality_json ->> '$.issue_count' AS REAL) > 0
      AND json_type(x.quality_json, '$.defect_count') IN ('integer', 'real') AND x.quality_json ->> '$.defect_count' = 0
      AND NOT ifnull(CAST(x.quality_json ->> '$.contested_dismissals' AS REAL), 0) > 0 THEN 1
    ELSE 0 END AS quality_is_nit_only,
  x.acceptance_json ->> '$.pass' AS acceptance_passed, x.acceptance_json ->> '$.gap_count' AS acceptance_gap_count,
  x.acceptance_json ->> '$.risk_misclassified' AS acceptance_risk_misclassified,
  x.acceptance_json ->> '$.regression' AS acceptance_regression,
  x.acceptance_json ->> '$.reachable' AS acceptance_reachable,
  x.acceptance_json ->> '$.suite_result' AS acceptance_suite_result,
  x.acceptance_json ->> '$.committed' AS acceptance_committed,
  x.acceptance_json ->> '$.commit_sha' AS acceptance_commit_sha,
  x.critic_json ->> '$.gap_count' AS critic_gap_count, x.critic_json ->> '$.question_count' AS critic_question_count,
  x.critic_json ->> '$.fyi_count' AS critic_fyi_count,
  x.editor_json ->> '$.folded' AS editor_folded_count, x.editor_json ->> '$.declined' AS editor_declined_count
FROM round rd JOIN unit u ON u.unit_id = rd.unit_id JOIN launch l ON l.launch_id = u.launch_id
  JOIN run r ON r.run_id = l.run_id JOIN project p ON p.project_id = r.project_id
LEFT JOIN returned x ON x.round_id = rd.round_id
WHERE l.engine IN ('develop-cycle', 'refine-cycle');

CREATE VIEW api_v1_unit_block AS
SELECT ub.unit_id, u.key AS unit_key, u.launch_id, l.n AS launch_n, l.run_id, r.key AS run_key, r.project_id,
  p.key AS project_key, ub.block_id, b.key AS block_key, b.plan_id, pl.name AS plan_name, m.member_count
FROM unit_block ub JOIN unit u ON u.unit_id = ub.unit_id JOIN launch l ON l.launch_id = u.launch_id
  JOIN run r ON r.run_id = l.run_id JOIN project p ON p.project_id = r.project_id
  JOIN block b ON b.block_id = ub.block_id JOIN plan pl ON pl.plan_id = b.plan_id
  JOIN (SELECT unit_id, count(*) AS member_count FROM unit_block GROUP BY unit_id) m ON m.unit_id = ub.unit_id;

-- spent_tokens_even_split gives each member block of a unit an equal share of the unit's spent_tokens. It divides as
-- a real number, so the shares of one unit add up to its spent_tokens. The entry_count and open_entry_count of a plan
-- and of a block count only the entries that no launch retired and whose gone_at is null.
CREATE VIEW api_v1_plan AS
SELECT pl.plan_id, pl.name AS plan_name, pl.project_id, p.key AS project_key, pl.kind, pl.state, pl.working_path,
  strftime('%Y-%m-%dT%H:%M:%fZ', pl.created_at / 1000.0, 'unixepoch') AS created_at, pl.writer_case,
  pl.writer_unit_id, wu.key AS writer_unit_key, wu.launch_id AS writer_launch_id, wl.n AS writer_launch_n,
  wl.run_id AS writer_run_id, wr.key AS writer_run_key, pl.writer_block_id, wb.key AS writer_block_key,
  ifnull(rv.revision_count, 0) AS revision_count, nv.plan_revision_id AS newest_revision_id, nv.rev AS newest_rev,
  nv.title, nv.goal, nv.is_ordered, nv.suite, nv.sweep, ifnull(bc.block_count, 0) AS block_count,
  ifnull(bc.done_block_count, 0) AS done_block_count, ifnull(ec.entry_count, 0) AS entry_count,
  ifnull(ec.open_entry_count, 0) AS open_entry_count, ifnull(lc.launch_count, 0) AS launch_count,
  ifnull(sp.unit_count, 0) AS unit_count, sp.spent_tokens_even_split
FROM plan pl JOIN project p ON p.project_id = pl.project_id
LEFT JOIN unit wu ON wu.unit_id = pl.writer_unit_id LEFT JOIN launch wl ON wl.launch_id = wu.launch_id
  LEFT JOIN run wr ON wr.run_id = wl.run_id LEFT JOIN block wb ON wb.block_id = pl.writer_block_id
LEFT JOIN (SELECT plan_id, count(*) AS revision_count, max(rev) AS newest_rev FROM plan_revision GROUP BY plan_id) rv
  ON rv.plan_id = pl.plan_id
LEFT JOIN plan_revision nv ON nv.plan_id = pl.plan_id AND nv.rev = rv.newest_rev
LEFT JOIN (SELECT plan_id, count(*) AS block_count, count(*) FILTER (WHERE status = 'done') AS done_block_count
  FROM block GROUP BY plan_id) bc ON bc.plan_id = pl.plan_id
LEFT JOIN (SELECT plan_id, count(*) AS entry_count,
    count(*) FILTER (WHERE status IN ('open', 'needs-attention')) AS open_entry_count
  FROM entry WHERE retired_at_launch_id IS NULL AND gone_at IS NULL GROUP BY plan_id) ec ON ec.plan_id = pl.plan_id
LEFT JOIN (SELECT plan_id, count(*) AS launch_count FROM launch_plan GROUP BY plan_id) lc ON lc.plan_id = pl.plan_id
LEFT JOIN (SELECT ub.plan_id, count(DISTINCT ub.unit_id) AS unit_count,
    sum(u.spent_tokens * 1.0 / ub.member_count) AS spent_tokens_even_split
  FROM api_v1_unit_block ub JOIN api_v1_unit u ON u.unit_id = ub.unit_id GROUP BY ub.plan_id) sp
  ON sp.plan_id = pl.plan_id;

CREATE VIEW api_v1_plan_revision AS
SELECT v.plan_revision_id, v.rev, v.kind, v.plan_id, pl.name AS plan_name, pl.kind AS plan_kind, pl.project_id,
  p.key AS project_key, v.title, v.goal, v.is_ordered, v.suite, v.sweep, v.source_path, v.source_sha256, v.loaded_by,
  v.note, strftime('%Y-%m-%dT%H:%M:%fZ', v.created_at / 1000.0, 'unixepoch') AS created_at,
  ifnull(bc.block_count, 0) AS block_count, ifnull(ec.entry_count, 0) AS entry_count,
  ifnull(rl.read_launch_count, 0) AS read_launch_count, ifnull(wl.written_launch_count, 0) AS written_launch_count
FROM plan_revision v JOIN plan pl ON pl.plan_id = v.plan_id JOIN project p ON p.project_id = pl.project_id
LEFT JOIN (SELECT plan_revision_id, count(*) AS block_count FROM block_revision GROUP BY plan_revision_id) bc
  ON bc.plan_revision_id = v.plan_revision_id
LEFT JOIN (SELECT plan_revision_id, count(*) AS entry_count FROM revision_entry GROUP BY plan_revision_id) ec
  ON ec.plan_revision_id = v.plan_revision_id
LEFT JOIN (SELECT read_revision_id, count(*) AS read_launch_count FROM launch_plan GROUP BY read_revision_id) rl
  ON rl.read_revision_id = v.plan_revision_id
LEFT JOIN (SELECT written_revision_id, count(*) AS written_launch_count FROM launch_plan GROUP BY written_revision_id) wl
  ON wl.written_revision_id = v.plan_revision_id;

CREATE VIEW api_v1_block AS
SELECT b.block_id, b.key AS block_key, b.plan_id, pl.name AS plan_name, pl.kind AS plan_kind, pl.project_id,
  p.key AS project_key, b.status, strftime('%Y-%m-%dT%H:%M:%fZ', b.created_at / 1000.0, 'unixepoch') AS created_at,
  ifnull(rv.revision_count, 0) AS revision_count, nv.plan_revision_id AS newest_revision_id, nv.rev AS newest_rev,
  br.position, br.title, br.mode, br.gate, br.model, br.effort, br.test_selector, br.depends_on,
  CASE WHEN nv.rev IS NULL THEN NULL WHEN nv.rev = pn.newest_rev THEN 1 ELSE 0 END AS is_in_newest_revision,
  ifnull(ec.entry_count, 0) AS entry_count, ifnull(ec.open_entry_count, 0) AS open_entry_count,
  ifnull(sp.unit_count, 0) AS unit_count, sp.spent_tokens_even_split
FROM block b JOIN plan pl ON pl.plan_id = b.plan_id JOIN project p ON p.project_id = pl.project_id
LEFT JOIN (SELECT br.block_id, count(*) AS revision_count, max(v.rev) AS newest_rev FROM block_revision br
    JOIN plan_revision v ON v.plan_revision_id = br.plan_revision_id GROUP BY br.block_id) rv ON rv.block_id = b.block_id
LEFT JOIN plan_revision nv ON nv.plan_id = b.plan_id AND nv.rev = rv.newest_rev
LEFT JOIN block_revision br ON br.block_id = b.block_id AND br.plan_revision_id = nv.plan_revision_id
LEFT JOIN (SELECT plan_id, max(rev) AS newest_rev FROM plan_revision GROUP BY plan_id) pn ON pn.plan_id = b.plan_id
LEFT JOIN (SELECT block_id, count(*) AS entry_count,
    count(*) FILTER (WHERE status IN ('open', 'needs-attention')) AS open_entry_count
  FROM entry WHERE retired_at_launch_id IS NULL AND gone_at IS NULL GROUP BY block_id) ec ON ec.block_id = b.block_id
LEFT JOIN (SELECT ub.block_id, count(*) AS unit_count,
    sum(u.spent_tokens * 1.0 / ub.member_count) AS spent_tokens_even_split
  FROM api_v1_unit_block ub JOIN api_v1_unit u ON u.unit_id = ub.unit_id GROUP BY ub.block_id) sp
  ON sp.block_id = b.block_id;

CREATE VIEW api_v1_launch_plan AS
SELECT lp.launch_id, l.n AS launch_n, l.run_id, r.key AS run_key, r.project_id, p.key AS project_key, lp.plan_id,
  pl.name AS plan_name, pl.kind AS plan_kind, lp.read_revision_id, rv.rev AS read_rev, lp.written_revision_id,
  wv.rev AS written_rev
FROM launch_plan lp JOIN launch l ON l.launch_id = lp.launch_id JOIN run r ON r.run_id = l.run_id
  JOIN project p ON p.project_id = r.project_id JOIN plan pl ON pl.plan_id = lp.plan_id
  LEFT JOIN plan_revision rv ON rv.plan_revision_id = lp.read_revision_id
  LEFT JOIN plan_revision wv ON wv.plan_revision_id = lp.written_revision_id;

-- api_v1_entry holds only the entries that no launch retired and whose gone_at is null. The other entry views hold
-- every row of their table and flag a retired entry in entry_is_retired and a gone entry, one whose gone_at is set, in
-- entry_is_gone, or in from_entry_is_retired, from_entry_is_gone, to_entry_is_retired and to_entry_is_gone for a link.
-- link_count counts a link from an entry to itself once.
CREATE VIEW api_v1_entry AS
SELECT e.entry_id, e.key AS entry_key, e.original_key, e.project_id, p.key AS project_key, e.plan_id, pl.name AS plan_name,
  pl.kind AS plan_kind, e.block_id, b.key AS block_key, e.status, e.decision, e.kind, e.source, e.source_ref, e.topic,
  e.severity, e.impact, e.priority, e.size, e.lens, e.theme, e.loc, e.branch, e.is_placeholder, e.keys_json,
  strftime('%Y-%m-%dT%H:%M:%fZ', e.created_at / 1000.0, 'unixepoch') AS created_at,
  ifnull(rv.revision_count, 0) AS revision_count, nv.entry_revision_id AS newest_entry_revision_id, nv.title,
  wt.text AS what_text, ft.text AS fix_text, ef.file_path, ef.line_from, ef.line_to, ifnull(fc.file_count, 0) AS file_count,
  e.writer_case, e.writer_unit_id, wu.key AS writer_unit_key, wu.launch_id AS writer_launch_id, wl.n AS writer_launch_n,
  wl.run_id AS writer_run_id, wr.key AS writer_run_key, e.held_case, e.held_for_block_id, hb.key AS held_for_block_key,
  hb.plan_id AS held_for_plan_id, hp.name AS held_for_plan_name, e.hold_note, e.closed_by_case, e.closed_by_round_id,
  cd.n AS closed_by_round_n, cd.unit_id AS closed_by_unit_id, cu.key AS closed_by_unit_key,
  cu.launch_id AS closed_by_launch_id, cl.n AS closed_by_launch_n, cl.run_id AS closed_by_run_id,
  cr.key AS closed_by_run_key, e.closed_by_note, ifnull(nc.note_count, 0) AS note_count,
  ifnull(oc.origin_count, 0) AS origin_count, ifnull(uc.pull_count, 0) AS pull_count, ifnull(lc.link_count, 0) AS link_count
FROM entry e JOIN project p ON p.project_id = e.project_id JOIN plan pl ON pl.plan_id = e.plan_id
  JOIN block b ON b.block_id = e.block_id
LEFT JOIN (SELECT entry_id, count(*) AS revision_count, max(n) AS newest_n FROM entry_revision GROUP BY entry_id) rv
  ON rv.entry_id = e.entry_id
LEFT JOIN entry_revision nv ON nv.entry_id = e.entry_id AND nv.n = rv.newest_n
LEFT JOIN document_body wt ON wt.body_id = nv.what_body_id LEFT JOIN document_body ft ON ft.body_id = nv.fix_body_id
LEFT JOIN (SELECT entry_id, count(*) AS file_count, min(position) AS first_position FROM entry_file GROUP BY entry_id) fc
  ON fc.entry_id = e.entry_id
LEFT JOIN entry_file ef ON ef.entry_id = e.entry_id AND ef.position = fc.first_position
LEFT JOIN unit wu ON wu.unit_id = e.writer_unit_id LEFT JOIN launch wl ON wl.launch_id = wu.launch_id
  LEFT JOIN run wr ON wr.run_id = wl.run_id
LEFT JOIN block hb ON hb.block_id = e.held_for_block_id LEFT JOIN plan hp ON hp.plan_id = hb.plan_id
LEFT JOIN round cd ON cd.round_id = e.closed_by_round_id LEFT JOIN unit cu ON cu.unit_id = cd.unit_id
  LEFT JOIN launch cl ON cl.launch_id = cu.launch_id LEFT JOIN run cr ON cr.run_id = cl.run_id
LEFT JOIN (SELECT entry_id, count(*) AS note_count FROM entry_note GROUP BY entry_id) nc ON nc.entry_id = e.entry_id
LEFT JOIN (SELECT entry_id, count(*) AS origin_count FROM entry_origin GROUP BY entry_id) oc ON oc.entry_id = e.entry_id
LEFT JOIN (SELECT entry_id, count(*) AS pull_count FROM unit_entry GROUP BY entry_id) uc ON uc.entry_id = e.entry_id
LEFT JOIN (SELECT entry_id, count(*) AS link_count
    FROM (SELECT from_entry_id AS entry_id FROM entry_link
      UNION ALL SELECT to_entry_id FROM entry_link WHERE to_entry_id <> from_entry_id)
  GROUP BY entry_id) lc ON lc.entry_id = e.entry_id
WHERE e.retired_at_launch_id IS NULL AND e.gone_at IS NULL;

CREATE VIEW api_v1_entry_note AS
SELECT nt.entry_note_id, nt.entry_id, e.key AS entry_key, e.plan_id, pl.name AS plan_name, e.block_id, b.key AS block_key,
  e.project_id, p.key AS project_key, e.retired_at_launch_id IS NOT NULL AS entry_is_retired,
  e.gone_at IS NOT NULL AS entry_is_gone, nt.kind, nt.actor,
  bd.text, strftime('%Y-%m-%dT%H:%M:%fZ', nt.created_at / 1000.0, 'unixepoch') AS created_at
FROM entry_note nt JOIN entry e ON e.entry_id = nt.entry_id JOIN plan pl ON pl.plan_id = e.plan_id
  JOIN block b ON b.block_id = e.block_id JOIN project p ON p.project_id = e.project_id
  JOIN document_body bd ON bd.body_id = nt.body_id;

CREATE VIEW api_v1_entry_origin AS
SELECT o.entry_origin_id, o.entry_id, e.key AS entry_key, e.plan_id, pl.name AS plan_name, e.block_id, b.key AS block_key,
  e.project_id, p.key AS project_key, e.retired_at_launch_id IS NOT NULL AS entry_is_retired,
  e.gone_at IS NOT NULL AS entry_is_gone, o.origin_case,
  o.origin_text, o.block_id AS origin_block_id, ob.key AS origin_block_key, ob.plan_id AS origin_plan_id,
  op.name AS origin_plan_name, o.parked_unit_id, pu.key AS parked_unit_key, pu.launch_id AS parked_launch_id,
  ul.n AS parked_launch_n, ul.run_id AS parked_run_id, ur.key AS parked_run_key,
  strftime('%Y-%m-%dT%H:%M:%fZ', o.created_at / 1000.0, 'unixepoch') AS created_at
FROM entry_origin o JOIN entry e ON e.entry_id = o.entry_id JOIN plan pl ON pl.plan_id = e.plan_id
  JOIN block b ON b.block_id = e.block_id JOIN project p ON p.project_id = e.project_id
LEFT JOIN block ob ON ob.block_id = o.block_id LEFT JOIN plan op ON op.plan_id = ob.plan_id
LEFT JOIN unit pu ON pu.unit_id = o.parked_unit_id LEFT JOIN launch ul ON ul.launch_id = pu.launch_id
  LEFT JOIN run ur ON ur.run_id = ul.run_id;

-- The project of a link is the project of its from end.
CREATE VIEW api_v1_entry_link AS
SELECT k.kind, fe.project_id, p.key AS project_key, k.from_entry_id, fe.key AS from_entry_key, fe.plan_id AS from_plan_id,
  fp.name AS from_plan_name, fe.block_id AS from_block_id, fb.key AS from_block_key,
  fe.retired_at_launch_id IS NOT NULL AS from_entry_is_retired, fe.gone_at IS NOT NULL AS from_entry_is_gone,
  k.to_entry_id, te.key AS to_entry_key, te.plan_id AS to_plan_id, tp.name AS to_plan_name, te.block_id AS to_block_id,
  tb.key AS to_block_key, te.retired_at_launch_id IS NOT NULL AS to_entry_is_retired,
  te.gone_at IS NOT NULL AS to_entry_is_gone
FROM entry_link k JOIN entry fe ON fe.entry_id = k.from_entry_id JOIN project p ON p.project_id = fe.project_id
  JOIN plan fp ON fp.plan_id = fe.plan_id JOIN block fb ON fb.block_id = fe.block_id
  JOIN entry te ON te.entry_id = k.to_entry_id JOIN plan tp ON tp.plan_id = te.plan_id JOIN block tb ON tb.block_id = te.block_id;

-- The project of a pull is the project of its unit.
CREATE VIEW api_v1_unit_entry AS
SELECT ue.unit_id, u.key AS unit_key, u.launch_id, l.n AS launch_n, l.run_id, r.key AS run_key, r.project_id,
  p.key AS project_key, ue.entry_id, e.key AS entry_key, e.plan_id, pl.name AS plan_name, e.block_id, b.key AS block_key,
  e.retired_at_launch_id IS NOT NULL AS entry_is_retired, e.gone_at IS NOT NULL AS entry_is_gone, ue.via,
  ue.entry_revision_id, er.n AS entry_revision_n
FROM unit_entry ue JOIN unit u ON u.unit_id = ue.unit_id JOIN launch l ON l.launch_id = u.launch_id
  JOIN run r ON r.run_id = l.run_id JOIN project p ON p.project_id = r.project_id JOIN entry e ON e.entry_id = ue.entry_id
  JOIN plan pl ON pl.plan_id = e.plan_id JOIN block b ON b.block_id = e.block_id
  JOIN entry_revision er ON er.entry_revision_id = ue.entry_revision_id;

-- api_v1_unit_result holds one row per unit, reported item and joined entry. A reported item is an element of the list
-- results or pulled of the unit's reported_json that is a JSON object, so a null or missing list, a list that is no
-- JSON array, an element of another type and a reported_json that is no valid JSON give no row. The item is the row's
-- own thing, so issue_id keeps its name, its list and status are report_list and report_status, and is_confirmed is a
-- pulled item's confirmed as 1 or 0 and null for a results item.
-- The entry is a linked row, so its columns take the prefix entry, and plan_id, plan_name, block_id and block_key name
-- its plan and block. A results item joins each entry of a member block of the unit, and a pulled item each entry of
-- the backlog plan of the unit's project whose name's last segment after a / is the item's issue_id with its last -<n>
-- cut, <n> one or more digits. Either joins only an entry whose original_key, or key when that is null, is the item's
-- issue_id, a retired or gone entry included. An item that joins no entry has null entry, plan and block columns, and
-- one that two entries fit has a row for each.
-- heading is MATERIALIZED so SQLite indexes heading_id for the join, since a scan of entry per item took 240 ms
-- on 839 items and 1,056 entries, and the index 11 ms.
-- The JSON guards sit in nested CASEs inside json_each's argument, since a WHERE term on u alone may run first, and
-- json_type raises on text that is no valid JSON.
CREATE VIEW api_v1_unit_result AS
WITH heading AS MATERIALIZED (SELECT entry_id, key, block_id, plan_id, retired_at_launch_id, gone_at,
    coalesce(original_key, key) AS heading_id
  FROM entry)
SELECT i.unit_id, u.key AS unit_key, u.launch_id, l.n AS launch_n, l.run_id, r.key AS run_key, r.project_id,
  p.key AS project_key, i.report_list, i.issue_id, i.report_status, i.is_confirmed, e.entry_id, e.key AS entry_key,
  e.plan_id, pl.name AS plan_name, e.block_id, b.key AS block_key,
  CASE WHEN e.entry_id IS NOT NULL THEN e.retired_at_launch_id IS NOT NULL END AS entry_is_retired,
  CASE WHEN e.entry_id IS NOT NULL THEN e.gone_at IS NOT NULL END AS entry_is_gone
FROM (SELECT k.unit_id, k.report_list, k.issue_id, k.report_status, k.is_confirmed,
    CASE WHEN length(k.stem) < length(k.issue_id) AND substr(k.stem, -1) = '-'
      THEN substr(k.stem, 1, length(k.stem) - 1) END AS backlog_name
  FROM (SELECT u.unit_id, s.list AS report_list, j.value ->> '$.issue_id' AS issue_id,
      j.value ->> '$.status' AS report_status,
      CASE s.list WHEN 'pulled' THEN j.value ->> '$.confirmed' END AS is_confirmed,
      rtrim(j.value ->> '$.issue_id', '0123456789') AS stem
    FROM unit u JOIN (SELECT 'results' AS list UNION ALL SELECT 'pulled') s
      JOIN json_each(CASE WHEN json_valid(u.reported_json) THEN CASE json_type(u.reported_json, '$.' || s.list)
        WHEN 'array' THEN u.reported_json END END, '$.' || s.list) j
    WHERE j.type = 'object') k) i
JOIN unit u ON u.unit_id = i.unit_id JOIN launch l ON l.launch_id = u.launch_id JOIN run r ON r.run_id = l.run_id
  JOIN project p ON p.project_id = r.project_id
LEFT JOIN heading e ON e.heading_id = i.issue_id AND CASE i.report_list
    WHEN 'results' THEN EXISTS (SELECT 1 FROM unit_block ub WHERE ub.unit_id = i.unit_id AND ub.block_id = e.block_id)
    ELSE EXISTS (SELECT 1 FROM plan bp WHERE bp.plan_id = e.plan_id AND bp.project_id = r.project_id
      AND bp.kind = 'backlog'
      AND substr(bp.name, -length(i.backlog_name) - 1) = '/' || i.backlog_name)
  END
LEFT JOIN plan pl ON pl.plan_id = e.plan_id LEFT JOIN block b ON b.block_id = e.block_id;

CREATE VIEW api_v1_dismissal AS
SELECT d.dismissal_id, d.run_id, r.key AS run_key, r.project_id, p.key AS project_key, d.unit_id, u.key AS unit_key,
  u.launch_id, l.n AS launch_n, d.round_id, rd.n AS round_n, d.block_id, b.key AS block_key, b.plan_id,
  pl.name AS plan_name, d.domain, d.kind, d.file_path, d.line_from, d.line_to, d.place_class, d.gist, d.reason,
  d.later_case, d.cited_path, d.cited_line, d.question_id, d.retired_at_launch_id IS NOT NULL AS is_retired,
  d.retired_at_launch_id, xl.n AS retired_at_launch_n,
  strftime('%Y-%m-%dT%H:%M:%fZ', d.created_at / 1000.0, 'unixepoch') AS created_at, s.path AS source_path
FROM dismissal d JOIN run r ON r.run_id = d.run_id JOIN project p ON p.project_id = r.project_id
LEFT JOIN unit u ON u.unit_id = d.unit_id LEFT JOIN launch l ON l.launch_id = u.launch_id
  LEFT JOIN round rd ON rd.round_id = d.round_id
LEFT JOIN block b ON b.block_id = d.block_id LEFT JOIN plan pl ON pl.plan_id = b.plan_id
LEFT JOIN launch xl ON xl.launch_id = d.retired_at_launch_id
LEFT JOIN import_source s ON s.import_source_id = d.import_source_id;

CREATE VIEW api_v1_decision AS
SELECT d.decision_id, d.run_id, r.key AS run_key, r.project_id, p.key AS project_key, d.unit_id, u.key AS unit_key,
  u.launch_id, l.n AS launch_n, d.round_id, rd.n AS round_n, d.block_id, b.key AS block_key, b.plan_id,
  pl.name AS plan_name, d.kind, d.policy, d.file_path, d.line_from, wt.text AS what_text, yt.text AS why_text,
  d.entry_id, e.key AS entry_key, CASE WHEN e.entry_id IS NOT NULL THEN e.retired_at_launch_id IS NOT NULL END
    AS entry_is_retired, CASE WHEN e.entry_id IS NOT NULL THEN e.gone_at IS NOT NULL END AS entry_is_gone,
  d.dismissal_id, d.retired_at_launch_id IS NOT NULL AS is_retired,
  d.retired_at_launch_id, xl.n AS retired_at_launch_n,
  strftime('%Y-%m-%dT%H:%M:%fZ', d.created_at / 1000.0, 'unixepoch') AS created_at, s.path AS source_path
FROM decision d JOIN run r ON r.run_id = d.run_id JOIN project p ON p.project_id = r.project_id
LEFT JOIN unit u ON u.unit_id = d.unit_id LEFT JOIN launch l ON l.launch_id = u.launch_id
  LEFT JOIN round rd ON rd.round_id = d.round_id
LEFT JOIN block b ON b.block_id = d.block_id LEFT JOIN plan pl ON pl.plan_id = b.plan_id
LEFT JOIN document_body wt ON wt.body_id = d.what_body_id LEFT JOIN document_body yt ON yt.body_id = d.why_body_id
LEFT JOIN entry e ON e.entry_id = d.entry_id
LEFT JOIN launch xl ON xl.launch_id = d.retired_at_launch_id
LEFT JOIN import_source s ON s.import_source_id = d.import_source_id;

CREATE VIEW api_v1_amendment AS
SELECT a.amendment_id, a.run_id, r.key AS run_key, r.project_id, p.key AS project_key, a.unit_id, u.key AS unit_key,
  u.launch_id, l.n AS launch_n, a.round_id, rd.n AS round_n, a.block_id, b.key AS block_key, b.plan_id,
  pl.name AS plan_name, a.round_case, bt.text, ct.text AS clause_text, a.defect_path, a.defect_line,
  dt.text AS defect_why_text, ut.text AS built_text, a.folded_revision_id, a.folded_entry_revision_id,
  a.retired_at_launch_id IS NOT NULL AS is_retired, a.retired_at_launch_id, xl.n AS retired_at_launch_n,
  strftime('%Y-%m-%dT%H:%M:%fZ', a.created_at / 1000.0, 'unixepoch') AS created_at, s.path AS source_path
FROM amendment a JOIN run r ON r.run_id = a.run_id JOIN project p ON p.project_id = r.project_id
LEFT JOIN unit u ON u.unit_id = a.unit_id LEFT JOIN launch l ON l.launch_id = u.launch_id
  LEFT JOIN round rd ON rd.round_id = a.round_id
LEFT JOIN block b ON b.block_id = a.block_id LEFT JOIN plan pl ON pl.plan_id = b.plan_id
LEFT JOIN document_body bt ON bt.body_id = a.body_id LEFT JOIN document_body ct ON ct.body_id = a.clause_body_id
  LEFT JOIN document_body dt ON dt.body_id = a.defect_why_body_id LEFT JOIN document_body ut ON ut.body_id = a.built_body_id
LEFT JOIN launch xl ON xl.launch_id = a.retired_at_launch_id
LEFT JOIN import_source s ON s.import_source_id = a.import_source_id;

CREATE VIEW api_v1_question AS
SELECT q.question_id, q.run_id, r.key AS run_key, r.project_id, p.key AS project_key, q.unit_id, u.key AS unit_key,
  u.launch_id, l.n AS launch_n, q.round_id, rd.n AS round_n, q.block_id, b.key AS block_key, b.plan_id,
  pl.name AS plan_name, q.entry_id, e.key AS entry_key,
  CASE WHEN e.entry_id IS NOT NULL THEN e.retired_at_launch_id IS NOT NULL END AS entry_is_retired,
  CASE WHEN e.entry_id IS NOT NULL THEN e.gone_at IS NOT NULL END AS entry_is_gone, q.state, bt.text,
  nt.text AS answer_text,
  strftime('%Y-%m-%dT%H:%M:%fZ', q.answered_at / 1000.0, 'unixepoch') AS answered_at, q.answered_by,
  strftime('%Y-%m-%dT%H:%M:%fZ', q.created_at / 1000.0, 'unixepoch') AS created_at, s.path AS source_path
FROM question q JOIN run r ON r.run_id = q.run_id JOIN project p ON p.project_id = r.project_id
LEFT JOIN unit u ON u.unit_id = q.unit_id LEFT JOIN launch l ON l.launch_id = u.launch_id
  LEFT JOIN round rd ON rd.round_id = q.round_id
LEFT JOIN block b ON b.block_id = q.block_id LEFT JOIN plan pl ON pl.plan_id = b.plan_id
LEFT JOIN entry e ON e.entry_id = q.entry_id
LEFT JOIN document_body bt ON bt.body_id = q.body_id LEFT JOIN document_body nt ON nt.body_id = q.answer_body_id
LEFT JOIN import_source s ON s.import_source_id = q.import_source_id;

-- A document with a launch holds no run_id, so its run is the run of its launch. call_id and call_role name the agent
-- call that wrote the document, and both are null where the document names no call.
CREATE VIEW api_v1_document AS
SELECT d.document_id, d.project_id, p.key AS project_key, coalesce(d.run_id, l.run_id) AS run_id, r.key AS run_key,
  d.launch_id, l.n AS launch_n, d.unit_id, u.key AS unit_key, d.round_id, rd.n AS round_n, d.scope_case, d.kind,
  d.part, d.seq, d.title, d.format, d.is_current, d.replaces_document_id, d.created_by_call_id AS call_id,
  dc.role AS call_role, d.body_id, bd.bytes, bd.sha256, bd.redacted_at IS NOT NULL AS is_redacted,
  strftime('%Y-%m-%dT%H:%M:%fZ', d.created_at / 1000.0, 'unixepoch') AS created_at, s.path AS source_path
FROM document d JOIN project p ON p.project_id = d.project_id JOIN document_body bd ON bd.body_id = d.body_id
LEFT JOIN launch l ON l.launch_id = d.launch_id LEFT JOIN run r ON r.run_id = coalesce(d.run_id, l.run_id)
LEFT JOIN unit u ON u.unit_id = d.unit_id LEFT JOIN round rd ON rd.round_id = d.round_id
LEFT JOIN agent_call dc ON dc.agent_call_id = d.created_by_call_id
LEFT JOIN import_source s ON s.import_source_id = d.import_source_id;

-- api_v1_document_text holds only document_id and the text, and its parents are those of api_v1_document, so a reader
-- that lists documents reads no body.
CREATE VIEW api_v1_document_text AS
SELECT d.document_id, bd.text FROM document d JOIN document_body bd ON bd.body_id = d.body_id;

-- The project of an event is the project of its subject, which a block reaches through its plan and a question,
-- dismissal, decision or amendment through its run. subject_key is the key of a block or an entry and the name of a
-- plan. seq numbers the events of one subject and field from 1 by effective_at, then by id, and is_newest is 1 on the
-- last of them.
CREATE VIEW api_v1_status_event AS
SELECT v.status_event_id, v.project_id, p.key AS project_key, v.subject_table, v.subject_id, v.subject_key, v.field,
  v.old_value, v.new_value, v.actor, v.at, v.effective_at, v.note, v.cause_workflow_run_id, v.cause_wf_id,
  v.cause_call_id, v.seq, v.is_newest
FROM (SELECT e.status_event_id, e.subject_table, e.subject_id, e.field, e.old_value, e.new_value, e.actor,
    strftime('%Y-%m-%dT%H:%M:%fZ', e.at / 1000.0, 'unixepoch') AS at,
    strftime('%Y-%m-%dT%H:%M:%fZ', e.effective_at / 1000.0, 'unixepoch') AS effective_at, e.note,
    e.cause_workflow_run_id, w.wf_id AS cause_wf_id, e.cause_call_id,
    CASE e.subject_table
      WHEN 'block' THEN (SELECT pl.project_id FROM block b JOIN plan pl ON pl.plan_id = b.plan_id WHERE b.block_id = e.subject_id)
      WHEN 'plan' THEN (SELECT project_id FROM plan WHERE plan_id = e.subject_id)
      WHEN 'entry' THEN (SELECT project_id FROM entry WHERE entry_id = e.subject_id)
      WHEN 'question' THEN (SELECT r.project_id FROM question t JOIN run r ON r.run_id = t.run_id WHERE t.question_id = e.subject_id)
      WHEN 'dismissal' THEN (SELECT r.project_id FROM dismissal t JOIN run r ON r.run_id = t.run_id WHERE t.dismissal_id = e.subject_id)
      WHEN 'decision' THEN (SELECT r.project_id FROM decision t JOIN run r ON r.run_id = t.run_id WHERE t.decision_id = e.subject_id)
      WHEN 'amendment' THEN (SELECT r.project_id FROM amendment t JOIN run r ON r.run_id = t.run_id WHERE t.amendment_id = e.subject_id)
    END AS project_id,
    CASE e.subject_table
      WHEN 'block' THEN (SELECT key FROM block WHERE block_id = e.subject_id)
      WHEN 'entry' THEN (SELECT key FROM entry WHERE entry_id = e.subject_id)
      WHEN 'plan' THEN (SELECT name FROM plan WHERE plan_id = e.subject_id)
    END AS subject_key,
    row_number() OVER subject AS seq,
    row_number() OVER subject = count(*) OVER (PARTITION BY e.subject_table, e.subject_id, e.field) AS is_newest
  FROM status_event e LEFT JOIN workflow_run w ON w.workflow_run_id = e.cause_workflow_run_id
  WINDOW subject AS (PARTITION BY e.subject_table, e.subject_id, e.field ORDER BY e.effective_at, e.status_event_id)) v
LEFT JOIN project p ON p.project_id = v.project_id;
