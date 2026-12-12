/*
 * GameJsonOptions.cs - the one JsonSerializerOptions instance the whole API
 * uses, for request bodies, response bodies and the StateJson column alike.
 *
 * Property names are camelCase and enums are kebab-case strings (e.g.
 * "already-complete", "base-laid") to match the original TypeScript wire
 * shape exactly - useful for anyone cross-checking evidence against the
 * Node version's recorded responses.
 */

using System.Text.Json;
using System.Text.Json.Serialization;
using PizzaGame.Core;

namespace PizzaGame.Api.Serialization;

public sealed class BrandedIdJsonConverter<T> : JsonConverter<T>
{
    private readonly Func<string, T> create;
    private readonly Func<T, string> getValue;

    public BrandedIdJsonConverter(Func<string, T> create, Func<T, string> getValue)
    {
        this.create = create;
        this.getValue = getValue;
    }

    public override T Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) =>
        create(reader.GetString() ?? throw new JsonException("expected a string"));

    public override void Write(Utf8JsonWriter writer, T value, JsonSerializerOptions options) =>
        writer.WriteStringValue(getValue(value));
}

public static class GameJsonOptions
{
    public static readonly JsonSerializerOptions Default = Create();

    /// <summary>
    /// The same kebab-case an enum gets when it travels through the API's
    /// JSON responses - used so action-spans.jsonl and api.log read the
    /// identical vocabulary a browser or curl session would see.
    /// </summary>
    public static string? EnumName(Enum? value) =>
        value is null ? null : JsonNamingPolicy.KebabCaseLower.ConvertName(value.ToString()!);

    private static JsonSerializerOptions Create()
    {
        var options = new JsonSerializerOptions
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
            PropertyNameCaseInsensitive = true,
            DefaultIgnoreCondition = JsonIgnoreCondition.Never,
        };
        options.Converters.Add(new BrandedIdJsonConverter<IngredientId>(value => new IngredientId(value), id => id.Value));
        options.Converters.Add(new BrandedIdJsonConverter<QuestionId>(value => new QuestionId(value), id => id.Value));
        options.Converters.Add(new BrandedIdJsonConverter<RunId>(value => new RunId(value), id => id.Value));
        options.Converters.Add(new JsonStringEnumConverter(JsonNamingPolicy.KebabCaseLower));
        return options;
    }
}
