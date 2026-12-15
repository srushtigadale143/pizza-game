using Azure;
using Azure.Storage.Blobs;
using Azure.Storage.Blobs.Models;
using System.Threading.Channels;
using Microsoft.Data.Sqlite;
using Microsoft.Extensions.Logging.Abstractions;
using PizzaGame.Api.Backups;

namespace PizzaGame.Api.Tests;

public sealed class DailyBackupServiceTests : IDisposable
{
    private readonly string directory = Path.Combine(Path.GetTempPath(), $"pizza-backup-test-{Guid.NewGuid():N}");
    private static readonly DateOnly Day = new(2026, 12, 15);

    public DailyBackupServiceTests() => Directory.CreateDirectory(directory);

    [Fact]
    public async Task SnapshotIncludesCommittedWalDataAndDoesNotChangeLiveDatabase()
    {
        var path = Path.Combine(directory, "game.db");
        using var source = new SqliteConnection($"Data Source={path};Pooling=False");
        source.Open();
        using var command = source.CreateCommand();
        command.CommandText = "PRAGMA journal_mode=WAL; CREATE TABLE test (value TEXT); INSERT INTO test VALUES ('retained-session');";
        command.ExecuteNonQuery();
        Assert.True(File.Exists(path + "-wal"));
        var blob = new TestBlob();
        blob.OnUpload = snapshotPath =>
        {
            using var snapshot = new SqliteConnection($"Data Source={snapshotPath};Mode=ReadOnly;Pooling=False");
            snapshot.Open();
            using var query = snapshot.CreateCommand();
            query.CommandText = "SELECT value FROM test;";
            Assert.Equal("retained-session", query.ExecuteScalar());
            query.CommandText = "PRAGMA integrity_check;";
            Assert.Equal("ok", query.ExecuteScalar());
        };

        await Service(path, blob).BackUpAsync(Day, CancellationToken.None);

        Assert.Equal("daily/game-20261215.db", blob.NameRequested);
        Assert.Equal(1, blob.UploadCalls);
        Assert.False(File.Exists(blob.SnapshotPath));
        command.CommandText = "SELECT value FROM test;";
        Assert.Equal("retained-session", command.ExecuteScalar());
    }

    [Fact]
    public async Task ExistingDailyBlobSkipsSnapshotEvenAfterRestart()
    {
        var blob = new TestBlob { BlobExists = true };
        await Service(Path.Combine(directory, "missing.db"), blob).BackUpAsync(Day, CancellationToken.None);
        Assert.Equal(0, blob.UploadCalls);
    }

    [Fact]
    public async Task UploadFailureIsReportedAndCanBeRetriedWithoutLeavingSnapshot()
    {
        var path = CreateDatabase();
        var blob = new TestBlob { UploadError = new RequestFailedException(403, "Forbidden", "AuthorizationPermissionMismatch", null) };
        var service = Service(path, blob);

        await Assert.ThrowsAsync<RequestFailedException>(() => service.BackUpAsync(Day, CancellationToken.None));
        Assert.False(File.Exists(blob.SnapshotPath));
        blob.UploadError = null;
        await service.BackUpAsync(Day, CancellationToken.None);
        Assert.Equal(2, blob.UploadCalls);
    }

    [Fact]
    public async Task ConcurrentUploadDoesNotOverwriteExistingBlob()
    {
        var blob = new TestBlob { UploadError = new RequestFailedException(409, "Already exists", "BlobAlreadyExists", null) };
        await Service(CreateDatabase(), blob).BackUpAsync(Day, CancellationToken.None);
        Assert.Equal(1, blob.UploadCalls);
        Assert.False(File.Exists(blob.SnapshotPath));
    }

    [Fact]
    public async Task MissingSourceDoesNotCreateAnEmptyDatabaseOrUpload()
    {
        var path = Path.Combine(directory, "missing.db");
        var blob = new TestBlob();
        await Assert.ThrowsAsync<SqliteException>(() => Service(path, blob).BackUpAsync(Day, CancellationToken.None));
        Assert.False(File.Exists(path));
        Assert.Equal(0, blob.UploadCalls);
    }

