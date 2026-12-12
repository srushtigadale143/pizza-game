/*
 * GameEngine.cs - the whole game, as one pure function.
 *
 * Ported 1:1 from the TypeScript src/rules.ts. No HTTP, no database, no
 * clock, no randomness. Given the same config, state and action, Evaluate
 * always returns the same result.
 *
 * Nothing here tells the player whether an answer was right, and nothing
 * here knows a single answer: the API layer's hint/bake services are the
 * only places that do. A hint or a bake is a two-step conversation - a
 * synchronous request, validated and recorded here, and a later action
 * that applies whatever the server (or a deterministic fallback, if it
 * failed) replied with.
 */

using static PizzaGame.Core.GameConfigOps;

namespace PizzaGame.Core;

public static class GameEngine
{
    public static GameState InitialState(GameConfig config) => new()
    {
        Phase = config.Base.Count == 0 ? Phase.Quiz : Phase.Base,
        Layers = Array.Empty<PlacedLayer>(),
        QuestionIndex = 0,
        Answers = Array.Empty<ChosenAnswer>(),
        Sequence = 0,
        Verdict = null,
        Hint = null,
        HintPending = null,
    };

    public static EvaluateResult Evaluate(GameConfig config, GameState state, GameAction action)
    {
        if (state.Phase == Phase.Baked)
        {
            return Reject(state, RejectReason.AlreadyComplete);
        }

        // While the oven call is in flight, only its own resolution may move
        // things on: nothing can be placed, answered or hinted on top of it.
        if (state.Phase == Phase.Baking &&
            action is not GameAction.VerdictReceived &&
            action is not GameAction.BakeFailed)
        {
            return Reject(state, RejectReason.OvenBusy);
        }

        return action switch
        {
            GameAction.Place a => Place(config, state, a.Ingredient),
            GameAction.Answer a => AnswerQuestion(config, state, a.Question, a.Option),
            GameAction.RequestHint a => RequestHint(config, state, a.Question),
            GameAction.HintResolved a => HintResolved(config, state, a.Question, a.Ingredient),
            GameAction.Bake => Bake(config, state),
            GameAction.VerdictReceived a => VerdictReceived(state, a.Verdict),
            GameAction.BakeFailed => BakeFailed(state),
            _ => throw new ArgumentOutOfRangeException(nameof(action), action, "unknown action"),
        };
    }

    /* ------------------------------------------------------------------ */
    /* Place - laying the base by hand                                     */
    /* ------------------------------------------------------------------ */

    private static EvaluateResult Place(GameConfig config, GameState state, IngredientId id)
    {
        if (state.Phase != Phase.Base)
        {
            return Reject(state, RejectReason.BaseAlreadyLaid);
        }

        if (IngredientOf(config, id) is null)
        {
            return Reject(state, RejectReason.UnknownIngredient);
        }

        if (state.Layers.Count >= config.Base.Count)
        {
            return Reject(state, RejectReason.BaseAlreadyLaid);
        }
        var expected = config.Base[state.Layers.Count];

        if (!id.Equals(expected))
        {
            return Reject(
                state,
                IngredientOf(config, expected)?.Kind == IngredientKind.Cheese
                    ? RejectReason.CheeseMustFollowSauce
                    : RejectReason.SauceMustBeFirst);
        }

        var layers = AppendLayer(state.Layers, id, LayerSource.Base);
        var baseComplete = layers.Count == config.Base.Count;

        var next = state with
        {
            Phase = baseComplete ? Phase.Quiz : Phase.Base,
            Layers = layers,
            Sequence = state.Sequence + 1,
        };

        var message = baseComplete
            ? $"{LabelOf(config, id)} on. The base is ready - here comes the first question."
            : BuildNextLayerMessage(config, layers, id);

        return EvaluateResult.Accepted(next, AcceptEffect.BaseLaid, message);
    }

    private static string BuildNextLayerMessage(GameConfig config, IReadOnlyList<PlacedLayer> layers, IngredientId id)
    {
        var remainingIndex = layers.Count;
        var remaining = remainingIndex < config.Base.Count ? config.Base[remainingIndex] : (IngredientId?)null;
        var next = remaining is null ? "next layer" : LabelOf(config, remaining.Value).ToLowerInvariant();
        return $"{LabelOf(config, id)} on. Now the {next}.";
    }

