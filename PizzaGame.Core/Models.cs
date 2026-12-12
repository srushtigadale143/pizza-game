/*
 * Models.cs - the typed vocabulary of the game.
 *
 * Ported 1:1 from the TypeScript src/models.ts. Nothing in this file knows
 * about HTTP, a database or the clock.
 *
 * One rule shapes the whole model: the game state never records whether an
 * answer was right. Correctness lives in the config and is only computed
 * when the pizza bakes, so nothing can leak the result into the view early.
 */

namespace PizzaGame.Core;

/// <summary>An ingredient id that has been checked against the loaded pantry.</summary>
public readonly record struct IngredientId(string Value)
{
    public override string ToString() => Value;
}

/// <summary>A question id that has been checked against the loaded ticket.</summary>
public readonly record struct QuestionId(string Value)
{
    public override string ToString() => Value;
}

/// <summary>Identifies a single run of the game, from start to restart.</summary>
public readonly record struct RunId(string Value)
{
    public override string ToString() => Value;
}

/// <summary>Where an ingredient is allowed to sit in the stack.</summary>
public enum IngredientKind
{
    Sauce,
    Cheese,
    Topping,
}

public sealed record Ingredient
{
    public required IngredientId Id { get; init; }
    public required string Label { get; init; }
    public required IngredientKind Kind { get; init; }
    /// <summary>Fill used by the view. Kept in the config so the rules never pick colours.</summary>
    public required string Colour { get; init; }
}

/// <summary>
/// One thing the customer wants, described rather than named. Exactly four
/// options; exactly one of them is what they actually meant.
///
/// No <c>Answer</c> property: the server is the only place that ever knows
/// which option is correct. The client learns one early only through a
/// spent hint, and the rest only once the oven replies.
/// </summary>
public sealed record Question
{
    public required QuestionId Id { get; init; }
    public required string Prompt { get; init; }
    public required IReadOnlyList<IngredientId> Options { get; init; }

    // A list property defeats the record-generated structural Equals (List<T>
    // compares by reference), so Options is compared element-by-element here.
    public bool Equals(Question? other) =>
        other is not null &&
        (ReferenceEquals(this, other) ||
         (Id.Equals(other.Id) && Prompt == other.Prompt && Options.SequenceEqual(other.Options)));

    public override int GetHashCode() => HashCode.Combine(Id, Prompt, Options.Count);
}

public sealed record GameConfig
{
    public int Version { get; init; } = 1;
    public required string Pizzeria { get; init; }
    public required string Customer { get; init; }
    public required string Note { get; init; }
    /// <summary>Laid by hand before any question, in this order: sauce, then cheese.</summary>
    public required IReadOnlyList<IngredientId> Base { get; init; }
    public required IReadOnlyList<Ingredient> Pantry { get; init; }
    public required IReadOnlyList<Question> Questions { get; init; }
    /// <summary>Identifies this ticket to the server for later hint and bake requests.</summary>
    public required int TicketIndex { get; init; }

    // Same reasoning as Question.Equals: Base/Pantry/Questions are lists.
    public bool Equals(GameConfig? other) =>
        other is not null &&
        (ReferenceEquals(this, other) ||
         (Version == other.Version &&
          Pizzeria == other.Pizzeria &&
          Customer == other.Customer &&
          Note == other.Note &&
          Base.SequenceEqual(other.Base) &&
          Pantry.SequenceEqual(other.Pantry) &&
          Questions.SequenceEqual(other.Questions) &&
          TicketIndex == other.TicketIndex));

    public override int GetHashCode() =>
        HashCode.Combine(Version, Pizzeria, Customer, Note, Base.Count, Pantry.Count, Questions.Count, TicketIndex);
}

/* ------------------------------------------------------------------ */
/* State                                                               */
/* ------------------------------------------------------------------ */

/// <summary>
/// Base: laying sauce and cheese. Quiz: answering. Ready: waiting for the
/// oven. Baking: the oven call is in flight. Baked: the server has replied
/// with a verdict.
/// </summary>
public enum Phase
{
    Base,
    Quiz,
    Ready,
    Baking,
    Baked,
}

public enum LayerSource
{
    Base,
    Answer,
}

public sealed record PlacedLayer
{
    public required IngredientId Ingredient { get; init; }
    /// <summary>0-based order of placement, used by the view to stack layers.</summary>
    public required int Position { get; init; }
    public required LayerSource Source { get; init; }
}

/// <summary>What the player picked. Deliberately does not say whether it was right.</summary>
public sealed record ChosenAnswer
{
    public required QuestionId Question { get; init; }
    public required IngredientId Chosen { get; init; }
}

public sealed record Mistake
{
    public required QuestionId Question { get; init; }
    public required string Prompt { get; init; }
    public required IngredientId Chosen { get; init; }
    public required IngredientId Wanted { get; init; }
}

