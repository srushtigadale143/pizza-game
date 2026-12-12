/*
 * RequestTelemetry.cs - assigns one request id per HTTP request, surfaces
 * it in the X-Request-Id response header and every JSON body, and pushes
 * it into Serilog's log context so every log line for that request can be
 * grepped out by it afterwards (see ActionLog's action-spans.jsonl, and
 * api.log from Serilog itself).
 */

using Serilog.Context;

namespace PizzaGame.Api.Telemetry;

public sealed class RequestTelemetryMiddleware(RequestDelegate next)
{
    public const string HeaderName = "X-Request-Id";
    private const string ItemsKey = "RequestId";

    public async Task InvokeAsync(HttpContext context)
    {
        var requestId = Guid.NewGuid().ToString("n");
        context.Items[ItemsKey] = requestId;
        context.Response.Headers[HeaderName] = requestId;

        using (LogContext.PushProperty("RequestId", requestId))
        {
            await next(context);
        }
    }
}

public static class HttpContextExtensions
{
    public static string RequestId(this HttpContext context) =>
        context.Items.TryGetValue("RequestId", out var value) && value is string requestId
            ? requestId
            : "unknown";
}
