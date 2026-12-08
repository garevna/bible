-- «Новини»: what went to the Telegram channel, kept in the app as it was published (a copy, so that a
-- change of the submission later does not change what the people read). post: JSON { title, items,
-- image? }, the picture a 'tg:' id (kept in Telegram, see telegram.ts); image: the same id, to find
-- the pictures the readers may see. day: the day of Kyiv, 'YYYY-MM-DD', the app shows the news by days
CREATE TABLE news (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  post TEXT NOT NULL,
  image TEXT,
  author_name TEXT NOT NULL DEFAULT '',
  published_by TEXT NOT NULL DEFAULT '',
  published_at INTEGER NOT NULL,
  day TEXT NOT NULL
);
CREATE INDEX news_day ON news (day, published_at);
CREATE INDEX news_image ON news (image) WHERE image IS NOT NULL;

-- the posts published before (they are kept two months among the submissions): the news do not start
-- empty. A picture kept as the bytes of the device (no private channel then) is left out; the day of
-- Kyiv in winter (+2 hours) is near enough for them
INSERT INTO news (id, kind, title, post, image, author_name, published_by, published_at, day)
SELECT
  id,
  kind,
  title,
  CASE WHEN json_extract(post, '$.image') LIKE 'data:%' THEN json_remove(post, '$.image') ELSE post END,
  CASE WHEN json_extract(post, '$.image') LIKE 'tg:%' THEN json_extract(post, '$.image') END,
  author_name,
  COALESCE(published_by, ''),
  published_at,
  date(published_at / 1000, 'unixepoch', '+2 hours')
FROM submissions
WHERE status = 'published' AND published_at IS NOT NULL AND kind != 'image';
