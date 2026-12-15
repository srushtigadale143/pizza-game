/*
 * Program.cs - composition root for the Pizza Maker ASP.NET Core API.
 *
 * Workspace layout (mirrors the W5 manual's --workspace convention):
 *   <workspace>/game.db             retained session storage (SQLite)
 *   <workspace>/action-spans.jsonl  one line per action/hint/bake, requestId-keyed
 *   <workspace>/api.log             Serilog structured log, requestId-keyed
 *
 * Migrations are explicit: pass --migrate to apply any pending migration on
 * startup. Without it, the server only reports whether any are pending -
 * "No pending migrations" on a normal restart against an up-to-date
 * database, exactly as Step 5 of the manual describes.
 */

using System.Text.Json;
using Azure.Identity;
using Azure.Storage.Blobs;
using Microsoft.AspNetCore.StaticFiles;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.FileProviders;
using PizzaGame.Api.Data;
using PizzaGame.Api.Backups;
using PizzaGame.Api.Faults;
using PizzaGame.Api.GameData;
using PizzaGame.Api.Hints;
using PizzaGame.Api.Serialization;
using PizzaGame.Api.Sessions;
using PizzaGame.Api.Telemetry;
using PizzaGame.Core;
using Serilog;

var builder = WebApplication.CreateBuilder(args);

var workspace = builder.Configuration["workspace"] ?? Environment.GetEnvironmentVariable("PIZZA_WORKSPACE") ?? "data";
Directory.CreateDirectory(workspace);
var dbPath = Path.Combine(workspace, "game.db");
var releaseLabel = builder.Configuration["release"] ?? Environment.GetEnvironmentVariable("RELEASE_LABEL") ?? "dev";
// Not a bare `--migrate` flag: .NET's default command-line configuration
// provider pairs each `--key` with the next token as its value, so a
// value-less flag immediately followed by another `--key` (e.g. `--migrate
// --workspace X`) shifts every argument after it by one. Pass `--migrate
// true` (or PIZZA_MIGRATE=true) instead.
var shouldMigrate =
    string.Equals(builder.Configuration["migrate"], "true", StringComparison.OrdinalIgnoreCase) ||
    string.Equals(Environment.GetEnvironmentVariable("PIZZA_MIGRATE"), "true", StringComparison.OrdinalIgnoreCase);

builder.Host.UseSerilog((context, services, configuration) => configuration
    .Enrich.FromLogContext()
    .WriteTo.Console()
    .WriteTo.File(Path.Combine(workspace, "api.log"), rollingInterval: RollingInterval.Infinite));

builder.Services.AddDbContext<GameDbContext>(options => options.UseSqlite($"Data Source={dbPath}"));
builder.Services.AddSingleton(new ActionLogOptions { DataDirectory = workspace });
builder.Services.AddSingleton<IHintAdapter, SimulatedHintAdapter>();
builder.Services.AddSingleton<FaultSwitchboard>();
builder.Services.AddSingleton<TicketRotation>();
builder.Services.AddScoped<ActionLog>();
builder.Services.AddScoped<SessionService>();

if (builder.Configuration.GetValue<bool>("Backups:Enabled"))
{
    var serviceUri = builder.Configuration["Backups:ServiceUri"];
    if (!Uri.TryCreate(serviceUri, UriKind.Absolute, out var uri) ||
        uri.Scheme != Uri.UriSchemeHttps || !string.IsNullOrEmpty(uri.Query) ||
        !string.IsNullOrEmpty(uri.UserInfo) || uri.AbsolutePath != "/")
    {
        throw new InvalidOperationException("Backups:ServiceUri must be an HTTPS Blob service URL without credentials.");
    }

    var containerName = builder.Configuration["Backups:Container"];
    if (string.IsNullOrWhiteSpace(containerName))
    {
        throw new InvalidOperationException("Backups:Container is required when backups are enabled.");
    }

    var container = new BlobServiceClient(uri, new ManagedIdentityCredential(ManagedIdentityId.SystemAssigned))
        .GetBlobContainerClient(containerName);
    builder.Services.AddHostedService(services => new DailyBackupService(
        dbPath, container, TimeProvider.System, services.GetRequiredService<ILogger<DailyBackupService>>()));
}

var app = builder.Build();

app.UseMiddleware<RequestTelemetryMiddleware>();

// Every response carries the release identity it was served from - the same
// label the container image is tagged with - so a browser error, a health
// check and a release record can all be cross-checked against each other.
app.Use(async (context, next) =>
{
    context.Response.Headers["X-Lab-Release"] = releaseLabel;
    await next(context);
});

