# Handover: academy game (Week 5 release)

Updated 2026-12-15 with the Azure ZIP deployment, automatic backups and isolated
restore verification. The Section 2 implementation was completed on 2026-12-12.
The local Podman workflow below remains separate; Azure deployment does not
claim that a final local release image has been built.
See [evidence-index.md](./evidence-index.md#section-2--game-design--showcase-criteria)
for learner feedback, verification, and remaining limitations.

**Game-agnostic note**: no supplied W5.10 `assets/integrated-release` package was available (confirmed absent on this machine). This project builds its own ASP.NET Core + SQLite integration for an original game, **Pizza Maker · Order Ticket**, per the marking scheme's explicit allowance to do so. Everything below describes what was actually built and verified, not the reference treasure-hunt.

## 1. Purpose and controls

Lay the base by hand (sauce, then cheese), then answer four questions from the daily customer, who describes each topping rather than naming it. Bake once all four are answered — or earlier, which the oven refuses until the order is complete. Each correct answer earns five points; 3/4 is 15/20 and 4/4 is 20/20. One hint is available per order attempt; it reveals an answer but does not reduce points.

One customer is selected deterministically from the local calendar date; the five existing customers rotate daily. A non-perfect bake shows the score and missed answers, but no story. Every result, including 20/20, has exactly one **Try again** button below the score to start a fresh session with the same customer. Only 4/4 unlocks the customer's full-screen, three-scene SVG story with one narrator and generated music. A perfect bake first shows a gold-accented score dashboard, a short fanfare, and brief confetti (disabled with reduced motion). **View the video** opens and plays the story; it never opens automatically, including on reload. Reloading does not repeat the celebration and resumes a retry in progress even after an earlier perfect score. Narration uses browser speech synthesis, so its voice varies by browser/OS. A slower, quieter Italian-style plucked loop plays during order-building, and enabled button clicks have a short pop; the music fades when baking starts. The next different customer arrives tomorrow, but today's order can be replayed after any result. Character and daily completion metadata are local to the browser, not account-protected or synced across devices.

## 2. Architecture

```
browser (public/ + dist/, TypeScript frontend) --HTTP--> ASP.NET Core API --> C# rules (PizzaGame.Core.GameEngine)
                                                               |        \--> SQLite (PizzaGame.Api/Data, retained in --workspace/game.db)
                                                               \--> hint adapter (SimulatedHintAdapter: success/validation/timeout; stored state only)
```

The browser never runs the rules locally any more (it did in the pre-P5 TypeScript-only version): every place/answer/hint/bake is a real HTTP round trip, and `GameEngine.Evaluate` only ever runs server-side, against the state retained in SQLite. A rejected action is never persisted, which is what makes "the stored state is unchanged" true by construction.

Projects: `PizzaGame.Core` (pure rules, no I/O), `PizzaGame.Core.Tests` (xUnit, 47 tests), `PizzaGame.Api` (ASP.NET Core, EF Core/SQLite, Serilog). Frontend: `src/*.ts` → `dist/*.js`, served by the API itself (`PhysicalFileProvider`, no separate web server).

## 3. API examples

**Create a session** (`POST /api/sessions`, body `{"ticket": 0}` or `{}` to rotate):

```
$ curl -s -X POST http://127.0.0.1:5199/api/sessions -d '{"ticket":0}' -H 'content-type: application/json'
{
  "requestId": "a9c108c162a04dfeb692d082bf704b61",
  "sessionId": "7a66fe6cb69147179c6cc523d01252b1",
  "config": { "pizzeria": "Forno Piccolo", "customer": "Maya, table 3", "base": ["sauce","mozzarella"],
              "pantry": [...], "questions": [ { "id":"q1", "prompt":"...", "options":[...] }, ... ],
              "ticketIndex": 0 },
  "state": { "phase": "base", "layers": [], "questionIndex": 0, "answers": [], "sequence": 0,
             "verdict": null, "hint": null, "hintPending": null }
}
```
No `answer` field anywhere in `config.questions` — the server is the only place that ever knows one.

**An action** (`POST /api/sessions/{id}/actions`, body `{"type":"place","ingredient":"sauce"}` or `{"type":"answer","question":"q1","option":"mushroom"}`):

```
$ curl -s -X POST http://127.0.0.1:5199/api/sessions/7a66.../actions -d '{"type":"place","ingredient":"sauce"}' -H 'content-type: application/json'
{ "status": "accepted", "effect": "base-laid", "message": "Tomato sauce on. Now the mozzarella.",
  "state": { "phase": "base", "layers": [{"ingredient":"sauce","position":0,"source":"base"}], "sequence": 1, ... } }
```

**Reload / independent GET** (`GET /api/sessions/{id}`) — same shape as create, no `requestId`-bound side effects.

**Hint** (`POST /api/sessions/{id}/hint`, no body — server targets whatever question is current):

```
$ curl -s -X POST http://127.0.0.1:5199/api/sessions/7a66.../hint
{ "status": "accepted", "effect": "hint-confirmed", "message": "Hint confirmed: the customer means mushroom.",
  "state": { "hint": {"question":"q1","ingredient":"mushroom"}, "hintPending": null, ... } }
```

**Bake** (`POST /api/sessions/{id}/bake`, no body):

```
$ curl -s -X POST http://127.0.0.1:5199/api/sessions/7a66.../bake
{ "status": "accepted", "effect": "baked", "message": "Out of the oven.",
  "state": { "phase": "baked", "verdict": { "passed": true, "score": 20, "passMark": 20, "mistakes": [], ... } } }
```

**Rejections** (status unchanged on the stored side, by construction):
- Malformed JSON body → `400 { "error": "malformed-request", "detail": "...", "requestId": "..." }`
- A business rule (wall move, stale question, after-completion, etc.) → `409 { "status": "rejected", "reason": "sauce-must-be-first" | "already-complete" | ..., "requestId": "..." }`
- Unknown session id → `404 { "error": "no such session", "requestId": "..." }`

## 4. Startup and tests

```
dotnet build                                              # whole solution
dotnet test PizzaGame.Core.Tests/PizzaGame.Core.Tests.csproj   # 47/47, exit 0
npm test                                                 # 95/95 frontend tests, exit 0 (December 12)

# serve (dev): repeating this exact command against the same --workspace reuses game.db
dotnet run --project PizzaGame.Api -- --migrate true --workspace <dir> --urls http://127.0.0.1:5199

P2_URL=http://127.0.0.1:5199 npm run check:browser           # 26/26 HTTP/static/API checks, exit 0 (December 12)
```

If port 5199 is busy, change `--urls`. `--migrate true` is required explicitly (see §8) — a bare `--migrate` flag is silently swallowed by .NET's default CLI config parser when another `--key` follows it; always pass a value.

The C# build/test results are from the earlier integration verification; the
December 12 wrap-up reran the frontend suite and integrated smoke check.
Use an absolute `--workspace` path for an unambiguous retained directory.
Do not use the legacy `npm start` Node server with this session-backed frontend.

### Quick Section 2 walkthrough

1. Open the game and choose a chef; the first interaction enables kitchen music and button pops.
2. Lay sauce, then mozzarella. Answer four questions; use the one hint if desired.
3. Bake a non-perfect order: inspect score/missed answers and the single **Try again** below the score.
4. Retry the same customer, then bake 4/4: inspect the gold dashboard, fanfare, and confetti launching inward from both screen edges (48 pieces, removed after 1.8s).
5. Click **View the video** to start the narrated story. It must not open automatically on bake or reload.
6. Retry after 20/20, lay the base, and reload: the new quiz should resume instead of the earlier winning dashboard.
7. With reduced motion enabled, the confetti/card animation is suppressed. Tomorrow selects a different customer; perfection does not lock today's retries.

## 5. Simulated hint modes and limitations

`SimulatedHintAdapter` stands in for a live model. In the `Development` environment,
mode is set process-wide via `GET /api/fault/<mode>`. The endpoint returns 404 in
all other environments, including Production:

| Mode | Behaviour | Player-visible result |
|---|---|---|
| `hint-success` (default) | names the question's real answer | `effect: "hint-confirmed"`, `hint` set, not spent again |
| `hint-validation` | names something outside the question's four options | `effect: "hint-unavailable"`, nothing spent, can ask again |
| `hint-timeout` | deliberately delays 6s; the server's own 3s internal timeout always fires first | `effect: "hint-unavailable"`, identical outcome to validation |

Limitation: this is a scripted stand-in, not a live model — it always answers truthfully in success mode and always fails the same deterministic way in the other two. No real model variability, cost, or latency is represented. Three learner hint-usefulness judgements are already recorded in [failure-correlation.md](./failure-correlation.md); they are not an independent peer replay.

## 6. Identities

- **Source commit**: record `git log -1 --format=%H` after committing the intended release. The Azure backup update was deployed from the working tree before committing; a matching source commit has not yet been recorded. Do not identify that deployed update by an earlier commit.
- **Image tag and ID**: `pizza-game:<short-commit>` (e.g. `pizza-game:9d685a6` in the verification run) — built by `tools/dotnet-release.py pipeline`, recorded in `<workspace>/result.json`.
- **Configuration revision**: the `Containerfile` and `tools/dotnet-release.py` as committed alongside the source commit above.
- **Runtime image ID**: printed by `podman build` (`Successfully tagged localhost/pizza-game:<tag>`) and by `podman images`.
- **Release label**: both the image tag *and* the `X-Lab-Release` response header (every response) come from `RELEASE_LABEL`, set via `--build-arg RELEASE_LABEL=<tag>` at image build time and surfaced by `Program.cs`'s header middleware and `/health`.

## 7. Retained directory and reset semantics

`--workspace <dir>` (dev) or the `/data` volume (container) holds `game.db` (SQLite sessions + events), `api.log` (Serilog), and `action-spans.jsonl` (per-action telemetry). Each attempt, including a retry after a perfect score, creates a new session row via `POST /api/sessions` — it never resets an existing row. The active session, its date, and the perfect-order story unlock are remembered in browser local storage; the story unlock does not prevent retries. **Never delete `game.db` to "reset"** — that discards every retained session, not just the current one; there is no supported reset-by-deletion workflow, matching the manual's own explicit warning.

## 8. Migration assumptions

Migrations are **explicit**, never implicit. On every startup the server logs either `"No pending migrations."` (schema already current) or, with `--migrate true` passed, applies and logs each one by name (e.g. `Applying migration '20261209070148_InitialSessions'.` / `"Migrations applied."`). Without `--migrate true`, pending migrations are logged as a **warning** and left unapplied — the server still starts, serving whatever schema is already there. Restoring a known-good *image* never rolls back the *database* — the schema only ever moves forward, by explicit migration, independent of which image is running.

## 9. Restore commands

```
python3 tools/dotnet-release.py select --workspace <dir> --image pizza-game:<known-good-tag>
python3 tools/dotnet-release.py sync   --workspace <dir> --port <port>
python3 tools/dotnet-release.py check  --workspace <dir>
```
`sync` stops whatever this workspace is currently running, starts the selected image with `<dir>/data` mounted as `/data` (so the retained database and logs survive the swap), and runs the functional `/health` check through the running Service. Verified live: a candidate's owned change (`"Out of the oven. Enjoy!"`) was visible after `sync`, then reverted to the known-good wording after restoring — and all three sessions created across both deployments were still present afterward, in the same retained `game.db`.

## 10. Request-ID diagnosis

Every response carries `requestId` in its JSON body and as the `X-Request-Id` header. To diagnose a failure: take the `requestId` from the browser/curl response, then
```
grep <requestId> <workspace>/api.log            # the structured Serilog line
grep <requestId> <workspace>/action-spans.jsonl  # the one-line-per-action span
```
Both carry the same `sessionId`, `effect`/`reason`, and `message` the response already showed. No Grafana/Loki dashboard is wired up this round — correlation is local log/span only, labelled honestly as such (see `failure-correlation.md` for a full worked example using an injected `bake-down` fault).

## 11. Limitations and follow-up owners

- **No Grafana/Loki.** Correlation is `api.log` + `action-spans.jsonl` only. *Follow-up: wire a Loki + Grafana `docker-compose` alongside the Podman release workflow, tailing `action-spans.jsonl`.*
- **Section 2 review limits.** Learner playback confirmation and design feedback are recorded, but independent design/soundtrack review and broad real-device coverage are not. Browser/OS narration voice varies.
- **`dotnet-release.py`'s container-name hashing bug** (Python's randomised `hash()` producing a different container name per invocation) was found and fixed during this round — see commit history / `tools/dotnet-release.py`'s `container_name` docstring. No other known defects in the release workflow.
- **No peer has run this handover yet.** *Follow-up: before relying on this document, have someone else follow §4 cold and record where they got stuck.*
- **Solo demonstration remains pending.** The learner must perform it without AI narration; the live checks here do not substitute for that requirement.
- **Final committed release remains pending.** Record the source commit for the deployed Azure update. The local container submission separately needs its real image/result identity; do not reuse the throwaway exercise's tag.
- **Dependency warnings remain unresolved.** The backup build and tests passed, but NuGet reported high-severity advisories for the existing transitive `System.Text.Json` 11.0.0 dependency. Remediation and revalidation remain follow-up work.
- **Azure operations remain limited.** See section 12 for access-review, monitoring, scheduling and recovery limitations. The manual restore test is not a complete disaster-recovery drill.

