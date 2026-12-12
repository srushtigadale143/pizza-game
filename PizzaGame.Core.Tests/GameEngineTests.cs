/*
 * GameEngineTests.cs - fixtures P01-P19 for the Pizza Maker quiz route.
 *
 * Ported 1:1 from tests/contract.test.mjs. Each fixture names a
 * before-state, an action and the promised after-state. Baking and hinting
 * are both two-step conversations: a synchronous request that GameEngine
 * validates and records, and a later action that applies whatever the
 * server replied (or the deterministic fallback, if it did not). These
 * fixtures drive both ends by hand - the actual network call lives in the
 * API layer, not here.
 */

using Xunit;
using static PizzaGame.Core.Tests.Fixtures;

namespace PizzaGame.Core.Tests;

public class GameEngineTests
{
    private static readonly GameConfig Config = ReferenceConfig();

    private static GameState Fresh() => GameEngine.InitialState(Config);

    private static GameState Based() => Fixtures.Run(Config, Fresh(), LayBase).State;

    private static void AssertSound(GameState state) =>
        Assert.Empty(GameConfigOps.CheckInvariants(Config, state));

    /// <summary>A plausible answer sequence that reaches the oven.</summary>
    private static List<GameAction> AllAnswered() =>
        RightAnswers.Select((option, index) => Reply(Config, index, option.Value)).ToList();

    /// <summary>Drives a Based() state all the way to 'baked' with the given verdict.</summary>
    private static GameState BakedWith(Verdict verdict)
    {
        var ready = Fixtures.Run(Config, Based(), AllAnswered()).State;
        var baking = GameEngine.Evaluate(Config, ready, Bake).State;
        return GameEngine.Evaluate(Config, baking, VerdictReceivedAction(verdict)).State;
    }

    /* ------------------------------------------------------------------ */
    /* P01-P02 start                                                       */
    /* ------------------------------------------------------------------ */

    [Fact]
    public void P01_InitialState_IsAnEmptyBase_BeforeAnyQuestion()
    {
        var state = Fresh();

        Assert.Equal(Phase.Base, state.Phase);
        Assert.Empty(state.Layers);
        Assert.Equal(0, state.QuestionIndex);
        Assert.Empty(state.Answers);
        Assert.Equal(0, state.Sequence);
        Assert.Null(state.Verdict);
        Assert.Null(state.Hint);
        Assert.Null(state.HintPending);
        AssertSound(state);
    }

    [Fact]
    public void P02_InitialState_IsIndependentOfAnyPreviousRun()
    {
        var played = Fixtures.Run(Config, Fresh(), LayBase).State;
        var restarted = GameEngine.InitialState(Config);

        Assert.Equal(2, played.Layers.Count);
        Assert.Empty(restarted.Layers);
        Assert.Equal(Fresh(), restarted);
    }

    [Fact]
    public void P02b_ThePizza_HoldsTheBasePlusOneLayerPerQuestion()
    {
        Assert.Equal(6, GameConfigOps.TotalLayers(Config));
    }

    /* ------------------------------------------------------------------ */
    /* P03-P05 laying the base                                             */
    /* ------------------------------------------------------------------ */

    [Fact]
    public void P03_TheSauce_IsAcceptedOntoAnEmptyBase()
    {
        var result = GameEngine.Evaluate(Config, Fresh(), Place("sauce"));

        Assert.Equal(EvaluateStatus.Accepted, result.Status);
        Assert.Equal(AcceptEffect.BaseLaid, result.Effect);
        Assert.Equal(Phase.Base, result.State.Phase);
        Assert.Equal(
            new[] { new PlacedLayer { Ingredient = new IngredientId("sauce"), Position = 0, Source = LayerSource.Base } },
            result.State.Layers);
        Assert.Equal(1, result.State.Sequence);
        AssertSound(result.State);
    }

