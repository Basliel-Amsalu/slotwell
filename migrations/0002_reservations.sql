CREATE TABLE bookings (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  resource_id TEXT NOT NULL,
  title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 70),
  start_minute INTEGER NOT NULL,
  end_minute INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK(status IN ('confirmed','canceled')),
  version INTEGER NOT NULL DEFAULT 1,
  request_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  CHECK(start_minute % 30 = 0 AND end_minute % 30 = 0),
  CHECK(end_minute > start_minute AND end_minute - start_minute <= 180),
  UNIQUE(workspace_id, request_key),
  UNIQUE(id, workspace_id, resource_id),
  FOREIGN KEY(resource_id, workspace_id) REFERENCES resources(id, workspace_id)
);
CREATE INDEX booking_workspace ON bookings(workspace_id, start_minute);
-- The shared half-hour slot is the lock: two active reservations cannot own it.
CREATE TABLE booking_slots (
  workspace_id TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  minute INTEGER NOT NULL,
  booking_id TEXT NOT NULL,
  PRIMARY KEY(resource_id, minute),
  FOREIGN KEY(booking_id,workspace_id,resource_id) REFERENCES bookings(id,workspace_id,resource_id) ON DELETE CASCADE
);
CREATE INDEX slot_booking ON booking_slots(booking_id);
CREATE TABLE activity (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK(kind IN ('reserved','canceled')),
  created_at INTEGER NOT NULL
);
CREATE INDEX activity_workspace ON activity(workspace_id,created_at);