## 12. Azure deployment and backup handover

### Deployment and resource inventory

The operator deployed the game on 2026-12-14 and the daily-backup update on
2026-12-15 using ZIP deployment to Linux App Service's built-in .NET 10 runtime.
There is no Azure container image, ACR, K3s or AKS deployment.

Subscription: `zne-ess2-n-test-sbc`. New application/storage resources are in
`zne-ess2-n-11-tst-rsg`, North Europe.

| New resource or configuration | Name / scope | Purpose |
|---|---|---|
| Linux Web App | `Pizza-Game-Dev` | API and browser assets, on the existing plan |
| System-assigned managed identity | Attached to `Pizza-Game-Dev` | Passwordless Blob Storage access |
| Storage account | `zneess2pizzabkp01`, StorageV2, Standard_LRS | Dedicated backup destination |
| Private Blob container | `pizza-backups` | SQLite snapshot blobs |
| Blob private endpoint | `pizza-backup-blob-pe` | Private storage access |
| Private endpoint connection | `pizza-backup-blob-connection`, Approved | Connection to the storage account's `blob` service |
| Endpoint network interface | Automatically managed by Azure, IP `10.95.203.126` | Private endpoint address; not a separate server |
| DNS zone group | `default` on the private endpoint | Manages this account's record in the existing private DNS zone |
| Private DNS A record | `zneess2pizzabkp01.privatelink.blob.core.windows.net` | Resolves to `10.95.203.126` |
| Role assignment | Storage Blob Data Contributor on the `pizza-backups` container | App identity can read/write/delete blobs in this container only |
| Storage lifecycle policy | `delete-daily-backups-after-14-days` | Deletes block blobs older than 14 days under `pizza-backups/daily/` only |