// Explicit migration, never implicit: a restart against a schema that is
// already current must say so, not silently reconcile or silently skip.
using (var scope = app.Services.CreateScope())
{
    var db = scope.ServiceProvider.GetRequiredService<GameDbContext>();
    var pending = db.Database.GetPendingMigrations().ToList();
    if (shouldMigrate)
    {
        if (pending.Count == 0)
        {
            Log.Information("No pending migrations.");
        }
        else
        {
            Log.Information("Applying {Count} pending migration(s): {Migrations}", pending.Count, string.Join(", ", pending));
            db.Database.Migrate();
            Log.Information("Migrations applied.");
        }
    }
    else if (pending.Count == 0)
    {
        Log.Information("No pending migrations.");
    }
    else
    {
        Log.Warning(
            "{Count} pending migration(s) were NOT applied (no --migrate flag): {Migrations}",
            pending.Count, string.Join(", ", pending));
    }
}

app.MapGet("/health", () => Results.Json(new
{
    status = "ok",
    release = releaseLabel,
}, GameJsonOptions.Default)).WithName("health");

// ---------------------------------------------------------------- sessions

app.MapPost("/api/sessions", async (SessionService sessions, HttpContext http, CreateSessionRequest? body, CancellationToken ct) =>
{
    var view = await sessions.CreateSessionAsync(body?.Ticket, ct);
    return Results.Json(new
    {
        requestId = http.RequestId(),
        sessionId = view.SessionId,
        config = view.Config,
        state = view.State,
    }, GameJsonOptions.Default, statusCode: StatusCodes.Status201Created);
});

app.MapGet("/api/sessions/{id}", async (string id, SessionService sessions, HttpContext http, CancellationToken ct) =>
{
    var view = await sessions.GetSessionAsync(id, ct);
    if (view is null)
    {
        return NotFoundSession(http);
    }

    return Results.Json(new
    {
        requestId = http.RequestId(),
        sessionId = view.SessionId,
        config = view.Config,
        state = view.State,
    }, GameJsonOptions.Default);
});

app.MapPost("/api/sessions/{id}/actions", async (string id, HttpContext http, SessionService sessions, CancellationToken ct) =>
{
    ActionRequest body;
    try
    {
        body = await http.Request.ReadFromJsonAsync<ActionRequest>(GameJsonOptions.Default, ct)
            ?? throw new JsonException("empty body");
    }
    catch (JsonException ex)
    {
        return MalformedRequest(http, ex.Message);
    }

    GameAction action;
    switch (body.Type)
    {
        case "place" when body.Ingredient is not null:
            action = new GameAction.Place(new IngredientId(body.Ingredient));
            break;
        case "answer" when body.Question is not null && body.Option is not null:
            action = new GameAction.Answer(new QuestionId(body.Question), new IngredientId(body.Option));
            break;
        default:
            return MalformedRequest(http, $"unrecognised or incomplete action \"{body.Type}\"");
    }

    var outcome = await sessions.ApplyActionAsync(id, action, http.RequestId(), ct);
    if (outcome is null)
    {
        return NotFoundSession(http);
    }

    return ActionResultJson(http, id, outcome.Value.Result);
});

app.MapPost("/api/sessions/{id}/hint", async (string id, HttpContext http, SessionService sessions, CancellationToken ct) =>
{
    var outcome = await sessions.RequestHintAsync(id, http.RequestId(), ct);
    if (outcome is null)
    {
        return NotFoundSession(http);
    }

    return ActionResultJson(http, id, outcome.Value.Result);
});

app.MapPost("/api/sessions/{id}/bake", async (string id, HttpContext http, SessionService sessions, CancellationToken ct) =>
{
    var outcome = await sessions.BakeAsync(id, http.RequestId(), ct);
    if (outcome is null)
    {
        return NotFoundSession(http);
    }

    return ActionResultJson(http, id, outcome.Value.Result);
});

// ------------------------------------------------------------------ events

app.MapPost("/api/events", async (HttpContext http, GameDbContext db, FaultSwitchboard faults, CancellationToken ct) =>
{
    if (faults.CollectorDown)
    {
        return Results.Json(new { error = "the collector is down", requestId = http.RequestId() }, GameJsonOptions.Default, statusCode: 500);
    }

    string payload;
    using (var reader = new StreamReader(http.Request.Body))
    {
        payload = await reader.ReadToEndAsync(ct);
    }

    JsonElement parsed;
    try
    {
        parsed = JsonSerializer.Deserialize<JsonElement>(payload);
    }
    catch (JsonException)
    {
        return Results.Json(new { error = "event body was not JSON", requestId = http.RequestId() }, GameJsonOptions.Default, statusCode: 400);
    }

    var runId = parsed.TryGetProperty("runId", out var runIdProp) ? runIdProp.GetString() : null;
    var sequence = parsed.TryGetProperty("sequence", out var seqProp) && seqProp.TryGetInt32(out var seqValue) ? seqValue : (int?)null;

    db.Events.Add(new EventLogEntity
    {
        RequestId = http.RequestId(),
        Kind = "client",
        Payload = payload,
        ClientRunId = runId,
        CreatedAt = DateTimeOffset.UtcNow,
    });
    await db.SaveChangesAsync(ct);

    return Results.Json(new { recorded = true, sequence }, GameJsonOptions.Default, statusCode: 202);
});