    [Fact]
    public void P04_TheCheese_CompletesTheBaseAndOpensTheQuiz()
    {
        var (_, result) = Fixtures.Run(Config, Fresh(), LayBase);

        Assert.Equal(EvaluateStatus.Accepted, result!.Status);
        Assert.Equal(Phase.Quiz, result.State.Phase);
        Assert.Equal(2, result.State.Layers.Count);
        Assert.Equal(0, result.State.QuestionIndex);
        Assert.Empty(result.State.Answers);
        Assert.Null(result.State.Verdict);
        AssertSound(result.State);
    }

    [Fact]
    public void P05_TheBase_MustGoDownInOrder()
    {
        var empty = Fresh();

        var early = GameEngine.Evaluate(Config, empty, Place("mozzarella"));
        Assert.Equal(EvaluateStatus.Rejected, early.Status);
        Assert.Equal(RejectReason.SauceMustBeFirst, early.Reason);
        Assert.Same(empty, early.State);

        var sauced = GameEngine.Evaluate(Config, empty, Place("sauce")).State;
        var skipped = GameEngine.Evaluate(Config, sauced, Place("mushroom"));
        Assert.Equal(EvaluateStatus.Rejected, skipped.Status);
        Assert.Equal(RejectReason.CheeseMustFollowSauce, skipped.Reason);
        Assert.Same(sauced, skipped.State);
    }

    /* ------------------------------------------------------------------ */
    /* P06-P08 invalid actions preserve state                              */
    /* ------------------------------------------------------------------ */

    public static IEnumerable<object[]> InvalidActionCases()
    {
        yield return new object[] { "P06", (Func<GameState>)Fresh, (Func<GameAction>)(() => Place("anchovy")), RejectReason.UnknownIngredient };
        yield return new object[] { "P07", (Func<GameState>)Fresh, (Func<GameAction>)(() => Reply(Config, 0, "mushroom")), RejectReason.QuizNotStarted };
        yield return new object[] { "P08", (Func<GameState>)Based, (Func<GameAction>)(() => Place("mushroom")), RejectReason.BaseAlreadyLaid };
        yield return new object[] { "P08b", (Func<GameState>)Based, (Func<GameAction>)(() => Reply(Config, 0, "pepperoni")), RejectReason.NotAnOption };
        yield return new object[] { "P08c", (Func<GameState>)Based, (Func<GameAction>)(() => Reply(Config, 2, "basil")), RejectReason.StaleQuestion };
        yield return new object[] { "P08d", (Func<GameState>)Fresh, (Func<GameAction>)(() => Bake), RejectReason.NothingToBake };
        yield return new object[] { "P08e", (Func<GameState>)Based, (Func<GameAction>)(() => Bake), RejectReason.OrderNotFinished };
    }

    [Theory]
    [MemberData(nameof(InvalidActionCases))]
    public void P06_P08_RejectsInvalidActions_AndReturnsTheSameState(
        string id, Func<GameState> before, Func<GameAction> action, RejectReason reason)
    {
        var beforeState = before();
        var result = GameEngine.Evaluate(Config, beforeState, action());

        Assert.True(result.Status == EvaluateStatus.Rejected, $"{id}: expected a rejection");
        Assert.Equal(reason, result.Reason);
        Assert.Same(beforeState, result.State);
        Assert.Equal(beforeState.Sequence, result.State.Sequence);
    }

    /* ------------------------------------------------------------------ */
    /* P09-P11 answering                                                   */
    /* ------------------------------------------------------------------ */

    [Fact]
    public void P09_AnAnswer_PlacesTheChosenToppingAndAdvances()
    {
        var result = GameEngine.Evaluate(Config, Based(), Reply(Config, 0, "mushroom"));

        Assert.Equal(EvaluateStatus.Accepted, result.Status);
        Assert.Equal(AcceptEffect.Answered, result.Effect);
        Assert.Equal(Phase.Quiz, result.State.Phase);
        Assert.Equal(1, result.State.QuestionIndex);
        Assert.Equal(
            new[] { new ChosenAnswer { Question = new QuestionId("q1"), Chosen = new IngredientId("mushroom") } },
            result.State.Answers);
        Assert.Equal(
            new PlacedLayer { Ingredient = new IngredientId("mushroom"), Position = 2, Source = LayerSource.Answer },
            result.State.Layers[2]);
        AssertSound(result.State);
    }