public sealed record Verdict
{
    /// <summary>True only when the score reaches the pass mark: every question right.</summary>
    public required bool Passed { get; init; }
    public required int CorrectCount { get; init; }
    public required int Total { get; init; }
    /// <summary>Five points for each right answer, nothing for a wrong one.</summary>
    public required int Score { get; init; }
    public required int PassMark { get; init; }
    /// <summary>Empty when the pizza passed.</summary>
    public required IReadOnlyList<Mistake> Mistakes { get; init; }
    public required string Headline { get; init; }

    // Mistakes is a list, which defeats the record-generated Equals (List<T>
    // compares by reference), so it is compared element-by-element here.
    public bool Equals(Verdict? other) =>
        other is not null &&
        (ReferenceEquals(this, other) ||
         (Passed == other.Passed &&
          CorrectCount == other.CorrectCount &&
          Total == other.Total &&
          Score == other.Score &&
          PassMark == other.PassMark &&
          Mistakes.SequenceEqual(other.Mistakes) &&
          Headline == other.Headline));

    public override int GetHashCode() =>
        HashCode.Combine(Passed, CorrectCount, Total, Score, PassMark, Mistakes.Count, Headline);
}

/// <summary>
/// The one hint spent this run, as confirmed by the server. Names the
/// question it was spent on, so a later question never shows an answer it
/// was not spent on.
/// </summary>
public sealed record HintRecord
{
    public required QuestionId Question { get; init; }
    public required IngredientId Ingredient { get; init; }
}

public sealed record GameState
{
    public required Phase Phase { get; init; }
    public required IReadOnlyList<PlacedLayer> Layers { get; init; }
    /// <summary>The question now being asked. Equals Questions.Count once all are done.</summary>
    public required int QuestionIndex { get; init; }
    public required IReadOnlyList<ChosenAnswer> Answers { get; init; }
    /// <summary>Increments once per accepted action. Never moves on a rejection.</summary>
    public required int Sequence { get; init; }
    /// <summary>Null until the server has replied to a bake with a verdict.</summary>
    public Verdict? Verdict { get; init; }
    /// <summary>Null until the one hint for this run has been confirmed by the server.</summary>
    public HintRecord? Hint { get; init; }
    /// <summary>The question a hint request is in flight for, or null if none is pending.</summary>
    public QuestionId? HintPending { get; init; }

    // Layers/Answers are lists, which defeat the record-generated Equals
    // (List<T> compares by reference), so they are compared element-by-element here.
    public bool Equals(GameState? other) =>
        other is not null &&
        (ReferenceEquals(this, other) ||
         (Phase == other.Phase &&
          Layers.SequenceEqual(other.Layers) &&
          QuestionIndex == other.QuestionIndex &&
          Answers.SequenceEqual(other.Answers) &&
          Sequence == other.Sequence &&
          Equals(Verdict, other.Verdict) &&
          Equals(Hint, other.Hint) &&
          Nullable.Equals(HintPending, other.HintPending)));

    public override int GetHashCode() =>
        HashCode.Combine(Phase, Layers.Count, QuestionIndex, Answers.Count, Sequence, Verdict, Hint, HintPending);
}

/* ------------------------------------------------------------------ */
/* Actions                                                             */
/* ------------------------------------------------------------------ */

public abstract record GameAction
{
    private GameAction() { }

    /// <summary>Lay a base ingredient by hand. Only legal during the base phase.</summary>
    public sealed record Place(IngredientId Ingredient) : GameAction;

    /// <summary>Answer the question on the table. The id guards against a stale click.</summary>
    public sealed record Answer(QuestionId Question, IngredientId Option) : GameAction;

    /// <summary>Ask the server for the answer to the question on the table. Once per run.</summary>
    public sealed record RequestHint(QuestionId Question) : GameAction;

    /// <summary>
    /// Applies the server's reply to a hint request. A null ingredient means
    /// the request failed or came back invalid: the deterministic fallback
    /// is simply no hint, never a guess, and the one use is not spent.
    /// </summary>
    public sealed record HintResolved(QuestionId Question, IngredientId? Ingredient) : GameAction;

    /// <summary>Send it to the oven now, finished or not. The server does the scoring.</summary>
    public sealed record Bake : GameAction;

    /// <summary>The oven replied with a verdict.</summary>
    public sealed record VerdictReceived(Verdict Verdict) : GameAction;

    /// <summary>
    /// The bake request failed. The deterministic fallback is to hand the
    /// order back, unscored and still complete, so baking can simply be
    /// tried again.
    /// </summary>
    public sealed record BakeFailed : GameAction;
}

/* ------------------------------------------------------------------ */
/* Result envelope                                                     */
/* ------------------------------------------------------------------ */

public enum RejectReason
{
    UnknownIngredient,
    SauceMustBeFirst,
    CheeseMustFollowSauce,
    BaseAlreadyLaid,
    QuizNotStarted,
    StaleQuestion,
    NotAnOption,
    HintAlreadyUsed,
    HintAlreadyPending,
    HintNotPending,
    NothingToBake,
    OrderNotFinished,
    OvenBusy,
    NotBaking,
    AlreadyComplete,
}