    /* ------------------------------------------------------------------ */
    /* Answer - the quiz                                                   */
    /* ------------------------------------------------------------------ */

    private static EvaluateResult AnswerQuestion(
        GameConfig config,
        GameState state,
        QuestionId question,
        IngredientId option)
    {
        if (state.Phase != Phase.Quiz)
        {
            return Reject(state, RejectReason.QuizNotStarted);
        }

        if (state.QuestionIndex >= config.Questions.Count)
        {
            return Reject(state, RejectReason.AlreadyComplete);
        }
        var asked = config.Questions[state.QuestionIndex];

        // Guards against a click landing on a question that has already moved on.
        if (!asked.Id.Equals(question))
        {
            return Reject(state, RejectReason.StaleQuestion);
        }

        if (!asked.Options.Contains(option))
        {
            return Reject(state, RejectReason.NotAnOption);
        }

        var chosen = new ChosenAnswer { Question = asked.Id, Chosen = option };
        var answers = state.Answers.Append(chosen).ToList();
        var layers = AppendLayer(state.Layers, option, LayerSource.Answer);
        var allAnswered = answers.Count == config.Questions.Count;

        var next = state with
        {
            Phase = allAnswered ? Phase.Ready : Phase.Quiz,
            Layers = layers,
            QuestionIndex = answers.Count,
            Answers = answers,
            Sequence = state.Sequence + 1,
        };

        var effect = allAnswered ? AcceptEffect.Ready : AcceptEffect.Answered;
        var message = allAnswered
            ? $"{LabelOf(config, option)} goes on. That is the whole order - send it to the oven when you are ready."
            : $"{LabelOf(config, option)} goes on. Question {answers.Count + 1} of {config.Questions.Count}.";

        return EvaluateResult.Accepted(next, effect, message);
    }

    /* ------------------------------------------------------------------ */
    /* Hint - a round trip to the server, spent at most once a run         */
    /* ------------------------------------------------------------------ */

    /// <summary>
    /// Opens a hint request for the question on the table. Does not reveal
    /// anything by itself: it only marks one request in flight, so the API
    /// layer knows to go ask the hint adapter, and a second click cannot
    /// start a second one.
    /// </summary>
    private static EvaluateResult RequestHint(GameConfig config, GameState state, QuestionId question)
    {
        if (state.Phase != Phase.Quiz)
        {
            return Reject(state, RejectReason.QuizNotStarted);
        }

        if (state.Hint is not null)
        {
            return Reject(state, RejectReason.HintAlreadyUsed);
        }

        if (state.HintPending is not null)
        {
            return Reject(state, RejectReason.HintAlreadyPending);
        }

        if (state.QuestionIndex >= config.Questions.Count)
        {
            return Reject(state, RejectReason.StaleQuestion);
        }
        var asked = config.Questions[state.QuestionIndex];
        if (!asked.Id.Equals(question))
        {
            return Reject(state, RejectReason.StaleQuestion);
        }

        var next = state with
        {
            HintPending = asked.Id,
            Sequence = state.Sequence + 1,
        };

        return EvaluateResult.Accepted(next, AcceptEffect.HintRequested, "Asking the kitchen for a hint…");
    }

    /// <summary>
    /// Applies the server's reply to the one hint request in flight. A
    /// response that names something other than one of that question's
    /// four options is not a hint at all: it is treated exactly like a
    /// failed request, and nothing is spent, so the player can simply ask
    /// again.
    /// </summary>
    private static EvaluateResult HintResolved(
        GameConfig config,
        GameState state,
        QuestionId question,
        IngredientId? ingredient)
    {
        if (state.HintPending is null || !state.HintPending.Value.Equals(question))
        {
            return Reject(state, RejectReason.HintNotPending);
        }

        var asked = config.Questions.FirstOrDefault(candidate => candidate.Id.Equals(question));
        var legal = ingredient is not null && asked is not null && asked.Options.Contains(ingredient.Value);

        if (!legal)
        {
            var fallback = state with { HintPending = null, Sequence = state.Sequence + 1 };
            return EvaluateResult.Accepted(
                fallback,
                AcceptEffect.HintUnavailable,
                "No hint came through. Nothing was spent - ask again anytime.");
        }

        var next = state with
        {
            HintPending = null,
            Hint = new HintRecord { Question = question, Ingredient = ingredient!.Value },
            Sequence = state.Sequence + 1,
        };

        return EvaluateResult.Accepted(
            next,
            AcceptEffect.HintConfirmed,
            $"Hint confirmed: the customer means {LabelOf(config, ingredient!.Value)}.");
    }