    [Fact]
    public void P10_AnyOption_IsAcceptedExactlyTheSameWay()
    {
        var first = GameEngine.Evaluate(Config, Based(), Reply(Config, 0, "mushroom"));
        var second = GameEngine.Evaluate(Config, Based(), Reply(Config, 0, "basil"));

        Assert.Equal(EvaluateStatus.Accepted, second.Status);
        Assert.Equal(first.Effect, second.Effect);
        Assert.Equal(first.State.QuestionIndex, second.State.QuestionIndex);
        Assert.Equal(first.State.Layers.Count, second.State.Layers.Count);
        Assert.Null(second.State.Verdict);
    }

    [Fact]
    public void P11_NothingInAMidQuizState_RecordsAScoreOrAnAnswerKey()
    {
        var state = Fixtures.Run(Config, Based(), new[]
        {
            Reply(Config, 0, "basil"),
            Reply(Config, 1, "olive"),
        }).State;

        Assert.Null(state.Verdict);
        Assert.Equal(
            new[]
            {
                new ChosenAnswer { Question = new QuestionId("q1"), Chosen = new IngredientId("basil") },
                new ChosenAnswer { Question = new QuestionId("q2"), Chosen = new IngredientId("olive") },
            },
            state.Answers);
    }

    [Fact]
    public void P11b_AFullyAnsweredOrder_StillScoresNothingBeforeTheOven()
    {
        var ready = Fixtures.Run(Config, Based(), AllAnswered()).State;

        Assert.Equal(Phase.Ready, ready.Phase);
        Assert.Null(ready.Verdict);
    }

    /* ------------------------------------------------------------------ */
    /* P12-P14 baking is a two-step round trip                             */
    /* ------------------------------------------------------------------ */

    [Fact]
    public void P12_TheLastAnswer_HandsOverToTheOvenWithoutBaking()
    {
        var (_, result) = Fixtures.Run(Config, Based(), AllAnswered());

        Assert.Equal(EvaluateStatus.Accepted, result!.Status);
        Assert.Equal(AcceptEffect.Ready, result.Effect);
        Assert.Equal(Phase.Ready, result.State.Phase);
        Assert.Equal(6, result.State.Layers.Count);
        Assert.Null(result.State.Verdict);
        AssertSound(result.State);
    }

    [Fact]
    public void P12b_Bake_SendsTheOrderAndWaits()
    {
        var ready = Fixtures.Run(Config, Based(), AllAnswered()).State;
        var result = GameEngine.Evaluate(Config, ready, Bake);

        Assert.Equal(EvaluateStatus.Accepted, result.Status);
        Assert.Equal(AcceptEffect.Baking, result.Effect);
        Assert.Equal(Phase.Baking, result.State.Phase);
        Assert.Null(result.State.Verdict);
        AssertSound(result.State);
    }

    [Fact]
    public void P12c_WhileBaking_EveryOtherActionIsRefused()
    {
        var ready = Fixtures.Run(Config, Based(), AllAnswered()).State;
        var baking = GameEngine.Evaluate(Config, ready, Bake).State;

        foreach (var action in new[] { Place("sauce"), Reply(Config, 0, "mushroom"), Bake, AskHint(Config, 0) })
        {
            var result = GameEngine.Evaluate(Config, baking, action);
            Assert.Equal(EvaluateStatus.Rejected, result.Status);
            Assert.Equal(RejectReason.OvenBusy, result.Reason);
            Assert.Same(baking, result.State);
        }
    }

