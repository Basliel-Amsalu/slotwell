PRAGMA foreign_keys = ON;
CREATE TABLE workspaces (
  id TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX workspace_expiry ON workspaces(expires_at);
CREATE TABLE resources (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  capacity INTEGER NOT NULL CHECK(capacity BETWEEN 1 AND 30),
  description TEXT NOT NULL,
  UNIQUE(id, workspace_id)
);
CREATE INDEX resource_workspace ON resources(workspace_id);
CREATE TABLE invites (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0 CHECK(revoked IN (0,1)),
  created_at INTEGER NOT NULL,
  UNIQUE(id, workspace_id)
);
CREATE INDEX invite_workspace ON invites(workspace_id, revoked, expires_at);
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK(role IN ('owner','viewer')),
  invite_id TEXT,
  expires_at INTEGER NOT NULL,
  CHECK((role = 'owner' AND invite_id IS NULL) OR (role = 'viewer' AND invite_id IS NOT NULL)),
  FOREIGN KEY(invite_id,workspace_id) REFERENCES invites(id,workspace_id) ON DELETE CASCADE
);
CREATE INDEX session_workspace ON sessions(workspace_id);
CREATE INDEX session_invite ON sessions(invite_id, expires_at);
