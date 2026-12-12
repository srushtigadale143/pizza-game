/*
 * Scoring.cs - scores a finished order, ported 1:1 from tools/server.mjs's
 * verdictFor. Mirrors GameEngine's intent: this is the only place that ever
 * sees an answer compared against a chosen option, so it is the only place
 * a Verdict can be computed.
 */

using PizzaGame.Core;

namespace PizzaGame.Api.GameData;

public static class Scoring
{
    private const int PointsPerCorrect = 5;

    public static Verdict VerdictFor(int ticketIndex, IReadOnlyList<ChosenAnswer> answers)
    {
        var (ticket, questions) = TicketCatalog.FullTicketFor(ticketIndex);
        var mistakes = new List<Mistake>();

        foreach (var given in answers)
        {
            var question = questions.FirstOrDefault(candidate => candidate.Id == given.Question.Value);
            if (question is null || question.Answer == given.Chosen.Value)
            {
                continue;
            }
            mistakes.Add(new Mistake
            {
                Question = new QuestionId(question.Id),
                Prompt = question.Prompt,
                Chosen = given.Chosen,
                Wanted = new IngredientId(question.Answer),
            });
        }

        var total = questions.Count;
        var correctCount = answers.Count - mistakes.Count;
        var score = correctCount * PointsPerCorrect;
        var passMark = total * PointsPerCorrect;
        var passed = score == passMark;

        var headline = passed
            ? $"{score} out of {passMark}. {ticket.Customer} says you listened to every single word."
            : score == 0
                ? $"{score} out of {passMark}. {ticket.Customer} does not recognise this pizza at all."
                : $"{score} out of {passMark}. {ticket.Customer} needed all {passMark} for this to leave the kitchen.";

        return new Verdict
        {
            Passed = passed,
            CorrectCount = correctCount,
            Total = total,
            Score = score,
            PassMark = passMark,
            Mistakes = mistakes,
            Headline = headline,
        };
    }
}
