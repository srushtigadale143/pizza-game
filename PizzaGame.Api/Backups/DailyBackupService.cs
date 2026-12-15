using System.Globalization;
using Azure;
using Azure.Identity;
using Azure.Storage.Blobs;
using Microsoft.Data.Sqlite;

namespace PizzaGame.Api.Backups;

public sealed class DailyBackupService(
    string databasePath,
    BlobContainerClient container,
    TimeProvider clock,
    ILogger<DailyBackupService> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        logger.LogInformation("Daily UTC database backups enabled for container {Container}.", container.Name);

        try
        {
            while (!stoppingToken.IsCancellationRequested)
            {
                var day = DateOnly.FromDateTime(clock.GetUtcNow().UtcDateTime);
                var succeeded = false;
                try
                {
                    await BackUpAsync(day, stoppingToken);
                    succeeded = true;
                }
                catch (Exception ex) when (ex is RequestFailedException or AuthenticationFailedException
                    or SqliteException or IOException or UnauthorizedAccessException or HttpRequestException)
                {
                    logger.LogError(ex, "Database backup for {Day} failed; will retry within one hour.", day);
                }

                var midnight = new DateTimeOffset(day.AddDays(1).ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc));
                var delay = midnight - clock.GetUtcNow();
                if (delay <= TimeSpan.Zero)
                {
                    continue;
                }
                if (!succeeded && delay > TimeSpan.FromHours(1))
                {
                    delay = TimeSpan.FromHours(1);
                }

                await Task.Delay(delay, clock, stoppingToken);
            }
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            logger.LogInformation("Daily database backup task stopped.");
        }
    }

    public async Task BackUpAsync(DateOnly day, CancellationToken cancellationToken)
    {
        var blobName = $"daily/game-{day.ToString("yyyyMMdd", CultureInfo.InvariantCulture)}.db";
        var blob = container.GetBlobClient(blobName);
        if ((await blob.ExistsAsync(cancellationToken)).Value)
        {
            logger.LogInformation("Database backup {Blob} already exists; leaving it unchanged.", blobName);
            return;
        }

        var snapshotPath = Path.Combine(Path.GetTempPath(), $"pizza-backup-{Guid.NewGuid():N}.db");
        try
        {
            cancellationToken.ThrowIfCancellationRequested();
            using (var source = new SqliteConnection(new SqliteConnectionStringBuilder
            {
                DataSource = databasePath,
                Mode = SqliteOpenMode.ReadOnly,
                Pooling = false,
                DefaultTimeout = 30,
            }.ToString()))
            using (var snapshot = new SqliteConnection(new SqliteConnectionStringBuilder
            {
                DataSource = snapshotPath,
                Pooling = false,
            }.ToString()))
            {
                source.Open();
                snapshot.Open();
                source.BackupDatabase(snapshot);
                using var check = snapshot.CreateCommand();
                check.CommandText = "PRAGMA integrity_check;";
                if (!string.Equals(check.ExecuteScalar() as string, "ok", StringComparison.Ordinal))
                {
                    throw new IOException("SQLite backup failed its integrity check.");
                }
            }

            try
            {
                await blob.UploadAsync(snapshotPath, overwrite: false, cancellationToken: cancellationToken);
                logger.LogInformation("Database backup uploaded: {Blob}, {Bytes} bytes.",
                    blobName, new FileInfo(snapshotPath).Length);
            }
            catch (RequestFailedException ex) when (ex.Status == 409 && ex.ErrorCode == "BlobAlreadyExists")
            {
                logger.LogInformation("Another worker uploaded database backup {Blob}; leaving it unchanged.", blobName);
            }
        }
        finally
        {
            try
            {
                File.Delete(snapshotPath);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                logger.LogWarning(ex, "Could not remove temporary database snapshot {Path}.", snapshotPath);
            }
        }
    }
}
