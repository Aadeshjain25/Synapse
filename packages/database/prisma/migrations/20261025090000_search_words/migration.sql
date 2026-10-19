-- Words from comments and strings per symbol (search), and the files each
-- default-branch commit changed (history ranking, co-change).
ALTER TABLE "code_symbols" ADD COLUMN "words" TEXT;
ALTER TABLE "commit_refs" ADD COLUMN "paths" TEXT[] DEFAULT ARRAY[]::TEXT[];