Existing resources reused:

- I1v2 plan `ZNEESS2N11Applinux-asp03` and ASE `zneess2n-ase00`.
- VNet `zne-ess2-n-02-net-test-00-net` and approved nondelegated private endpoint
  subnet `zne-ess2-n-02-net-test-00-pe-sub`, in `ZNE-ESS2-N-01-NET-RSG`.
- Private DNS zone `privatelink.blob.core.windows.net`, already linked to that
  VNet; only this backup account's record was added.

No new resource group, App Service plan, ASE, VNet or private DNS zone was
created. `Automation-API-Dev` was not replaced. The shared ASE subnet, its service
endpoints, NSG, route table and company DNS server were not modified.

### Runtime, identity and networking settings

Game URL: <https://pizza-game-dev.zneess2n-ase00.appserviceenvironment.net/>.
The `.scm` URL printed by deployment commands is the Kudu management site, not
the game URL.

| App setting / property | Value |
|---|---|
| Runtime | `DOTNETCORE|10.0` |
| Startup command | `dotnet PizzaGame.Api.dll` |
| Always On | Enabled |
| `ASPNETCORE_ENVIRONMENT` | `Production` |
| `PIZZA_WORKSPACE` | `/home/data` |
| `PIZZA_MIGRATE` | `true` |
| `Backups__Enabled` | `true` |
| `Backups__ServiceUri` | `https://zneess2pizzabkp01.blob.core.windows.net` |
| `Backups__Container` | `pizza-backups` |
| `WEBSITE_DNS_SERVER` | `168.63.129.16` (approved app-only override) |

