-- CreateEnum
CREATE TYPE "public"."code_symbol_kind" AS ENUM ('FUNCTION', 'METHOD', 'CLASS', 'INTERFACE', 'TYPE_ALIAS', 'ENUM', 'VARIABLE');

-- CreateEnum
CREATE TYPE "public"."symbol_edge_kind" AS ENUM ('CALLS', 'EXTENDS', 'IMPLEMENTS', 'REFERENCES');

-- CreateEnum
CREATE TYPE "public"."finding_type" AS ENUM ('DEAD_CODE', 'DUPLICATE', 'API_CALL');

-- CreateEnum
CREATE TYPE "public"."finding_confidence" AS ENUM ('HIGH', 'MEDIUM', 'LOW');

-- CreateEnum
CREATE TYPE "public"."pull_request_state" AS ENUM ('OPEN', 'CLOSED', 'MERGED');

-- CreateEnum
CREATE TYPE "public"."decision_source" AS ENUM ('PULL_REQUEST', 'REVIEW_COMMENT', 'ISSUE', 'COMMIT', 'REVERT', 'CONFIRMED_NOTE');

-- CreateEnum
CREATE TYPE "public"."decision_status" AS ENUM ('CANDIDATE', 'CONFIRMED', 'REJECTED');

-- AlterTable
ALTER TABLE "public"."scans" ADD COLUMN "stats" JSONB;