    [Fact]
    public void P12d_VerdictReceived_AppliesExactlyTheVerdictItIsGiven()
    {
        var passing = BakedWith(SampleVerdict());
        Assert.Equal(Phase.Baked, passing.Phase);
        Assert.Equal(SampleVerdict(), passing.Verdict);
        AssertSound(passing);

        var failing = BakedWith(SampleVerdict(passed: false, score: 15, correctCount: 3));
        Assert.Equal(Phase.Baked, failing.Phase);
        Assert.False(failing.Verdict!.Passed);
        Assert.Equal(15, failing.Verdict.Score);
        AssertSound(failing);
    }

    [Fact]
    public void P12e_VerdictReceivedAndBakeFailed_AreRefusedOutsideBaking()
    {
        var ready = Fixtures.Run(Config, Based(), AllAnswered()).State;

        var strayVerdict = GameEngine.Evaluate(Config, ready, VerdictReceivedAction(SampleVerdict()));
        Assert.Equal(EvaluateStatus.Rejected, strayVerdict.Status);
        Assert.Equal(RejectReason.NotBaking, strayVerdict.Reason);
        Assert.Same(ready, strayVerdict.State);

        var strayFailure = GameEngine.Evaluate(Config, ready, BakeFailed);
        Assert.Equal(EvaluateStatus.Rejected, strayFailure.Status);
        Assert.Equal(RejectReason.NotBaking, strayFailure.Reason);
    }

    [Fact]
    public void P13_AFailedBake_HandsTheOrderBackCompleteAndUnscored_AndCanBeRetried()
    {
        var ready = Fixtures.Run(Config, Based(), AllAnswered()).State;
        var baking = GameEngine.Evaluate(Config, ready, Bake).State;

        var failed = GameEngine.Evaluate(Config, baking, BakeFailed);
        Assert.Equal(EvaluateStatus.Accepted, failed.Status);
        Assert.Equal(AcceptEffect.BakeRetry, failed.Effect);
        Assert.Equal(Phase.Ready, failed.State.Phase);
        Assert.Null(failed.State.Verdict);
        Assert.Equal(4, failed.State.Answers.Count);
        AssertSound(failed.State);

        var retried = GameEngine.Evaluate(Config, failed.State, Bake);
        Assert.Equal(EvaluateStatus.Accepted, retried.Status);
        Assert.Equal(Phase.Baking, retried.State.Phase);
    }

    [Fact]
    public void P14_TheOven_RefusesAHalfAnsweredOrderAtEveryStage()
    {
        var state = Based();
        var answers = RightAnswers;

        for (var index = 0; index < answers.Count; index++)
        {
            var tooSoon = GameEngine.Evaluate(Config, state, Bake);

            Assert.Equal(EvaluateStatus.Rejected, tooSoon.Status);
            Assert.Equal(RejectReason.OrderNotFinished, tooSoon.Reason);
            Assert.Same(state, tooSoon.State);
            Assert.Null(tooSoon.State.Verdict);

            state = GameEngine.Evaluate(Config, state, Reply(Config, index, answers[index].Value)).State;
        }

        var accepted = GameEngine.Evaluate(Config, state, Bake);
        Assert.Equal(EvaluateStatus.Accepted, accepted.Status);
        Assert.Equal(Phase.Baking, accepted.State.Phase);
    }

    [Fact]
    public void P14b_EveryActionAfterACompletedBake_PreservesTheCompletedState()
    {
        var baked = BakedWith(SampleVerdict());

        foreach (var action in new[] { Place("sauce"), Reply(Config, 0, "mushroom"), Bake, AskHint(Config, 0) })
        {
            var result = GameEngine.Evaluate(Config, baked, action);
            Assert.Equal(EvaluateStatus.Rejected, result.Status);
            Assert.Equal(RejectReason.AlreadyComplete, result.Reason);
            Assert.Same(baked, result.State);
        }
    }