app.MapGet("/api/events", async (string? run, GameDbContext db, CancellationToken ct) =>
{
    var query = db.Events.Where(row => row.Kind == "client").AsQueryable();
    if (run is not null)
    {
        query = query.Where(row => row.ClientRunId == run);
    }

    var rows = await query.OrderBy(row => row.Id).Select(row => row.Payload).ToListAsync(ct);
    var parsedRows = rows.Where(row => row is not null).Select(row => JsonSerializer.Deserialize<JsonElement>(row!)).ToList();

    return Results.Json(new { count = parsedRows.Count, rows = parsedRows }, GameJsonOptions.Default);
});

// ------------------------------------------------------------------ faults

if (app.Environment.IsDevelopment())
{
    app.MapGet("/api/fault/{mode}", (string mode, FaultSwitchboard faults) =>
    {
        if (!faults.TryApply(mode))
        {
            return Results.Json(new { error = $"unknown fault \"{mode}\"" }, GameJsonOptions.Default, statusCode: 400);
        }

        return Results.Json(faults.Describe(), GameJsonOptions.Default);
    });
}

// ------------------------------------------------------------------ static

// The browser is untouched TypeScript, built separately (npm run build) and
// checked straight into dist/, same as before: this API only serves it.
// --static-root overrides the search (e.g. a packed release lays dist/ and
// public/ next to the server binary); otherwise this walks up from the
// content root looking for them, which works both under `dotnet run` (whose
// content root is the project directory) and a published/standalone binary
// (whose content root is its own output directory).
var staticRoot = builder.Configuration["static-root"] ?? Environment.GetEnvironmentVariable("PIZZA_STATIC_ROOT") ?? FindStaticRoot(app.Environment.ContentRootPath);
var publicProvider = new PhysicalFileProvider(Path.Combine(staticRoot, "public"));
var distProvider = new PhysicalFileProvider(Path.Combine(staticRoot, "dist"));

// Neither provider set a Cache-Control header at all, so browsers fell back
// to heuristic caching and could keep serving an old styles.css/app bundle
// for an entire dev session after an edit, with no visible sign anything
// was wrong - a real bug this project hit more than once, including once
// even after adding "no-cache" here (a browser that had already cached a
// response from before this header existed has no reason to revalidate it
// until its own heuristic freshness window expires, no matter what this
// server sends on the *next* response). no-store is blunter but leaves no
// room for that: the browser is told outright never to keep a copy, so
// every request - old cache entry or not - always goes to disk fresh.
static void DisableCaching(StaticFileResponseContext ctx) =>
    ctx.Context.Response.Headers.CacheControl = "no-store";

app.UseDefaultFiles(new DefaultFilesOptions { FileProvider = publicProvider });
app.UseStaticFiles(new StaticFileOptions { FileProvider = publicProvider, OnPrepareResponse = DisableCaching });
app.UseStaticFiles(new StaticFileOptions { FileProvider = distProvider, RequestPath = "/dist", OnPrepareResponse = DisableCaching });

app.Run();

static IResult ActionResultJson(HttpContext http, string sessionId, EvaluateResult result)
{
    var statusCode = result.Status == EvaluateStatus.Accepted ? StatusCodes.Status200OK : StatusCodes.Status409Conflict;
    return Results.Json(new
    {
        requestId = http.RequestId(),
        sessionId,
        status = result.Status,
        effect = result.Effect,
        reason = result.Reason,
        message = result.Message,
        state = result.State,
    }, GameJsonOptions.Default, statusCode: statusCode);
}

static IResult NotFoundSession(HttpContext http) => Results.Json(
    new { error = "no such session", requestId = http.RequestId() }, GameJsonOptions.Default, statusCode: 404);

static IResult MalformedRequest(HttpContext http, string detail) => Results.Json(
    new { error = "malformed-request", detail, requestId = http.RequestId() }, GameJsonOptions.Default, statusCode: 400);

static string FindStaticRoot(string start)
{
    var probe = new DirectoryInfo(start);
    while (probe is not null && !Directory.Exists(Path.Combine(probe.FullName, "public")))
    {
        probe = probe.Parent;
    }
    return probe?.FullName ?? start;
}

internal sealed record CreateSessionRequest(int? Ticket);

internal sealed class ActionRequest
{
    public string? Type { get; set; }
    public string? Ingredient { get; set; }
    public string? Question { get; set; }
    public string? Option { get; set; }
}
