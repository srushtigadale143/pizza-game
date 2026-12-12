/*
 * Fixtures.cs - deterministic inputs shared by the test files.
 *
 * Ported 1:1 from tests/fixtures.mjs. Expected values are written out by
 * hand in the tests, never computed with the same code under test. The
 * config here carries no answers at all - the hint/bake services are the
 * only places that ever know one - so RightAnswers is just a plausible
 * sequence the tests use to drive a run to completion; the actual verdicts
 * used in bake tests are also written out by hand, standing in for whatever
 * the server would have replied.
 */

namespace PizzaGame.Core.Tests;

public static class Fixtures
{
    public static readonly IReadOnlyList<Ingredient> Pantry = new List<Ingredient>
    {
        new() { Id = new IngredientId("sauce"), Label = "Tomato sauce", Kind = IngredientKind.Sauce, Colour = "#c1341f" },
        new() { Id = new IngredientId("mozzarella"), Label = "Mozzarella", Kind = IngredientKind.Cheese, Colour = "#f6e3b4" },
        new() { Id = new IngredientId("pepperoni"), Label = "Pepperoni", Kind = IngredientKind.Topping, Colour = "#b63a2e" },
        new() { Id = new IngredientId("mushroom"), Label = "Mushroom", Kind = IngredientKind.Topping, Colour = "#cbb094" },
        new() { Id = new IngredientId("olive"), Label = "Black olive", Kind = IngredientKind.Topping, Colour = "#3b3a42" },
        new() { Id = new IngredientId("basil"), Label = "Basil", Kind = IngredientKind.Topping, Colour = "#4e8c3f" },
        new() { Id = new IngredientId("pineapple"), Label = "Pineapple", Kind = IngredientKind.Topping, Colour = "#f0a500" },
        new() { Id = new IngredientId("chilli"), Label = "Chilli", Kind = IngredientKind.Topping, Colour = "#d6422b" },
    };

    /// <summary>
    /// P-fixture reference config. Base: sauce, then mozzarella. Quiz: four
    /// questions, no answers shipped to the client.
    /// </summary>
    public static GameConfig ReferenceConfig() => new()
    {
        Version = 1,
        Pizzeria = "Forno Piccolo",
        Customer = "Maya, table 3",
        Note = "I will describe them.",
        Base = new List<IngredientId> { new("sauce"), new("mozzarella") },
        Pantry = Pantry,
        TicketIndex = 0,
        Questions = new List<Question>
        {
            new()
            {
                Id = new QuestionId("q1"),
                Prompt = "The one that grows in the dark.",
                Options = new List<IngredientId> { new("mushroom"), new("basil"), new("olive"), new("chilli") },
            },
            new()
            {
                Id = new QuestionId("q2"),
                Prompt = "The black rings from the brine jar.",
                Options = new List<IngredientId> { new("olive"), new("pepperoni"), new("chilli"), new("pineapple") },
            },
            new()
            {
                Id = new QuestionId("q3"),
                Prompt = "The leaf you would put in pesto.",
                Options = new List<IngredientId> { new("basil"), new("mushroom"), new("olive"), new("pineapple") },
            },
            new()
            {
                Id = new QuestionId("q4"),
                Prompt = "The tropical one that starts arguments.",
                Options = new List<IngredientId> { new("pineapple"), new("chilli"), new("basil"), new("pepperoni") },
            },
        },
    };

    /// <summary>A plausible answer sequence, used to drive the reference ticket to a bake.</summary>
    public static readonly IReadOnlyList<IngredientId> RightAnswers = new List<IngredientId>
    {
        new("mushroom"), new("olive"), new("basil"), new("pineapple"),
    };

    /// <summary>A two-question ticket used by the learner regression.</summary>
    public static GameConfig ShortConfig() => new()
    {
        Version = 1,
        Pizzeria = "Forno Piccolo",
        Customer = "Theo, table 7",
        Note = "Make it hot.",
        Base = new List<IngredientId> { new("sauce"), new("mozzarella") },
        Pantry = Pantry,
        TicketIndex = 1,
        Questions = new List<Question>
        {
            new()
            {
                Id = new QuestionId("h1"),
                Prompt = "The paprika sausage, sliced.",
                Options = new List<IngredientId> { new("pepperoni"), new("mushroom"), new("olive"), new("basil") },
            },
            new()
            {
                Id = new QuestionId("h2"),
                Prompt = "The small red one that burns.",
                Options = new List<IngredientId> { new("chilli"), new("olive"), new("basil"), new("mushroom") },
            },
        },
    };

    public static GameAction Place(string ingredient) => new GameAction.Place(new IngredientId(ingredient));

    public static GameAction Answer(string question, string option) =>
        new GameAction.Answer(new QuestionId(question), new IngredientId(option));

    public static GameAction RequestHintAction(string question) => new GameAction.RequestHint(new QuestionId(question));

    public static GameAction HintResolvedAction(string question, string? ingredient) =>
        new GameAction.HintResolved(new QuestionId(question), ingredient is null ? null : new IngredientId(ingredient));

    public static readonly GameAction Bake = new GameAction.Bake();

    public static GameAction VerdictReceivedAction(Verdict verdict) => new GameAction.VerdictReceived(verdict);

    public static readonly GameAction BakeFailed = new GameAction.BakeFailed();

    /// <summary>The two base placements every run starts with.</summary>
    public static readonly IReadOnlyList<GameAction> LayBase = new List<GameAction> { Place("sauce"), Place("mozzarella") };

    /// <summary>Answers the nth question (0-based) of a config with the given option.</summary>
    public static GameAction Reply(GameConfig config, int index, string option) =>
        Answer(config.Questions[index].Id.Value, option);

    /// <summary>Opens a hint request on the nth question (0-based) of a config.</summary>
    public static GameAction AskHint(GameConfig config, int index) =>
        RequestHintAction(config.Questions[index].Id.Value);

    /// <summary>The server's reply to the hint request on the nth question (0-based).</summary>
    public static GameAction ResolveHint(GameConfig config, int index, string? ingredient) =>
        HintResolvedAction(config.Questions[index].Id.Value, ingredient);

    /// <summary>A verdict as the server would send it back, written out by hand.</summary>
    public static Verdict SampleVerdict(
        bool passed = true,
        int correctCount = 4,
        int total = 4,
        int score = 20,
        int passMark = 20,
        IReadOnlyList<Mistake>? mistakes = null,
        string headline = "20 out of 20. Full marks.") => new()
    {
        Passed = passed,
        CorrectCount = correctCount,
        Total = total,
        Score = score,
        PassMark = passMark,
        Mistakes = mistakes ?? Array.Empty<Mistake>(),
        Headline = headline,
    };

    /// <summary>Applies a sequence of actions, returning the final state and last result.</summary>
    public static (GameState State, EvaluateResult? Result) Run(
        GameConfig config,
        GameState state,
        IEnumerable<GameAction> actions)
    {
        var current = state;
        EvaluateResult? last = null;
        foreach (var action in actions)
        {
            last = GameEngine.Evaluate(config, current, action);
            current = last.State;
        }
        return (current, last);
    }
}
