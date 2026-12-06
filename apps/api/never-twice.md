# Never Twice replay

Repos: discourse-graphite.git, grafana.git, keycloak.git, sentry.git · lookahead 60 days · no AI

| Changes scanned | Changes warned | Warning rate | Warnings | Likely true | Likely true % |
|---|---|---|---|---|---|
| 600 | 50 | 8.3% | 78 | 2 | 2.6% |

"Likely true": the change was reverted, or a bug fix re-added a removed line, within the lookahead. A proxy: read the examples.

## Likely true (up to 15)
- keycloak.git 5afb16e3 "fix(admin-ui-ext): separate realm and client roles in admin events" · rest/admin-ui-ext/src/main/java/org/keycloak/admin/ui/rest/RoleMappingDeleteResource.java · fix 8ae252ed "fix(admin-ui-ext): include representation in role mapping delete event" · removed `List<RoleRepresentation> reps = deleteRoleMappings(roles, role -> group.deleteRo` → fix re-added the line: b49c979c "fix(admin-ui-ext): correctly group deleted composite role ev"
- sentry.git 29d8e08e "fix(issues): Keep OR event filters scoped to the current issue (#125379)" · static/app/views/issueDetails/hooks/useIssueDetailsDiscoverQuery.tsx · fix #81789 "fix(issues): Add tag to open in discover query (#81789)" · removed `const query = [`issue:${group.shortId}`, searchQuery, queryProps?.query]` → fix re-added the line: 84d1e2e1 "fix(issues): Fix issue details graph stuck loading on short "

## Likely false (up to 15)
- discourse-graphite.git 1eba96a7 "DEV: Remove branding and styling steps from wizard (#32797)" · lib/wizard/builder.rb · fix #30612 "FIX: Wizard improvements post-merge part 1 (#30612)" · removed `if top_menu.first != updater.fields[:homepage_style]`
- discourse-graphite.git 349d7df5 "PERF: prevents N+1 on last_updated_by (#32817)" · plugins/automation/app/controllers/discourse_automation/admin_automations_controller.rb · fix #32810 "PERF: fixes N+1 for automation plugin (#32810)" · removed `.includes(:fields, :pending_automations)`
- discourse-graphite.git 67200754 "FIX: Allow existing users to accept invites that add them to a group. (#32762)" · app/controllers/invites_controller.rb · fix #31301 "FIX: automatically redirect logged in users to topic when... (#31301)" · removed `if topic = invite.topics.first`
- discourse-graphite.git 305ebedf "Allow passing a redirect path to a param on the /login route (#32711)" · app/controllers/static_controller.rb · fix #29960 "FIX: Do not ignore redirects containing "/login" in the path (#29960)" · removed `elsif redirect_location.present? &&`
- grafana.git c22c08ce "Search: build and update a global index across resource types (#133593)" · pkg/storage/unified/resource/search.go · fix #105198 "search: fix document missing at startup (#105198)" · removed `Group: nsr.Group,`
- grafana.git 44d9fb33 "IAM: use backend selector for team search (#133484)" · pkg/registry/apis/iam/team/legacy_search.go · fix #115250 "IAM: Fix team search for unistore (#115250)" · removed `switch fieldName {`
- grafana.git 44d9fb33 "IAM: use backend selector for team search (#133484)" · pkg/registry/apis/iam/team/search.go · fix #115250 "IAM: Fix team search for unistore (#115250)" · removed `Key: &resourcepb.ResourceKey{`
- grafana.git 134222fa "NATS: Let the client own reconnection for both roles (#133499)" · pkg/infra/nats/connection.go · fix #133104 "fix: add buffer support for nats client on publish (#133104)" · removed `options = append(options, func(opts *natsclient.Options) error {`
- grafana.git 134222fa "NATS: Let the client own reconnection for both roles (#133499)" · pkg/infra/nats/connection.go · fix #127779 "fix: connection drain behavior and add integration test (#127779)" · removed `deadline := time.Now().Add(drainTimeout + time.Second)`
- grafana.git 134222fa "NATS: Let the client own reconnection for both roles (#133499)" · pkg/infra/nats/publisher.go · fix #133104 "fix: add buffer support for nats client on publish (#133104)" · removed `func (p *PublisherService) starting(ctx context.Context) error {`
- grafana.git 7880c3eb "FlameGraph: Align chrome with the visual design refresh (#133349)" · packages/grafana-flamegraph/src/FlameGraph/rendering.ts · fix #123496 "flamegraph: fix HiDPI font/size changes when switching displays (#1234" · removed `const { ctx, devicePixelRatio } = useSetupCanvas(canvasRef, wrapperWidth, depth)`
- grafana.git 68a1b44d "Router: Don't let a hung backend stall aggregated discovery (#133636)" · pkg/router/discovery_cache.go · fix #133638 "Router: Expose route state and fix request metrics for dashboards (#13" · removed `switch {`
- grafana.git e88ff46d "Annotations: backfill time_end = time and add NOT NULL constraint (#133300)" · pkg/registry/apps/annotation/postgres_partitioned.go · fix #128328 "fix(annotations): enforce time window lower bound for point annotation" · removed `conditions = append(conditions, fmt.Sprintf("((time_end IS NULL AND time >= $%d)`
- grafana.git e88ff46d "Annotations: backfill time_end = time and add NOT NULL constraint (#133300)" · pkg/registry/apps/annotation/postgres_partitioned.go · fix #128914 "fix(annotations): align new store read ordering with legacy (#128914)" · removed `innerLimit := offset + limit + 1`
- grafana.git 2698cc5d "Alerting: don't reopen a remembered external Alertmanager in core (#133375)" · public/app/features/alerting/unified/state/AlertmanagerContext.tsx · fix #120128 "Alerting: Fix stale alertmanager selection issue when switching organi" · removed `store.delete(localStorageKey);`