    [Fact]
    public async Task WorkerRetriesAfterAnHourAndBacksUpAgainAtUtcMidnight()
    {
        var clock = new ManualClock(new DateTimeOffset(2026, 12, 15, 0, 0, 0, TimeSpan.Zero));
        var blob = new TestBlob { UploadError = new RequestFailedException(403, "Forbidden") };
        using var service = new DailyBackupService(CreateDatabase(), new TestContainer(blob),
            clock, NullLogger<DailyBackupService>.Instance);
        await service.StartAsync(CancellationToken.None);
        try
        {
            var retry = await clock.NextDelayAsync();
            Assert.Equal(1, blob.UploadCalls);
            Assert.Equal(TimeSpan.FromHours(1), retry.Delay);

            blob.UploadError = null;
            clock.Advance(retry);
            var tomorrow = await clock.NextDelayAsync();
            Assert.Equal(2, blob.UploadCalls);
            Assert.Equal(TimeSpan.FromHours(23), tomorrow.Delay);

            blob.BlobExists = false;
            clock.Advance(tomorrow);
            var nextDay = await clock.NextDelayAsync();
            Assert.Equal(3, blob.UploadCalls);
            Assert.Equal("daily/game-20261216.db", blob.NameRequested);
            Assert.Equal(TimeSpan.FromDays(1), nextDay.Delay);
        }
        finally
        {
            await service.StopAsync(CancellationToken.None);
        }
    }

    private string CreateDatabase()
    {
        var path = Path.Combine(directory, "game.db");
        using var source = new SqliteConnection($"Data Source={path};Pooling=False");
        source.Open();
        using var command = source.CreateCommand();
        command.CommandText = "CREATE TABLE test (value TEXT);";
        command.ExecuteNonQuery();
        return path;
    }

    private static DailyBackupService Service(string path, TestBlob blob) =>
        new(path, new TestContainer(blob), TimeProvider.System, NullLogger<DailyBackupService>.Instance);

    public void Dispose()
    {
        foreach (var file in Directory.EnumerateFiles(directory))
        {
            File.Delete(file);
        }
        Directory.Delete(directory);
    }

    private sealed class TestContainer(TestBlob blob) : BlobContainerClient
    {
        public override string Name => "pizza-backups";

        public override BlobClient GetBlobClient(string blobName)
        {
            blob.NameRequested = blobName;
            return blob;
        }
    }

    private sealed class ManualClock(DateTimeOffset now) : TimeProvider
    {
        private readonly Channel<(TimeSpan Delay, Action Fire)> timers =
            Channel.CreateUnbounded<(TimeSpan, Action)>();

        public override DateTimeOffset GetUtcNow() => now;

        public override ITimer CreateTimer(TimerCallback callback, object? state, TimeSpan dueTime, TimeSpan period)
        {
            var timer = new Timer(callback, state, Timeout.InfiniteTimeSpan, Timeout.InfiniteTimeSpan);
            if (!timers.Writer.TryWrite((dueTime, () => callback(state))))
            {
                throw new InvalidOperationException("Could not record backup timer.");
            }
            return timer;
        }

        public async Task<(TimeSpan Delay, Action Fire)> NextDelayAsync()
        {
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(10));
            return await timers.Reader.ReadAsync(timeout.Token);
        }

        public void Advance((TimeSpan Delay, Action Fire) timer)
        {
            now += timer.Delay;
            timer.Fire();
        }
    }

    private sealed class TestBlob : BlobClient
    {
        public bool BlobExists { get; set; }
        public string? NameRequested { get; set; }
        public string? SnapshotPath { get; set; }
        public int UploadCalls { get; private set; }
        public RequestFailedException? UploadError { get; set; }
        public Action<string>? OnUpload { get; set; }

        public override Task<Response<bool>> ExistsAsync(CancellationToken cancellationToken = default) =>
            Task.FromResult(Response.FromValue(BlobExists, null!));

        public override Task<Response<BlobContentInfo>> UploadAsync(
            string path, bool overwrite = false, CancellationToken cancellationToken = default)
        {
            Assert.False(overwrite);
            cancellationToken.ThrowIfCancellationRequested();
            SnapshotPath = path;
            UploadCalls++;
            OnUpload?.Invoke(path);
            if (UploadError is not null)
            {
                return Task.FromException<Response<BlobContentInfo>>(UploadError);
            }
            BlobExists = true;
            return Task.FromResult(Response.FromValue(BlobsModelFactory.BlobContentInfo(
                new ETag("test"), DateTimeOffset.UtcNow, [], "test", 0), null!));
        }
    }
}
