/*
 * LearnerRegressionTests.cs - my own regression, on a changed input.
 *
 * Ported 1:1 from tests/learner.test.mjs. The contract fixtures use the
 * four-question reference ticket. This file uses a two-question ticket,
 * which is where the rules were originally got wrong: the oven has to open
 * up as soon as the *last* question is answered, whatever that number
 * happens to be, rather than after a hard-coded four.
 *
 * Expected values are read off ShortConfig() by hand:
 *   base      sauce, mozzarella
 *   h1, h2    two questions, no answers shipped to the client
 *   so a finished pizza has 2 + 2 = 4 layers.
 */

using Xunit;
using static PizzaGame.Core.Tests.Fixtures;

namespace PizzaGame.Core.Tests;

public class LearnerRegressionTests
{
    private static readonly GameConfig Config = ShortConfig();

    private static GameState Based() => Fixtures.Run(Config, GameEngine.InitialState(Config), LayBase).State;

    [Fact]
    public void HandsOverToTheOven_OnTheSecondAnswer_NotTheFourth()
    {
        var afterFirst = GameEngine.Evaluate(Config, Based(), Reply(Config, 0, "pepperoni"));
        Assert.Equal(Phase.Quiz, afterFirst.State.Phase);
        Assert.Equal(AcceptEffect.Answered, afterFirst.Effect);

        var afterSecond = GameEngine.Evaluate(Config, afterFirst.State, Reply(Config, 1, "chilli"));
        Assert.Equal(AcceptEffect.Ready, afterSecond.Effect);
        Assert.Equal(Phase.Ready, afterSecond.State.Phase);
        Assert.Equal(4, afterSecond.State.Layers.Count);
        Assert.Equal(4, GameConfigOps.TotalLayers(Config));
        Assert.Empty(GameConfigOps.CheckInvariants(Config, afterSecond.State));
    }

    [Fact]
    public void ScalesThePassMark_TheServerSentBack_WhateverItIsFor2Questions()
    {
        var ready = Fixtures.Run(Config, Based(), new[]
        {
            Reply(Config, 0, "pepperoni"),
            Reply(Config, 1, "chilli"),
        }).State;
        var baking = GameEngine.Evaluate(Config, ready, Bake).State;
        var verdict = SampleVerdict(total: 2, correctCount: 2, score: 10, passMark: 10);
        var result = GameEngine.Evaluate(Config, baking, VerdictReceivedAction(verdict));

        Assert.True(result.State.Verdict!.Passed);
        Assert.Equal(10, result.State.Verdict.Score);
        Assert.Equal(10, result.State.Verdict.PassMark);
    }

    [Fact]
    public void RecordsWhateverMistakes_TheServerNames_Unchanged()
    {
        var ready = Fixtures.Run(Config, Based(), new[]
        {
            Reply(Config, 0, "mushroom"),
            Reply(Config, 1, "chilli"),
        }).State;
        var baking = GameEngine.Evaluate(Config, ready, Bake).State;

        var verdict = SampleVerdict(
            total: 2,
            correctCount: 1,
            score: 5,
            passMark: 10,
            passed: false,
            mistakes: new[]
            {
                new Mistake
                {
                    Question = new QuestionId("h1"),
                    Prompt = "The paprika sausage, sliced.",
                    Chosen = new IngredientId("mushroom"),
                    Wanted = new IngredientId("pepperoni"),
                },
            });

        var result = GameEngine.Evaluate(Config, baking, VerdictReceivedAction(verdict));
        Assert.Equal(verdict, result.State.Verdict);
    }

    [Fact]
    public void CountsAWrongAnswer_WithNoWayToDodgeAQuestion()
    {
        var halfway = Fixtures.Run(Config, Based(), new[] { Reply(Config, 0, "mushroom") }).State;

        var tooSoon = GameEngine.Evaluate(Config, halfway, Bake);
        Assert.Equal(EvaluateStatus.Rejected, tooSoon.Status);
        Assert.Equal(RejectReason.OrderNotFinished, tooSoon.Reason);
        Assert.Same(halfway, tooSoon.State);

        var ready = Fixtures.Run(Config, halfway, new[] { Reply(Config, 1, "olive") }).State;
        Assert.Equal(Phase.Ready, ready.Phase);
        Assert.Equal(2, ready.Answers.Count);
    }

    [Fact]
    public void RefusesAThirdAnswer_OnceTheTicketIsBaked()
    {
        var ready = Fixtures.Run(Config, Based(), new[]
        {
            Reply(Config, 0, "pepperoni"),
            Reply(Config, 1, "chilli"),
        }).State;
        var baking = GameEngine.Evaluate(Config, ready, Bake).State;
        var baked = GameEngine.Evaluate(Config, baking, VerdictReceivedAction(SampleVerdict(total: 2))).State;

        var result = GameEngine.Evaluate(Config, baked, Reply(Config, 0, "olive"));

        Assert.Equal(EvaluateStatus.Rejected, result.Status);
        Assert.Equal(RejectReason.AlreadyComplete, result.Reason);
        Assert.Same(baked, result.State);
    }
}
