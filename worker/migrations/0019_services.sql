-- The services of the church (a Sunday service at a place): a time and a place, the pastor of the place,
-- and the plan of the service; the teams of the ministries are events tied to a service
CREATE TABLE services (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '',
  -- a single service: its day 'YYYY-MM-DD'; a repeated one: NULL
  day TEXT,
  -- a repeated service: the days of the week, '0,6' (0 is Sunday); a single one: NULL
  weekdays TEXT,
  -- 'HH:MM', the local time of the church: when it begins
  time TEXT NOT NULL,
  until TEXT,
  -- the pastor of the place: makes the plan
  pastor_uid TEXT NOT NULL,
  pastor_name TEXT NOT NULL,
  -- all who serve at it gather so many minutes before it, to pray together and hear the word (0: no gathering)
  gather_before INTEGER NOT NULL DEFAULT 0,
  -- a word about the gathering: "Спільна молитва й настанови"
  gather_note TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

-- the plan of a service: the usual one (day ''), or the one of a day (a feast)
CREATE TABLE service_plans (
  service_id TEXT NOT NULL,
  day TEXT NOT NULL,
  -- JSON: [{ "time": "10:00", "what": "Прославлення", "who": "Група прославлення" }]
  items TEXT NOT NULL,
  updated_by TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (service_id, day)
);

-- the team of a ministry at a service: its days and place are the service's, it begins so many minutes earlier
ALTER TABLE events ADD COLUMN service_id TEXT;
ALTER TABLE events ADD COLUMN service_offset INTEGER NOT NULL DEFAULT 0;
CREATE INDEX events_service ON events (service_id);