    /* ------------------------------------------------------------------ */
    /* Bake - a round trip to the server, which does the actual scoring    */
    /* ------------------------------------------------------------------ */

    /// <summary>
    /// The oven only accepts a finished order. The view disables the button
    /// to match, but this is the rule that actually holds the line.
    /// Accepting it does not score anything: it only sends the order, and
    /// waits.
    /// </summary>
    private static EvaluateResult Bake(GameConfig config, GameState state)
    {
        if (state.Layers.Count == 0)
        {
            return Reject(state, RejectReason.NothingToBake);
        }

        if (state.Answers.Count < config.Questions.Count)
        {
            return Reject(state, RejectReason.OrderNotFinished);
        }

        var next = state with
        {
            Phase = Phase.Baking,
            Sequence = state.Sequence + 1,
        };

        return EvaluateResult.Accepted(next, AcceptEffect.Baking, "Into the oven it goes. Waiting to hear how it scored.");
    }

    /// <summary>The server scored the order.</summary>
    private static EvaluateResult VerdictReceived(GameState state, Verdict verdict)
    {
        if (state.Phase != Phase.Baking)
        {
            return Reject(state, RejectReason.NotBaking);
        }

        var next = state with
        {
            Phase = Phase.Baked,
            Verdict = verdict,
            Sequence = state.Sequence + 1,
        };

        return EvaluateResult.Accepted(next, AcceptEffect.Baked, "Out of the oven.");
    }

    /// <summary>
    /// The server could not be reached, or answered with a failure. The
    /// deterministic fallback is to hand the order straight back: still
    /// complete, still unscored, and bakeable again whenever the oven is
    /// back.
    /// </summary>
    private static EvaluateResult BakeFailed(GameState state)
    {
        if (state.Phase != Phase.Baking)
        {
            return Reject(state, RejectReason.NotBaking);
        }

        var next = state with
        {
            Phase = Phase.Ready,
            Sequence = state.Sequence + 1,
        };

        return EvaluateResult.Accepted(
            next,
            AcceptEffect.BakeRetry,
            "The oven did not answer. The order is still complete - try baking again.");
    }

    /* ------------------------------------------------------------------ */
    /* Helpers                                                             */
    /* ------------------------------------------------------------------ */

    private static IReadOnlyList<PlacedLayer> AppendLayer(
        IReadOnlyList<PlacedLayer> layers,
        IngredientId ingredient,
        LayerSource source)
    {
        var next = new List<PlacedLayer>(layers)
        {
            new() { Ingredient = ingredient, Position = layers.Count, Source = source },
        };
        return next;
    }

    /// <summary>A rejected action hands back the exact state object it was given.</summary>
    private static EvaluateResult Reject(GameState state, RejectReason reason) =>
        EvaluateResult.Rejected(state, reason, RejectionMessages[reason]);

    public static readonly IReadOnlyDictionary<RejectReason, string> RejectionMessages =
        new Dictionary<RejectReason, string>
        {
            [RejectReason.UnknownIngredient] = "That is not in the pantry.",
            [RejectReason.SauceMustBeFirst] = "The sauce has to go down before anything else.",
            [RejectReason.CheeseMustFollowSauce] = "The cheese goes on next, before any question.",
            [RejectReason.BaseAlreadyLaid] = "The base is done. Listen to the customer now.",
            [RejectReason.QuizNotStarted] = "Finish the base before answering anything.",
            [RejectReason.StaleQuestion] = "The customer has moved on to the next question.",
            [RejectReason.NotAnOption] = "That was not one of the four.",
            [RejectReason.HintAlreadyUsed] = "You already spent your one hint this shift.",
            [RejectReason.HintAlreadyPending] = "Still waiting on the last hint request.",
            [RejectReason.HintNotPending] = "That hint was not asked for.",
            [RejectReason.NothingToBake] = "There is nothing on the base yet.",
            [RejectReason.OrderNotFinished] = "The customer has not finished ordering yet.",
            [RejectReason.OvenBusy] = "The order is already in the oven. Wait for it.",
            [RejectReason.NotBaking] = "Nothing is in the oven right now.",
            [RejectReason.AlreadyComplete] = "This pizza is baked. Start a new order to make another.",
        };
}
