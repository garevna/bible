-- The home groups in tables of their own (they were one record of the users' store, settings:homeGroups):
-- the groups, their members, and the requests of the people who ask to join one.

CREATE TABLE home_groups (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  -- the leader, a user of the app; '' only in a group made before that was required
  leader_uid TEXT NOT NULL DEFAULT '',
  -- the name typed in for such a group
  leader_name TEXT,
  -- the district or the town: what everyone sees; the address is for the servants and the members
  area TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  lat REAL,
  lng REAL,
  -- 0 Sunday … 6 Saturday
  weekday INTEGER,
  time TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  meeting_note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX home_groups_leader ON home_groups (leader_uid);

-- a member: typed in by the leader (no uid), or a user of the app the leader accepted (uid)
CREATE TABLE group_members (
  group_id TEXT NOT NULL REFERENCES home_groups (id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  uid TEXT,
  name TEXT NOT NULL,
  -- 'YYYY-MM-DD', or '--MM-DD' without the year
  birthday TEXT,
  phone TEXT,
  -- the words of the member about themselves (from their request)
  about TEXT NOT NULL DEFAULT '',
  -- the leader's note: it goes away with the member, it does not follow them to another group
  note TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,
  joined_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (group_id, id)
);

-- a user of the app is in one group at most
CREATE UNIQUE INDEX group_members_uid ON group_members (uid) WHERE uid IS NOT NULL;

-- one request at a time a user: to join a group, or to move to another
CREATE TABLE group_requests (
  uid TEXT PRIMARY KEY,
  group_id TEXT NOT NULL REFERENCES home_groups (id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  birthday TEXT,
  phone TEXT,
  about TEXT NOT NULL DEFAULT '',
  -- when the user agreed that the leader and the pastors see what they gave
  consent_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX group_requests_group ON group_requests (group_id);

-- the groups as they are now
INSERT INTO home_groups (id, name, leader_uid, leader_name, address, lat, lng, weekday, time, description, meeting_note)
SELECT
  json_extract(g.value, '$.id'),
  coalesce(json_extract(g.value, '$.name'), ''),
  coalesce(json_extract(g.value, '$.leaderUid'), ''),
  json_extract(g.value, '$.leaderName'),
  coalesce(json_extract(g.value, '$.address'), ''),
  json_extract(g.value, '$.lat'),
  json_extract(g.value, '$.lng'),
  json_extract(g.value, '$.weekday'),
  coalesce(json_extract(g.value, '$.time'), ''),
  coalesce(json_extract(g.value, '$.description'), ''),
  coalesce(json_extract(g.value, '$.meetingNote'), '')
FROM user_store s, json_each(s.value) g
WHERE s.key = 'settings:homeGroups';

-- the members the leaders typed in
INSERT OR IGNORE INTO group_members (group_id, id, name, birthday, note, position)
SELECT
  json_extract(g.value, '$.id'),
  json_extract(m.value, '$.id'),
  json_extract(m.value, '$.name'),
  json_extract(m.value, '$.birthday'),
  coalesce(json_extract(m.value, '$.note'), ''),
  m.key
FROM user_store s, json_each(s.value) g, json_each(g.value, '$.members') m
WHERE s.key = 'settings:homeGroups';

-- the servants who chose their group themselves: its members
INSERT OR IGNORE INTO group_members (group_id, id, uid, name, position)
SELECT
  h.id,
  'u-' || substr(s.key, 6),
  substr(s.key, 6),
  coalesce(json_extract(s.value, '$.name'), ''),
  1000
FROM user_store s
JOIN home_groups h ON h.id = json_extract(s.value, '$.homeGroupId')
WHERE s.key LIKE 'user:%';
