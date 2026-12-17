-- Only opaque post ids. All visibility decisions and media remain in the original store.
CREATE TABLE IF NOT EXISTS feed_blocks (
  generation TEXT NOT NULL,
  block_no INTEGER NOT NULL CHECK(block_no>0),
  ids TEXT NOT NULL CHECK(json_valid(ids) AND json_array_length(ids)=100),
  PRIMARY KEY(generation,block_no)
) WITHOUT ROWID;