/// <summary>
/// What an accepted action did. None of these say whether an answer was
/// right: that is the point of the game.
/// </summary>
public enum AcceptEffect
{
    BaseLaid,
    Answered,
    HintRequested,
    HintConfirmed,
    HintUnavailable,
    Ready,
    Baking,
    Baked,
    BakeRetry,
}

public enum EvaluateStatus
{
    Accepted,
    Rejected,
}

/// <summary>
/// Every evaluation returns a state. A rejected action returns the state it
/// was given, unchanged and reference-identical.
/// </summary>
public sealed record EvaluateResult
{
    public required EvaluateStatus Status { get; init; }
    public required GameState State { get; init; }
    public AcceptEffect? Effect { get; init; }
    public RejectReason? Reason { get; init; }
    public required string Message { get; init; }

    public static EvaluateResult Accepted(GameState state, AcceptEffect effect, string message) =>
        new() { Status = EvaluateStatus.Accepted, State = state, Effect = effect, Message = message };

    public static EvaluateResult Rejected(GameState state, RejectReason reason, string message) =>
        new() { Status = EvaluateStatus.Rejected, State = state, Reason = reason, Message = message };
}

/* ------------------------------------------------------------------ */
/* Config/state helpers                                                */
/* ------------------------------------------------------------------ */

public static class GameConfigOps
{
    /// <summary>Total layers on a finished pizza: the base, plus one per question.</summary>
    public static int TotalLayers(GameConfig config) => config.Base.Count + config.Questions.Count;

    public static Ingredient? IngredientOf(GameConfig config, IngredientId id) =>
        config.Pantry.FirstOrDefault(ingredient => ingredient.Id == id);

    public static string LabelOf(GameConfig config, IngredientId id) =>
        IngredientOf(config, id)?.Label ?? id.Value;

    /// <summary>The question now on the table, or null outside the quiz.</summary>
    public static Question? CurrentQuestion(GameConfig config, GameState state) =>
        state.Phase == Phase.Quiz && state.QuestionIndex < config.Questions.Count
            ? config.Questions[state.QuestionIndex]
            : null;

    /// <summary>
    /// Properties that must hold for every state the rules ever return.
    /// The tests assert this, and the app asserts it after every dispatch.
    /// </summary>
    public static IReadOnlyList<string> CheckInvariants(GameConfig config, GameState state)
    {
        var broken = new List<string>();
        var baseCount = config.Base.Count;
        var baseLayers = state.Layers.Count(layer => layer.Source == LayerSource.Base);
        var answerLayers = state.Layers.Count(layer => layer.Source == LayerSource.Answer);

        if (baseLayers + answerLayers != state.Layers.Count)
        {
            broken.Add("every layer is either a base ingredient or an answer");
        }
        if (answerLayers != state.Answers.Count)
        {
            broken.Add("one layer goes on per answer");
        }
        if (baseLayers > baseCount)
        {
            broken.Add("the base cannot take more than it holds");
        }
        if (state.Phase == Phase.Base && baseLayers >= baseCount)
        {
            broken.Add("the base phase ends as soon as the base is complete");
        }
        if (state.Phase != Phase.Base && baseLayers < baseCount)
        {
            broken.Add("the quiz cannot start before the base is laid");
        }
        if (state.Phase == Phase.Base && state.Answers.Count > 0)
        {
            broken.Add("nothing can be answered before the base is laid");
        }
        if ((state.Phase == Phase.Ready || state.Phase == Phase.Baking) && state.Answers.Count != config.Questions.Count)
        {
            broken.Add("the oven only waits once every question is answered");
        }
        if (state.Answers.Count > config.Questions.Count)
        {
            broken.Add("there cannot be more answers than questions");
        }
        if (state.QuestionIndex != state.Answers.Count)
        {
            broken.Add("the question on the table is the next unanswered one");
        }
        if (state.Phase == Phase.Quiz && state.QuestionIndex >= config.Questions.Count)
        {
            broken.Add("answering every question ends the quiz");
        }
        if (state.Phase != Phase.Baked && state.Verdict is not null)
        {
            broken.Add("only a baked pizza has a verdict");
        }
        if (state.Phase == Phase.Baked && state.Verdict is null)
        {
            broken.Add("a baked pizza always has a verdict");
        }

        var positions = state.Layers.Select(layer => layer.Position).ToList();
        if (positions.Where((position, index) => position != index).Any())
        {
            broken.Add("layer positions are contiguous from zero");
        }

        var questions = state.Answers.Select(answer => answer.Question).ToList();
        if (questions.Distinct().Count() != questions.Count)
        {
            broken.Add("a question may only be answered once");
        }

        if (state.Hint is not null)
        {
            var asked = config.Questions.Any(question => question.Id == state.Hint.Question);
            if (!asked)
            {
                broken.Add("the hint names a question that was actually asked");
            }
        }
        if (state.HintPending is not null && state.Hint is not null)
        {
            broken.Add("a confirmed hint is not still pending");
        }

        return broken;
    }
}