The storage account has HTTPS-only access, minimum TLS 1.2, anonymous Blob access
disabled and network default action `Deny`. A temporary laptop egress-IP rule
used during the manual upload was subsequently removed. Automated uploads use
the private endpoint and the app's system-assigned identity, not storage keys.

The inherited company DNS server returned a public storage IP despite the
private DNS record. After approval, the app-only DNS override resolved storage
to the private endpoint. This changes all name resolution for this app; it can
break corporate-only dependencies. Do not copy this override to other apps
without approval. Removing it restores inherited DNS on restart.

Keep SQLite hosting single-instance. Do not delete `/home/data/game.db` during
deployment, and do not interpret App Service restart persistence as a backup.

### Backup behavior and monitoring

`PizzaGame.Api/Backups/DailyBackupService.cs` is opt-in and disabled by default
in source. When enabled, it:

1. Checks for `daily/game-yyyyMMdd.db` for the current UTC date.
2. Uses SQLite's online backup API to include committed WAL data in an isolated
   snapshot, then checks `PRAGMA integrity_check`.
3. Uploads without overwriting an existing blob and removes the temporary file.
4. Waits until UTC midnight after success; expected storage, credential, SQLite
   and file failures are logged and retried within one hour.

On restart, an existing same-day blob is retained. The task runs inside the
game process, not an independent scheduler. Downtime delays backups; missed
days cannot be reconstructed. Backup errors do not stop gameplay, so actively
monitor them. No separate alerting has been configured.

