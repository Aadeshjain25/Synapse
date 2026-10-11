# Database design (Phase 1)

Source of truth: [`packages/database/prisma/schema.prisma`](../packages/database/prisma/schema.prisma).
PostgreSQL 16 · Prisma 6.

## Entity–relationship diagram

```mermaid
erDiagram
    users ||--o{ auth_identities : "signs in with"
    users ||--o{ sessions : "has"
    users ||--o{ memberships : "belongs via"
    workspaces ||--o{ memberships : "has"
    workspaces ||--o{ workspace_invitations : "sends"
    workspaces ||--o{ github_installations : "connects"
    workspaces ||--o{ repositories : "owns"
    github_installations ||--o{ repositories : "grants access to"
    repositories ||--o{ scans : "is scanned by"
    users ||--o{ scans : "requests"
    sessions |o--o| sessions : "replaced by (rotation)"

    users {
        uuid id PK
        text email UK "lower-cased"
        text password_hash "argon2id, nullable"
        timestamptz email_verified_at
    }
    auth_identities {
        uuid id PK
        uuid user_id FK
        enum provider "GITHUB"
        text provider_user_id "UK with provider"
    }
    sessions {
        uuid id PK
        uuid user_id FK
        text refresh_token_hash UK "sha-256"
        uuid family_id "rotation family"
        timestamptz expires_at
        timestamptz revoked_at
    }
    workspaces {
        uuid id PK
        text slug UK
    }
    memberships {
        uuid id PK
        uuid user_id FK
        uuid workspace_id FK
        enum role "OWNER | ADMIN | MEMBER"
    }
    workspace_invitations {
        uuid id PK
        uuid workspace_id FK
        text email
        text token_hash UK
        timestamptz expires_at
    }
    github_installations {
        uuid id PK
        uuid workspace_id FK
        text installation_id UK "GitHub id"
        enum status
    }
    repositories {
        uuid id PK
        uuid workspace_id FK
        uuid installation_id FK
        text github_repo_id "UK with workspace_id"
        text full_name
        enum status
    }
    scans {
        uuid id PK
        uuid repository_id FK
        varchar commit_sha "40 chars"
        enum status "QUEUED..CANCELLED"
    }
    github_webhook_deliveries {
        text id PK "X-GitHub-Delivery"
        text event
        timestamptz processed_at
    }
```

## Design decisions

| # | Decision | Why |
|---|---|---|
| 1 | **Workspace is the tenant boundary.** Every customer-owned row has `workspace_id` directly or through its parent (scans → repositories). | One rule for isolation: every query filters by the caller's workspace (enforced in Part 4). |
| 2 | **Users ↔ workspaces is many-to-many via `memberships` with a role.** | Teams buy Synapse; one person can belong to several workspaces (e.g. agency + client). |
| 3 | **UUID primary keys** (`uuid` column type). | Not guessable (no `/repositories/1,2,3` enumeration), safe to generate anywhere, compact in Postgres. |
| 4 | **GitHub ids stored as `text`.** | They exceed 32-bit range; JS `bigint` can't be JSON-serialised. Text keeps the API simple and exact. |
| 5 | **No third-party tokens stored.** `auth_identities` holds identity only; GitHub App installation tokens are minted per request (valid 1 h). | A database leak can't be used to read customers' code. |
| 6 | **Refresh tokens stored as SHA-256 hashes, one row per token, grouped in a `family_id`.** | Raw token never at rest. If an already-rotated token is presented, the whole family is revoked → stolen-token detection. |
| 7 | **Passwords: argon2id, nullable.** | Modern memory-hard hash; NULL for GitHub-only users. |
| 8 | **Repository uniqueness is `(workspace_id, github_repo_id)`**, not global, and not on `full_name`. | Two workspaces can connect the same repo; GitHub ids survive renames, names don't. |
| 9 | **`scans.commit_sha` pins every scan to an exact commit.** | Answers and citations must be reproducible against a specific version of the code. |
| 10 | **`github_webhook_deliveries` keyed by GitHub's delivery GUID.** | GitHub retries webhooks; storing the id makes processing idempotent. |
| 11 | **snake_case tables/columns via `@@map`/`@map`.** | Idiomatic SQL for raw queries and the Phase 2 workers; TypeScript keeps camelCase. |
| 12 | **Cascades:** deleting a workspace removes its memberships, invitations, installations, repositories and scans. Deleting a user removes sessions/identities/memberships but keeps scans (`requested_by` → NULL). | Clean tenant deletion without orphan rows; history isn't lost when a person leaves. |
| 13 | **Postgres stays the source of truth; Neo4j comes in Phase 2 only for graph queries.** | One system of record; the graph can always be rebuilt from Postgres + Git. |

## Indexes worth knowing

- `memberships (user_id, workspace_id)` unique + `(workspace_id)` — membership checks on every request.
- `repositories (workspace_id, github_repo_id)` unique, `(workspace_id, full_name)` — list/search inside a workspace.
- `scans (repository_id, created_at DESC)` — "latest scans for this repo".
- `sessions (family_id)` — revoke a whole family in one statement.
