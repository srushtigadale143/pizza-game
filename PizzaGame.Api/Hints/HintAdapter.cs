/*
 * HintAdapter.cs - the simulated model, standing in for a live hint
 * service. Ported from tools/server.mjs's hint-down/hint-invalid/
 * hint-timeout fault modes, reframed as the three hint modes the P5
 * marking scheme names directly: success, validation and timeout.
 *
 * This is the only place that ever answers a hint question. The caller
 * (SessionService) decides what to do when the reply is not one of the
 * question's own options or does not arrive in time - GameEngine already
 * treats both exactly like "no hint", never a guess.
 */

using PizzaGame.Api.GameData;

namespace PizzaGame.Api.Hints;

public enum HintMode
{
    /// <summary>The adapter names the question's actual answer.</summary>
    Success,
    /// <summary>The adapter names something outside the question's four options.</summary>
    Validation,
    /// <summary>The adapter never answers inside any sane client timeout.</summary>
    Timeout,
}

public interface IHintAdapter
{
    Task<string?> GetHintAsync(int ticketIndex, string questionId, HintMode mode, CancellationToken cancellationToken);
}

public sealed class SimulatedHintAdapter : IHintAdapter
{
    /// <summary>
    /// Deliberately longer than any sane client timeout, so the timeout
    /// fallback path is exercised distinctly from an immediate reply.
    /// </summary>
    public static readonly TimeSpan TimeoutDelay = TimeSpan.FromSeconds(6);

    public async Task<string?> GetHintAsync(
        int ticketIndex,
        string questionId,
        HintMode mode,
        CancellationToken cancellationToken)
    {
        if (mode == HintMode.Timeout)
        {
            // Throws OperationCanceledException once the caller's own
            // (shorter) timeout token fires, which SessionService treats
            // exactly like a failed hint request.
            await Task.Delay(TimeoutDelay, cancellationToken);
        }

        if (mode == HintMode.Validation)
        {
            // Advice naming something that was never one of the four
            // options. SessionService must treat this exactly like no hint
            // at all, never place it.
            return "anchovy";
        }

        var (_, questions) = TicketCatalog.FullTicketFor(ticketIndex);
        var question = questions.FirstOrDefault(candidate => candidate.Id == questionId);
        return question?.Answer;
    }
}