The storage lifecycle policy handles retention asynchronously after more than
14 days since modification. The app does not delete old backups itself.
The original manual blob `game-20261214T174627Z.db` is outside `daily/` and is
not covered by this deletion rule. Soft-delete, versioning and immutable backup
protection have not been verified or configured as part of this work.

Useful read-only operator commands (PowerShell):

```powershell
az webapp log tail `
  --resource-group "zne-ess2-n-11-tst-rsg" --name "Pizza-Game-Dev"

az storage account management-policy show `
  --resource-group "zne-ess2-n-11-tst-rsg" --account-name "zneess2pizzabkp01"
```

Expected log messages include `Database backup uploaded`, `already exists;
leaving it unchanged`, or an explicit `Database backup ... failed` error.
Stop log tail with Ctrl+C; this does not stop the app.

### Redeployment

1. Run `npm test` and the Core and API test projects. Build the frontend with
   `npm run build` and publish the API with
   `dotnet publish PizzaGame.Api/PizzaGame.Api.csproj -c Release -o <publish-directory>`.
2. Copy `public/` and compiled `dist/` into that publish directory. ZIP its
   contents, not its parent directory; `PizzaGame.Api.dll`, `public/index.html`
   and `dist/app.js` must be at their expected paths inside the ZIP.
3. Exclude local databases, snapshots, logs, credentials and unrelated source
   files. Keep generated deployment packages out of git.
