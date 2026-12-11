-- A marathon of prayer: hour after hour (usually a day and a night), each hour its pastor, the helpers
-- who gather its people in a group call (Viber) and the one who puts the link of the stream in the channel
CREATE TABLE marathons (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  -- the day it begins 'YYYY-MM-DD' and the hour 'HH:00', the local time of the church
  day TEXT NOT NULL,
  start TEXT NOT NULL,
  -- how many hours it goes on
  hours INTEGER NOT NULL,
  -- the helpers of an hour
  helpers INTEGER NOT NULL DEFAULT 1,
  -- a word for the people who sign up
  note TEXT NOT NULL DEFAULT '',
  responsible_uid TEXT NOT NULL,
  responsible_name TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX marathons_day ON marathons (day);

-- the roles of the hours: 'pastor', 'helper' (place 0, 1, …), 'stream'
CREATE TABLE marathon_roles (
  marathon_id TEXT NOT NULL,
  hour INTEGER NOT NULL,
  role TEXT NOT NULL,
  place INTEGER NOT NULL DEFAULT 0,
  uid TEXT NOT NULL,
  name TEXT NOT NULL,
  -- the person cannot: the place is free again for the responsible person to see
  declined INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (marathon_id, hour, role, place)
);

-- who prays: by the form (no app), in the app, or written by an organizer (a phone call); the hours
-- from first to last (their numbers from the start); gone with the marathon
CREATE TABLE marathon_people (
  id TEXT PRIMARY KEY,
  marathon_id TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  uid TEXT,
  first INTEGER NOT NULL,
  last INTEGER NOT NULL,
  added_by TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX marathon_people_marathon ON marathon_people (marathon_id);

-- the link of the stream of an hour, put in the channel of the church
CREATE TABLE marathon_streams (
  marathon_id TEXT NOT NULL,
  hour INTEGER NOT NULL,
  url TEXT NOT NULL,
  by_name TEXT NOT NULL,
  posted_at INTEGER NOT NULL,
  PRIMARY KEY (marathon_id, hour)
);
