-- PRD §28: search history, the trending log, the admin ranking weights and the
-- synonym groups. The stories, writers, users, categories and tags themselves
-- already live in their own tables; search reads them, it does not copy them.

CREATE TABLE IF NOT EXISTS "SearchHistory" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "query" TEXT NOT NULL,
    "normalized" TEXT NOT NULL,
    "hits" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SearchHistory_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE IF NOT EXISTS "SearchQueryLog" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT,
    "query" TEXT NOT NULL,
    "normalized" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'all',
    "language" TEXT,
    "hits" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS "SearchRanking" (
    "id" TEXT NOT NULL PRIMARY KEY DEFAULT 'global',
    "title" REAL NOT NULL DEFAULT 100,
    "description" REAL NOT NULL DEFAULT 15,
    "tags" REAL NOT NULL DEFAULT 30,
    "author" REAL NOT NULL DEFAULT 20,
    "popularity" REAL NOT NULL DEFAULT 12,
    "recency" REAL NOT NULL DEFAULT 8,
    "completion" REAL NOT NULL DEFAULT 4,
    "updatedAt" DATETIME NOT NULL
);

CREATE TABLE IF NOT EXISTS "SearchSynonym" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "term" TEXT NOT NULL,
    "expansion" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

CREATE INDEX IF NOT EXISTS "SearchHistory_userId_updatedAt_idx" ON "SearchHistory"("userId", "updatedAt");
CREATE UNIQUE INDEX IF NOT EXISTS "SearchHistory_userId_normalized_key" ON "SearchHistory"("userId", "normalized");
CREATE INDEX IF NOT EXISTS "SearchQueryLog_createdAt_idx" ON "SearchQueryLog"("createdAt");
CREATE INDEX IF NOT EXISTS "SearchQueryLog_normalized_createdAt_idx" ON "SearchQueryLog"("normalized", "createdAt");
CREATE UNIQUE INDEX IF NOT EXISTS "SearchSynonym_term_key" ON "SearchSynonym"("term");