4. Upload the prebuilt ZIP from the operator's Windows machine:

```powershell
az webapp deploy `
  --resource-group "zne-ess2-n-11-tst-rsg" `
  --name "Pizza-Game-Dev" `
  --src-path "<path-to-prebuilt-zip>" `
  --type zip
```

5. Verify `/health`, gameplay, persisted sessions and the backup log. The fault
   route `/api/fault/clear` must return 404 in Production.

The initial deployment CLI reported a startup timeout despite subsequent runtime
logs showing a successful start of that exact deployment. Later deployments
reported `RuntimeSuccessful`. Diagnose runtime logs and health before blindly
redeploying. The production health release label remained `dev`; it is not a
source revision. Record the committed revision and assign a release label in a
future release.

### Verification recorded on 2026-12-15

Local checks:

- Six API backup tests passed: committed WAL data, non-overwriting uploads,
  missing-source rejection, cleanup/retry after upload errors, concurrent
  uploads, hourly retries and UTC scheduling.
- All 26 integrated HTTP/static/API checks passed against the published
  Production app locally. Opt-in configuration and production fault-route
  behavior were also checked.

Operator-reported Azure checks:

| Check | Observed result |
|---|---|
| Latest backup-code deployment | `RuntimeSuccessful`; deployment `708bc85f-9a41-4ac0-83ae-cb52ad95cf1d` |
| Gameplay and retained sessions | Worked after deployment and app restart |
| Fault controls | Production endpoint returned 404 |
| Private DNS and HTTPS | Normal hostname resolved/connected to `10.95.203.126` |
| First automatic upload | `daily/game-20261215.db`, 53,248 bytes, logged at `2026-12-15T06:09:15Z` |
| Restart safety | Existing daily blob left unchanged |
| Lifecycle policy | Enabled, 14-day deletion scoped to `pizza-backups/daily/` |
| Downloaded snapshot | Integrity `ok`, 2 sessions, 18 events |
| Isolated API restore | Health returned the `restore-test` identity and an existing session loaded successfully |
| Cleanup | Isolated process stopped and temporary database/WAL/SHM files removed |

The future midnight run and actual 14-day expiry have not yet been observed in
Azure; scheduling was tested locally and retention was verified as configured.

### Recovery procedure and limits

For a repeatable restore check:

1. Download a selected daily blob using an authorized identity through the
   approved storage network path. Never expose identity headers, tokens or keys.
2. Run `PRAGMA integrity_check` on the downloaded copy, not the live database.
3. Copy it into a separate temporary workspace. Start the published API with
   `--workspace <isolated-directory> --urls http://127.0.0.1:0`,
   `--Backups:Enabled false`, `--migrate false`, `--release restore-test` and
   `PIZZA_MIGRATE=false` for that test process.
4. Use its logged random localhost port to check `/health` and load a known
   session from the restored database. Do not direct users to the test process.
5. Stop only that test process and remove only its temporary files, including
   SQLite WAL/SHM companions.

This verifies one snapshot's readability and a retained-session API load. It
does not establish recovery-time objectives, validate every gameplay path after
restore, or prove recovery after losing the ASE/storage account.

For a real live restore, schedule downtime, stop writers, preserve the current
database and its WAL/SHM files, and restore using a compatible schema/application
version. Do not overwrite a running SQLite database or automatically roll its
schema backward. A full live recovery runbook, access-policy review, backup
alerts and dependency vulnerability remediation remain outstanding.