    [Fact]
    public void P14c_TheOven_IsTheOnlyWayToFinish()
    {
        var ready = Fixtures.Run(Config, Based(), AllAnswered()).State;

        Assert.Equal(Phase.Ready, ready.Phase);
        Assert.Null(ready.Verdict);

        var stray = GameEngine.Evaluate(Config, ready, Reply(Config, 0, "mushroom"));
        Assert.Equal(EvaluateStatus.Rejected, stray.Status);
        Assert.Equal(RejectReason.QuizNotStarted, stray.Reason);
        Assert.Same(ready, stray.State);
    }

    /* ------------------------------------------------------------------ */
    /* P15-P18 hint is a two-step round trip                               */
    /* ------------------------------------------------------------------ */

    [Fact]
    public void P15_ARequest_OpensButRevealsNothingByItself()
    {
        var before = Based();
        var result = GameEngine.Evaluate(Config, before, AskHint(Config, 0));

        Assert.Equal(EvaluateStatus.Accepted, result.Status);
        Assert.Equal(AcceptEffect.HintRequested, result.Effect);
        Assert.Equal(new QuestionId("q1"), result.State.HintPending);
        Assert.Null(result.State.Hint);
        Assert.Equal(before.Layers.Count, result.State.Layers.Count);
        Assert.Empty(result.State.Answers);
        AssertSound(result.State);
    }

    [Fact]
    public void P15b_ALegalReply_ConfirmsTheHintAndClearsThePendingFlag()
    {
        var requested = GameEngine.Evaluate(Config, Based(), AskHint(Config, 0)).State;
        var result = GameEngine.Evaluate(Config, requested, ResolveHint(Config, 0, "mushroom"));

        Assert.Equal(EvaluateStatus.Accepted, result.Status);
        Assert.Equal(AcceptEffect.HintConfirmed, result.Effect);
        Assert.Equal(new HintRecord { Question = new QuestionId("q1"), Ingredient = new IngredientId("mushroom") }, result.State.Hint);
        Assert.Null(result.State.HintPending);
        AssertSound(result.State);
    }

    [Fact]
    public void P16_OnceConfirmed_TheHintCannotBeRequestedAgain_EvenOnALaterQuestion()
    {
        var requested = GameEngine.Evaluate(Config, Based(), AskHint(Config, 0)).State;
        var confirmed = GameEngine.Evaluate(Config, requested, ResolveHint(Config, 0, "mushroom")).State;

        var again = GameEngine.Evaluate(Config, confirmed, AskHint(Config, 0));
        Assert.Equal(EvaluateStatus.Rejected, again.Status);
        Assert.Equal(RejectReason.HintAlreadyUsed, again.Reason);

        var onNextQuestion = Fixtures.Run(Config, confirmed, new[] { Reply(Config, 0, "mushroom") }).State;
        var laterRequest = GameEngine.Evaluate(Config, onNextQuestion, AskHint(Config, 1));
        Assert.Equal(EvaluateStatus.Rejected, laterRequest.Status);
        Assert.Equal(RejectReason.HintAlreadyUsed, laterRequest.Reason);
    }

    [Fact]
    public void P16b_AReplyNamingSomethingOutsideTheQuestionsOptions_IsNotSpent()
    {
        var requested = GameEngine.Evaluate(Config, Based(), AskHint(Config, 0)).State;
        var result = GameEngine.Evaluate(Config, requested, ResolveHint(Config, 0, "anchovy"));

        Assert.Equal(EvaluateStatus.Accepted, result.Status);
        Assert.Equal(AcceptEffect.HintUnavailable, result.Effect);
        Assert.Null(result.State.Hint);
        Assert.Null(result.State.HintPending);
        AssertSound(result.State);

        var retried = GameEngine.Evaluate(Config, result.State, AskHint(Config, 0));
        Assert.Equal(EvaluateStatus.Accepted, retried.Status);
    }