-- CreateTable
CREATE TABLE "public"."source_files" (
    "id" UUID NOT NULL,
    "scan_id" UUID NOT NULL,
    "path" TEXT NOT NULL,
    "language" TEXT NOT NULL,
    "loc" INTEGER NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "content_hash" VARCHAR(64) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "source_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."code_symbols" (
    "id" UUID NOT NULL,
    "scan_id" UUID NOT NULL,
    "file_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "qualified_name" TEXT NOT NULL,
    "kind" "public"."code_symbol_kind" NOT NULL,
    "start_line" INTEGER NOT NULL,
    "end_line" INTEGER NOT NULL,
    "exported" BOOLEAN NOT NULL DEFAULT false,
    "fingerprint" VARCHAR(64),
    "token_count" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "code_symbols_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."symbol_edges" (
    "id" UUID NOT NULL,
    "scan_id" UUID NOT NULL,
    "from_symbol_id" UUID NOT NULL,
    "to_symbol_id" UUID NOT NULL,
    "kind" "public"."symbol_edge_kind" NOT NULL,
    "line" INTEGER,

    CONSTRAINT "symbol_edges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."file_imports" (
    "id" UUID NOT NULL,
    "scan_id" UUID NOT NULL,
    "from_file_id" UUID NOT NULL,
    "to_file_id" UUID NOT NULL,
    "specifier" TEXT NOT NULL,
    "line" INTEGER,

    CONSTRAINT "file_imports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."findings" (
    "id" UUID NOT NULL,
    "scan_id" UUID NOT NULL,
    "type" "public"."finding_type" NOT NULL,
    "confidence" "public"."finding_confidence" NOT NULL,
    "file_id" UUID,
    "symbol_id" UUID,
    "related_symbol_id" UUID,
    "similarity" DOUBLE PRECISION,
    "message" TEXT NOT NULL,
    "details" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "findings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."pull_requests" (
    "id" UUID NOT NULL,
    "repository_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "state" "public"."pull_request_state" NOT NULL,
    "author_login" TEXT,
    "base_branch" TEXT,
    "head_sha" VARCHAR(40),
    "merge_commit_sha" VARCHAR(40),
    "html_url" TEXT,
    "reverts_number" INTEGER,
    "github_created_at" TIMESTAMP(3) NOT NULL,
    "merged_at" TIMESTAMP(3),
    "closed_at" TIMESTAMP(3),
    "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pull_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."pull_request_files" (
    "id" UUID NOT NULL,
    "pull_request_id" UUID NOT NULL,
    "repository_id" UUID NOT NULL,
    "path" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "additions" INTEGER NOT NULL DEFAULT 0,
    "deletions" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "pull_request_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."review_comments" (
    "id" UUID NOT NULL,
    "pull_request_id" UUID NOT NULL,
    "github_comment_id" TEXT NOT NULL,
    "path" TEXT,
    "line" INTEGER,
    "body" TEXT NOT NULL,
    "author_login" TEXT,
    "github_created_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "review_comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."commit_refs" (
    "id" UUID NOT NULL,
    "repository_id" UUID NOT NULL,
    "sha" VARCHAR(40) NOT NULL,
    "message" TEXT NOT NULL,
    "author_login" TEXT,
    "author_name" TEXT,
    "committed_at" TIMESTAMP(3) NOT NULL,
    "pull_request_id" UUID,

    CONSTRAINT "commit_refs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."issue_refs" (
    "id" UUID NOT NULL,
    "repository_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "state" TEXT NOT NULL,
    "html_url" TEXT,
    "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "issue_refs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."pull_request_issues" (
    "pull_request_id" UUID NOT NULL,
    "issue_id" UUID NOT NULL,

    CONSTRAINT "pull_request_issues_pkey" PRIMARY KEY ("pull_request_id","issue_id")
);

-- CreateTable
CREATE TABLE "public"."decisions" (
    "id" UUID NOT NULL,
    "repository_id" UUID NOT NULL,
    "summary" TEXT NOT NULL,
    "rationale" TEXT,
    "source" "public"."decision_source" NOT NULL,
    "status" "public"."decision_status" NOT NULL DEFAULT 'CANDIDATE',
    "pull_request_id" UUID,
    "review_comment_id" UUID,
    "source_url" TEXT,
    "confirmed_by_id" UUID,
    "confirmed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "decisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."decision_links" (
    "id" UUID NOT NULL,
    "decision_id" UUID NOT NULL,
    "path" TEXT NOT NULL,
    "start_line" INTEGER,
    "end_line" INTEGER,
    "symbol_name" TEXT,

    CONSTRAINT "decision_links_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "source_files_scan_id_path_key" ON "public"."source_files"("scan_id", "path");

-- CreateIndex
CREATE INDEX "code_symbols_scan_id_name_idx" ON "public"."code_symbols"("scan_id", "name");

-- CreateIndex
CREATE INDEX "code_symbols_scan_id_fingerprint_idx" ON "public"."code_symbols"("scan_id", "fingerprint");

-- CreateIndex
CREATE INDEX "code_symbols_file_id_idx" ON "public"."code_symbols"("file_id");

-- CreateIndex
CREATE INDEX "symbol_edges_scan_id_idx" ON "public"."symbol_edges"("scan_id");

-- CreateIndex
CREATE INDEX "symbol_edges_to_symbol_id_idx" ON "public"."symbol_edges"("to_symbol_id");

-- CreateIndex
CREATE UNIQUE INDEX "symbol_edges_from_symbol_id_to_symbol_id_kind_key" ON "public"."symbol_edges"("from_symbol_id", "to_symbol_id", "kind");

-- CreateIndex
CREATE INDEX "file_imports_scan_id_idx" ON "public"."file_imports"("scan_id");

-- CreateIndex
CREATE INDEX "file_imports_to_file_id_idx" ON "public"."file_imports"("to_file_id");

-- CreateIndex
CREATE UNIQUE INDEX "file_imports_from_file_id_to_file_id_key" ON "public"."file_imports"("from_file_id", "to_file_id");

-- CreateIndex
CREATE INDEX "findings_scan_id_type_idx" ON "public"."findings"("scan_id", "type");

-- CreateIndex
CREATE INDEX "findings_symbol_id_idx" ON "public"."findings"("symbol_id");

-- CreateIndex
CREATE INDEX "pull_requests_repository_id_merged_at_idx" ON "public"."pull_requests"("repository_id", "merged_at" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "pull_requests_repository_id_number_key" ON "public"."pull_requests"("repository_id", "number");

-- CreateIndex
CREATE INDEX "pull_request_files_repository_id_path_idx" ON "public"."pull_request_files"("repository_id", "path");

-- CreateIndex
CREATE UNIQUE INDEX "pull_request_files_pull_request_id_path_key" ON "public"."pull_request_files"("pull_request_id", "path");

-- CreateIndex
CREATE UNIQUE INDEX "review_comments_pull_request_id_github_comment_id_key" ON "public"."review_comments"("pull_request_id", "github_comment_id");

-- CreateIndex
CREATE INDEX "commit_refs_pull_request_id_idx" ON "public"."commit_refs"("pull_request_id");

-- CreateIndex
CREATE UNIQUE INDEX "commit_refs_repository_id_sha_key" ON "public"."commit_refs"("repository_id", "sha");

-- CreateIndex
CREATE UNIQUE INDEX "issue_refs_repository_id_number_key" ON "public"."issue_refs"("repository_id", "number");

-- CreateIndex
CREATE INDEX "pull_request_issues_issue_id_idx" ON "public"."pull_request_issues"("issue_id");

-- CreateIndex
CREATE INDEX "decisions_repository_id_status_idx" ON "public"."decisions"("repository_id", "status");

-- CreateIndex
CREATE INDEX "decisions_pull_request_id_idx" ON "public"."decisions"("pull_request_id");

-- CreateIndex
CREATE INDEX "decision_links_decision_id_idx" ON "public"."decision_links"("decision_id");

-- CreateIndex
CREATE INDEX "decision_links_path_idx" ON "public"."decision_links"("path");

-- AddForeignKey
ALTER TABLE "public"."source_files" ADD CONSTRAINT "source_files_scan_id_fkey" FOREIGN KEY ("scan_id") REFERENCES "public"."scans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."code_symbols" ADD CONSTRAINT "code_symbols_scan_id_fkey" FOREIGN KEY ("scan_id") REFERENCES "public"."scans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."code_symbols" ADD CONSTRAINT "code_symbols_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "public"."source_files"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."symbol_edges" ADD CONSTRAINT "symbol_edges_scan_id_fkey" FOREIGN KEY ("scan_id") REFERENCES "public"."scans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."symbol_edges" ADD CONSTRAINT "symbol_edges_from_symbol_id_fkey" FOREIGN KEY ("from_symbol_id") REFERENCES "public"."code_symbols"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."symbol_edges" ADD CONSTRAINT "symbol_edges_to_symbol_id_fkey" FOREIGN KEY ("to_symbol_id") REFERENCES "public"."code_symbols"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."file_imports" ADD CONSTRAINT "file_imports_scan_id_fkey" FOREIGN KEY ("scan_id") REFERENCES "public"."scans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."file_imports" ADD CONSTRAINT "file_imports_from_file_id_fkey" FOREIGN KEY ("from_file_id") REFERENCES "public"."source_files"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."file_imports" ADD CONSTRAINT "file_imports_to_file_id_fkey" FOREIGN KEY ("to_file_id") REFERENCES "public"."source_files"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."findings" ADD CONSTRAINT "findings_scan_id_fkey" FOREIGN KEY ("scan_id") REFERENCES "public"."scans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."findings" ADD CONSTRAINT "findings_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "public"."source_files"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."findings" ADD CONSTRAINT "findings_symbol_id_fkey" FOREIGN KEY ("symbol_id") REFERENCES "public"."code_symbols"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."findings" ADD CONSTRAINT "findings_related_symbol_id_fkey" FOREIGN KEY ("related_symbol_id") REFERENCES "public"."code_symbols"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."pull_requests" ADD CONSTRAINT "pull_requests_repository_id_fkey" FOREIGN KEY ("repository_id") REFERENCES "public"."repositories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."pull_request_files" ADD CONSTRAINT "pull_request_files_pull_request_id_fkey" FOREIGN KEY ("pull_request_id") REFERENCES "public"."pull_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."review_comments" ADD CONSTRAINT "review_comments_pull_request_id_fkey" FOREIGN KEY ("pull_request_id") REFERENCES "public"."pull_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."commit_refs" ADD CONSTRAINT "commit_refs_repository_id_fkey" FOREIGN KEY ("repository_id") REFERENCES "public"."repositories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."commit_refs" ADD CONSTRAINT "commit_refs_pull_request_id_fkey" FOREIGN KEY ("pull_request_id") REFERENCES "public"."pull_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."issue_refs" ADD CONSTRAINT "issue_refs_repository_id_fkey" FOREIGN KEY ("repository_id") REFERENCES "public"."repositories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."pull_request_issues" ADD CONSTRAINT "pull_request_issues_pull_request_id_fkey" FOREIGN KEY ("pull_request_id") REFERENCES "public"."pull_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."pull_request_issues" ADD CONSTRAINT "pull_request_issues_issue_id_fkey" FOREIGN KEY ("issue_id") REFERENCES "public"."issue_refs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."decisions" ADD CONSTRAINT "decisions_repository_id_fkey" FOREIGN KEY ("repository_id") REFERENCES "public"."repositories"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."decisions" ADD CONSTRAINT "decisions_pull_request_id_fkey" FOREIGN KEY ("pull_request_id") REFERENCES "public"."pull_requests"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."decisions" ADD CONSTRAINT "decisions_review_comment_id_fkey" FOREIGN KEY ("review_comment_id") REFERENCES "public"."review_comments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."decisions" ADD CONSTRAINT "decisions_confirmed_by_id_fkey" FOREIGN KEY ("confirmed_by_id") REFERENCES "public"."users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."decision_links" ADD CONSTRAINT "decision_links_decision_id_fkey" FOREIGN KEY ("decision_id") REFERENCES "public"."decisions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
