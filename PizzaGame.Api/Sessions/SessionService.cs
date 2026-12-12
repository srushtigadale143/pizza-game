/*
 * SessionService.cs - the server-authoritative game loop. Every action the
 * browser can trigger (lay a base ingredient, answer, ask for a hint, bake)
 * runs through GameEngine.Evaluate here, against the state retained in
 * SQLite, never against a copy held in the browser. A rejected action is
 * simply never persisted, which is what makes "the stored state is
 * unchanged" true by construction rather than by convention.
 */

using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using PizzaGame.Api.Data;
using PizzaGame.Api.Faults;
using PizzaGame.Api.GameData;
using PizzaGame.Api.Hints;
using PizzaGame.Api.Serialization;
using PizzaGame.Api.Telemetry;
using PizzaGame.Core;

namespace PizzaGame.Api.Sessions;

public sealed class TicketRotation
{
    private int counter = -1;

    public int Next() => Interlocked.Increment(ref counter);
}

public sealed record SessionView(string SessionId, GameConfig Config, GameState State);

public sealed class SessionService(
    GameDbContext db,
    IHintAdapter hintAdapter,
    FaultSwitchboard faults,
    ActionLog actionLog,
    TicketRotation rotation,
    ILogger<SessionService> logger)
{
    /// <summary>Longer than the client ever needs to wait; shorter than the simulated timeout delay.</summary>
    private static readonly TimeSpan HintTimeout = TimeSpan.FromSeconds(3);

    public async Task<SessionView> CreateSessionAsync(int? pinnedTicket, CancellationToken cancellationToken)
    {
        var ticketIndex = pinnedTicket ?? rotation.Next();
        var config = TicketCatalog.PublicConfigFor(ticketIndex);
        var state = GameEngine.InitialState(config);
        var sessionId = Guid.NewGuid().ToString("n");
        var now = DateTimeOffset.UtcNow;

        db.Sessions.Add(new GameSessionEntity
        {
            Id = sessionId,
            TicketIndex = ticketIndex,
            StateJson = Serialize(state),
            CreatedAt = now,
            UpdatedAt = now,
        });
        await db.SaveChangesAsync(cancellationToken);

        logger.LogInformation("session {SessionId} created on ticket {TicketIndex}", sessionId, ticketIndex);
        return new SessionView(sessionId, config, state);
    }

    public async Task<SessionView?> GetSessionAsync(string sessionId, CancellationToken cancellationToken)
    {
        var entity = await db.Sessions.AsNoTracking().FirstOrDefaultAsync(session => session.Id == sessionId, cancellationToken);
        if (entity is null)
        {
            return null;
        }

        var config = TicketCatalog.PublicConfigFor(entity.TicketIndex);
        var state = Deserialize(entity.StateJson);
        return new SessionView(sessionId, config, state);
    }

    /// <summary>Place and answer: a single call straight into GameEngine, no network step of its own.</summary>
    public async Task<(EvaluateResult Result, GameConfig Config)?> ApplyActionAsync(
        string sessionId,
        GameAction action,
        string requestId,
        CancellationToken cancellationToken)
    {
        var entity = await db.Sessions.FirstOrDefaultAsync(session => session.Id == sessionId, cancellationToken);
        if (entity is null)
        {
            return null;
        }

        var config = TicketCatalog.PublicConfigFor(entity.TicketIndex);
        var before = Deserialize(entity.StateJson);
        var result = GameEngine.Evaluate(config, before, action);

        if (result.Status == EvaluateStatus.Accepted)
        {
            entity.StateJson = Serialize(result.State);
            entity.UpdatedAt = DateTimeOffset.UtcNow;
            await db.SaveChangesAsync(cancellationToken);
        }

        await actionLog.RecordAsync(
            requestId,
            sessionId,
            kind: "action",
            actionType: ActionTypeName(action),
            outcome: result.Status == EvaluateStatus.Accepted ? "accepted" : "rejected",
            effect: GameJsonOptions.EnumName(result.Effect),
            reason: GameJsonOptions.EnumName(result.Reason),
            message: result.Message,
            cancellationToken);

        return (result, config);
    }

    /// <summary>
    /// The hint round trip, collapsed into one call: RequestHint, then the
    /// adapter, then HintResolved - exactly the two-step conversation
    /// GameEngine expects, just with both ends now on the same side of the
    /// network.
    /// </summary>
    public async Task<(EvaluateResult Result, GameConfig Config)?> RequestHintAsync(
        string sessionId,
        string requestId,
        CancellationToken cancellationToken)
    {
        var entity = await db.Sessions.FirstOrDefaultAsync(session => session.Id == sessionId, cancellationToken);
        if (entity is null)
        {
            return null;
        }

        var config = TicketCatalog.PublicConfigFor(entity.TicketIndex);
        var before = Deserialize(entity.StateJson);
        var currentQuestion = GameConfigOps.CurrentQuestion(config, before);
        var questionId = currentQuestion?.Id ?? new QuestionId(string.Empty);

        var opened = GameEngine.Evaluate(config, before, new GameAction.RequestHint(questionId));
        if (opened.Status == EvaluateStatus.Rejected)
        {
            await actionLog.RecordAsync(
                requestId, sessionId, "hint", "request-hint", "rejected", null, GameJsonOptions.EnumName(opened.Reason), opened.Message, cancellationToken);
            return (opened, config);
        }

        entity.StateJson = Serialize(opened.State);
        entity.UpdatedAt = DateTimeOffset.UtcNow;
        await db.SaveChangesAsync(cancellationToken);

        var mode = faults.HintMode;
        string? ingredient = null;
        try
        {
            using var cts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            cts.CancelAfter(HintTimeout);
            ingredient = await hintAdapter.GetHintAsync(entity.TicketIndex, questionId.Value, mode, cts.Token);
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            // The adapter did not answer inside HintTimeout: treated exactly
            // like a failed request below, never a guess.
            ingredient = null;
        }

        var resolved = GameEngine.Evaluate(
            config,
            opened.State,
            new GameAction.HintResolved(questionId, ingredient is null ? null : new IngredientId(ingredient)));

        entity.StateJson = Serialize(resolved.State);
        entity.UpdatedAt = DateTimeOffset.UtcNow;
        await db.SaveChangesAsync(cancellationToken);

        await actionLog.RecordAsync(
            requestId, sessionId, "hint", "hint-resolved", "accepted", GameJsonOptions.EnumName(resolved.Effect), null, resolved.Message, cancellationToken);

        return (resolved, config);
    }

    /// <summary>
    /// The bake round trip, collapsed into one call: Bake, then scoring (or
    /// the oven-down fault), then VerdictReceived or BakeFailed.
    /// </summary>
    public async Task<(EvaluateResult Result, GameConfig Config)?> BakeAsync(
        string sessionId,
        string requestId,
        CancellationToken cancellationToken)
    {
        var entity = await db.Sessions.FirstOrDefaultAsync(session => session.Id == sessionId, cancellationToken);
        if (entity is null)
        {
            return null;
        }

        var config = TicketCatalog.PublicConfigFor(entity.TicketIndex);
        var before = Deserialize(entity.StateJson);

        var sent = GameEngine.Evaluate(config, before, new GameAction.Bake());
        if (sent.Status == EvaluateStatus.Rejected)
        {
            await actionLog.RecordAsync(
                requestId, sessionId, "bake", "bake", "rejected", null, GameJsonOptions.EnumName(sent.Reason), sent.Message, cancellationToken);
            return (sent, config);
        }

        entity.StateJson = Serialize(sent.State);
        entity.UpdatedAt = DateTimeOffset.UtcNow;
        await db.SaveChangesAsync(cancellationToken);

        EvaluateResult finished;
        if (faults.OvenDown)
        {
            finished = GameEngine.Evaluate(config, sent.State, new GameAction.BakeFailed());
        }
        else
        {
            var verdict = Scoring.VerdictFor(entity.TicketIndex, sent.State.Answers);
            finished = GameEngine.Evaluate(config, sent.State, new GameAction.VerdictReceived(verdict));
        }

        entity.StateJson = Serialize(finished.State);
        entity.UpdatedAt = DateTimeOffset.UtcNow;
        await db.SaveChangesAsync(cancellationToken);

        await actionLog.RecordAsync(
            requestId, sessionId, "bake", "bake-resolved", "accepted", GameJsonOptions.EnumName(finished.Effect), null, finished.Message, cancellationToken);

        return (finished, config);
    }

    private static string ActionTypeName(GameAction action) => action switch
    {
        GameAction.Place => "place",
        GameAction.Answer => "answer",
        GameAction.RequestHint => "request-hint",
        GameAction.HintResolved => "hint-resolved",
        GameAction.Bake => "bake",
        GameAction.VerdictReceived => "verdict-received",
        GameAction.BakeFailed => "bake-failed",
        _ => "unknown",
    };

    private static string Serialize(GameState state) => JsonSerializer.Serialize(state, GameJsonOptions.Default);

    private static GameState Deserialize(string json) =>
        JsonSerializer.Deserialize<GameState>(json, GameJsonOptions.Default)
        ?? throw new InvalidOperationException("stored session state could not be read back");
}