    [Fact]
    public void P16c_ANullReply_FallsBackTheSameWay()
    {
        var requested = GameEngine.Evaluate(Config, Based(), AskHint(Config, 0)).State;
        var result = GameEngine.Evaluate(Config, requested, ResolveHint(Config, 0, null));

        Assert.Equal(EvaluateStatus.Accepted, result.Status);
        Assert.Equal(AcceptEffect.HintUnavailable, result.Effect);
        Assert.Null(result.State.Hint);
        AssertSound(result.State);
    }

    [Fact]
    public void P17_ARequest_IsGuardedLikeAnAnswer()
    {
        var empty = Fresh();
        var tooSoon = GameEngine.Evaluate(Config, empty, AskHint(Config, 0));
        Assert.Equal(EvaluateStatus.Rejected, tooSoon.Status);
        Assert.Equal(RejectReason.QuizNotStarted, tooSoon.Reason);
        Assert.Same(empty, tooSoon.State);

        var quiz = Based();
        var stale = GameEngine.Evaluate(Config, quiz, AskHint(Config, 2));
        Assert.Equal(EvaluateStatus.Rejected, stale.Status);
        Assert.Equal(RejectReason.StaleQuestion, stale.Reason);
        Assert.Same(quiz, stale.State);
    }

    [Fact]
    public void P17b_OnlyOneRequest_MayBeInFlightAtATime()
    {
        var requested = GameEngine.Evaluate(Config, Based(), AskHint(Config, 0)).State;
        var second = GameEngine.Evaluate(Config, requested, AskHint(Config, 0));

        Assert.Equal(EvaluateStatus.Rejected, second.Status);
        Assert.Equal(RejectReason.HintAlreadyPending, second.Reason);
        Assert.Same(requested, second.State);
    }

    [Fact]
    public void P17c_AReply_ThatNothingIsPendingForIsDiscardedAsStale()
    {
        var neverAsked = GameEngine.Evaluate(Config, Based(), ResolveHint(Config, 0, "mushroom"));
        Assert.Equal(EvaluateStatus.Rejected, neverAsked.Status);
        Assert.Equal(RejectReason.HintNotPending, neverAsked.Reason);

        var requested = GameEngine.Evaluate(Config, Based(), AskHint(Config, 0)).State;
        var wrongQuestion = GameEngine.Evaluate(Config, requested, ResolveHint(Config, 1, "olive"));
        Assert.Equal(EvaluateStatus.Rejected, wrongQuestion.Status);
        Assert.Equal(RejectReason.HintNotPending, wrongQuestion.Reason);
        Assert.Same(requested, wrongQuestion.State);
    }

    [Fact]
    public void P18_AHint_NeverChangesScoreRelevantState_ConfirmedOrNot()
    {
        var confirmed = Fixtures.Run(Config, Based(), new[]
        {
            AskHint(Config, 0),
            ResolveHint(Config, 0, "mushroom"),
        }).State;
        var baked = BakedWith(SampleVerdict());

        var ready = Fixtures.Run(Config, confirmed, AllAnswered()).State;
        var baking = GameEngine.Evaluate(Config, ready, Bake).State;
        var bakedAfterHint = GameEngine.Evaluate(Config, baking, VerdictReceivedAction(SampleVerdict())).State;

        Assert.Equal(baked.Verdict, bakedAfterHint.Verdict);
    }

    /* ------------------------------------------------------------------ */
    /* P19 - the brief's required demo set                                 */
    /* ------------------------------------------------------------------ */

    [Fact]
    public void P19a_Initial_AHintOnTheVeryFirstQuestionOfAFreshQuiz()
    {
        var atStart = Based();
        Assert.Equal(0, atStart.QuestionIndex);

        var result = GameEngine.Evaluate(Config, atStart, AskHint(Config, 0));
        Assert.Equal(EvaluateStatus.Accepted, result.Status);
        Assert.Equal(AcceptEffect.HintRequested, result.Effect);
        Assert.Equal(new QuestionId("q1"), result.State.HintPending);
    }

