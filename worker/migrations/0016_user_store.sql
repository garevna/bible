-- The users and the settings (they were in KV, whose free plan writes 1000 keys a day: too few for the
-- church). The same keys and values as in KV ('user:<uid>', 'settings:…'), see src/userStore.ts.
-- metadata: the record of a user again, so that the list of users reads one column;
-- expires_at: ms, a key that lives a while (the links of the service bot); NULL: for ever
CREATE TABLE user_store (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  metadata TEXT,
  expires_at INTEGER
);
CREATE INDEX user_store_expires ON user_store (expires_at) WHERE expires_at IS NOT NULL;
