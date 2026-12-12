/*
 * ActionLog.cs - durable, correlatable proof of every action: one row in
 * SQLite (events table) and one line in action-spans.jsonl, both keyed by
 * the same requestId as the HTTP response and the Serilog line in api.log.
 * This is what a failed action's requestId is traced through at Step 5 of
 * the P5 manual.
 */

using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using PizzaGame.Api.Data;
using PizzaGame.Api.Serialization;

namespace PizzaGame.Api.Telemetry;

public sealed class ActionLogOptions
{
    /// <summary>Directory the retained database and action-spans.jsonl both live in.</summary>
    public string DataDirectory { get; set; } = "data";

    public string SpansPath => Path.Combine(DataDirectory, "action-spans.jsonl");
}

public sealed class ActionLog(GameDbContext db, ILogger<ActionLog> logger, ActionLogOptions options)
{
    private readonly SemaphoreSlim fileLock = new(1, 1);

    public async Task RecordAsync(
        string requestId,
        string? sessionId,
        string kind,
        string? actionType,
        string outcome,
        string? effect,
        string? reason,
        string message,
        CancellationToken cancellationToken)
    {
        var now = DateTimeOffset.UtcNow;
        db.Events.Add(new EventLogEntity
        {
            RequestId = requestId,
            SessionId = sessionId,
            Kind = kind,
            ActionType = actionType,
            Outcome = outcome,
            Effect = effect,
            Reason = reason,
            Message = message,
            CreatedAt = now,
        });
        await db.SaveChangesAsync(cancellationToken);

        logger.LogInformation(
            "{Kind} session={SessionId} type={ActionType} outcome={Outcome} effect={Effect} reason={Reason} requestId={RequestId} - {Message}",
            kind, sessionId, actionType, outcome, effect, reason, requestId, message);

        var span = new
        {
            requestId,
            sessionId,
            kind,
            actionType,
            outcome,
            effect,
            reason,
            message,
            at = now.ToString("o"),
        };
        await AppendSpanAsync(span, cancellationToken);
    }

    private async Task AppendSpanAsync(object span, CancellationToken cancellationToken)
    {
        var line = JsonSerializer.Serialize(span, GameJsonOptions.Default) + Environment.NewLine;
        Directory.CreateDirectory(options.DataDirectory);

        await fileLock.WaitAsync(cancellationToken);
        try
        {
            await File.AppendAllTextAsync(options.SpansPath, line, cancellationToken);
        }
        finally
        {
            fileLock.Release();
        }
    }
}