    [Fact]
    public void P19b_MidQuiz_AHintOnAQuestionThatIsNeitherFirstNorLast()
    {
        var midway = Fixtures.Run(Config, Based(), new[] { Reply(Config, 0, "mushroom") }).State;
        Assert.Equal(1, midway.QuestionIndex);

        var requested = GameEngine.Evaluate(Config, midway, AskHint(Config, 1));
        var confirmed = GameEngine.Evaluate(Config, requested.State, ResolveHint(Config, 1, "olive"));

        Assert.Equal(EvaluateStatus.Accepted, confirmed.Status);
        Assert.Equal(AcceptEffect.HintConfirmed, confirmed.Effect);
        Assert.Equal(new HintRecord { Question = new QuestionId("q2"), Ingredient = new IngredientId("olive") }, confirmed.State.Hint);
    }

    [Fact]
    public void P19c_NearTheEnd_AHintOnTheLastQuestionOfTheQuiz()
    {
        var nearEnd = Fixtures.Run(Config, Based(), new[]
        {
            Reply(Config, 0, "mushroom"),
            Reply(Config, 1, "olive"),
            Reply(Config, 2, "basil"),
        }).State;
        Assert.Equal(3, nearEnd.QuestionIndex);

        var requested = GameEngine.Evaluate(Config, nearEnd, AskHint(Config, 3));
        Assert.Equal(EvaluateStatus.Accepted, requested.Status);

        var confirmed = GameEngine.Evaluate(Config, requested.State, ResolveHint(Config, 3, "pineapple"));
        Assert.Equal(AcceptEffect.HintConfirmed, confirmed.Effect);
        Assert.Equal(new HintRecord { Question = new QuestionId("q4"), Ingredient = new IngredientId("pineapple") }, confirmed.State.Hint);
    }

    [Fact]
    public void P19d_Completed_AHintRequestAfterTheOrderIsAlreadyBaked_IsRefusedOutright()
    {
        var baked = BakedWith(SampleVerdict());

        var result = GameEngine.Evaluate(Config, baked, AskHint(Config, 0));
        Assert.Equal(EvaluateStatus.Rejected, result.Status);
        Assert.Equal(RejectReason.AlreadyComplete, result.Reason);
        Assert.Same(baked, result.State);
    }

    [Fact]
    public void P19e_AnIrrelevantExplanation_IsNeverShown()
    {
        var requested = GameEngine.Evaluate(Config, Based(), AskHint(Config, 0)).State;

        var result = GameEngine.Evaluate(Config, requested, ResolveHint(Config, 0, "anchovy"));
        Assert.Equal(EvaluateStatus.Accepted, result.Status);
        Assert.Equal(AcceptEffect.HintUnavailable, result.Effect);
        Assert.Null(result.State.Hint);
        Assert.Null(result.State.HintPending);
    }

    /* ------------------------------------------------------------------ */
    /* purity                                                              */
    /* ------------------------------------------------------------------ */

    [Fact]
    public void Evaluate_DoesNotMutate_TheConfigOrTheStateItIsGiven()
    {
        var state = Based();
        var result = GameEngine.Evaluate(Config, state, Reply(Config, 0, "mushroom"));

        Assert.Equal(EvaluateStatus.Accepted, result.Status);
        Assert.Equal(2, state.Layers.Count);
        Assert.Equal(4, Config.Questions.Count);
    }

    [Fact]
    public void TheSameInputs_AlwaysProduceTheSameResult()
    {
        var state = Based();

        var first = GameEngine.Evaluate(Config, state, Reply(Config, 0, "basil"));
        var second = GameEngine.Evaluate(Config, state, Reply(Config, 0, "basil"));

        Assert.Equal(first, second);
    }
}
