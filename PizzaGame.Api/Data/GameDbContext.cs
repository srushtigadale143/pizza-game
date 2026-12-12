/*
 * GameDbContext.cs - the retained store. One row per session (the whole
 * GameState as JSON, since the state shape is owned by PizzaGame.Core and
 * changes with the game, not with the schema) and one row per logged
 * action, which is what a failed action's requestId is correlated through.
 */

using Microsoft.EntityFrameworkCore;

namespace PizzaGame.Api.Data;

public sealed class GameSessionEntity
{
    /// <summary>The session id the browser holds onto across a reload.</summary>
    public string Id { get; set; } = string.Empty;
    public int TicketIndex { get; set; }
    /// <summary>The current GameState, serialised with the same JSON options the API uses.</summary>
    public string StateJson { get; set; } = string.Empty;
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}

public sealed class EventLogEntity
{
    public long Id { get; set; }
    public string RequestId { get; set; } = string.Empty;
    public string? SessionId { get; set; }
    /// <summary>"action" | "hint" | "bake" | "client" - what kind of row this is.</summary>
    public string Kind { get; set; } = string.Empty;
    public string? ActionType { get; set; }
    /// <summary>"accepted" | "rejected", for action/hint/bake rows.</summary>
    public string? Outcome { get; set; }
    public string? Effect { get; set; }
    public string? Reason { get; set; }
    public string? Message { get; set; }
    /// <summary>The raw JSON body, for client-submitted telemetry rows.</summary>
    public string? Payload { get; set; }
    /// <summary>The client's own run id, extracted from Payload for client rows, so GET /api/events?run= can filter without parsing JSON.</summary>
    public string? ClientRunId { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
}

public sealed class GameDbContext(DbContextOptions<GameDbContext> options) : DbContext(options)
{
    public DbSet<GameSessionEntity> Sessions => Set<GameSessionEntity>();
    public DbSet<EventLogEntity> Events => Set<EventLogEntity>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        modelBuilder.Entity<GameSessionEntity>(entity =>
        {
            entity.HasKey(session => session.Id);
            entity.Property(session => session.Id).HasMaxLength(64);
        });

        modelBuilder.Entity<EventLogEntity>(entity =>
        {
            entity.HasKey(row => row.Id);
            entity.HasIndex(row => row.RequestId);
            entity.HasIndex(row => row.SessionId);
            entity.HasIndex(row => row.ClientRunId);
        });
    }
}
