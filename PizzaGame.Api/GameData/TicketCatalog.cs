/*
 * TicketCatalog.cs - the server-only ticket data, ported 1:1 from
 * tools/server.mjs's TICKETS plus its shuffleOptions/configFor/
 * publicConfigFor helpers.
 *
 * TicketQuestion.Answer never leaves this file's callers (Hints and
 * Scoring): the public GameConfig handed to the browser is built from
 * PublicConfigFor, which strips every answer out.
 */

using PizzaGame.Core;

namespace PizzaGame.Api.GameData;

public sealed record TicketQuestion(string Id, string Prompt, IReadOnlyList<string> Options, string Answer);

public sealed record Ticket(string Customer, string Note, IReadOnlyList<TicketQuestion> Questions);

public static class TicketCatalog
{
    public static readonly IReadOnlyList<Ticket> Tickets = new List<Ticket>
    {
        new(
            "Maya, table 3",
            "I will describe them. You work out what I mean.",
            new List<TicketQuestion>
            {
                new("q1", "First, the one that grows in the dark. It has a cap and a stem, and it is not a plant at all.",
                    new[] { "mushroom", "basil", "olive", "onion" }, "mushroom"),
                new("q2", "Then the little black rings that come out of a jar of brine.",
                    new[] { "olive", "pepperoni", "chilli", "sweetcorn" }, "olive"),
                new("q3", "Now the leaf that goes on last so it does not burn. You would find it in pesto.",
                    new[] { "basil", "pepper", "onion", "ham" }, "basil"),
                new("q4", "Finish with the sweet yellow kernels. Not the tropical fruit, the other one.",
                    new[] { "sweetcorn", "pineapple", "pepper", "chilli" }, "sweetcorn"),
            }),
        new(
            "Theo, table 7",
            "As hot as the kitchen will allow.",
            new List<TicketQuestion>
            {
                new("q1", "Start with the cured sausage seasoned with paprika, sliced into discs.",
                    new[] { "pepperoni", "ham", "mushroom", "olive" }, "pepperoni"),
                new("q2", "Now the small red one that makes people reach for a glass of water.",
                    new[] { "chilli", "pepper", "onion", "olive" }, "chilli"),
                new("q3", "Add the purple rings that make you cry when you slice them.",
                    new[] { "onion", "olive", "mushroom", "basil" }, "onion"),
                new("q4", "And the green one shaped like a bell. Sweet, not hot.",
                    new[] { "pepper", "chilli", "basil", "sweetcorn" }, "pepper"),
            }),
        new(
            "Priya, table 1",
            "Nothing from an animal, and nothing sweet.",
            new List<TicketQuestion>
            {
                new("q1", "The one that is neither plant nor animal. It grows in the dark.",
                    new[] { "mushroom", "ham", "pepperoni", "sweetcorn" }, "mushroom"),
                new("q2", "The bell-shaped green one. It has no heat in it at all.",
                    new[] { "pepper", "chilli", "olive", "basil" }, "pepper"),
                new("q3", "The rings that sting your eyes on the chopping board.",
                    new[] { "onion", "mushroom", "pineapple", "pepperoni" }, "onion"),
                new("q4", "The herb you would blend with pine nuts to make pesto.",
                    new[] { "basil", "olive", "sweetcorn", "chilli" }, "basil"),
            }),
        new(
            "Jonah, table 9",
            "Yes, that one. He has heard every joke already.",
            new List<TicketQuestion>
            {
                new("q1", "The pink one that comes from a pig, but is not the spicy sausage.",
                    new[] { "ham", "pepperoni", "mushroom", "onion" }, "ham"),
                new("q2", "The tropical one that starts an argument in every kitchen.",
                    new[] { "pineapple", "sweetcorn", "pepper", "chilli" }, "pineapple"),
                new("q3", "The black rings out of the brine jar, to cut the sweetness.",
                    new[] { "olive", "mushroom", "basil", "ham" }, "olive"),
                new("q4", "And a little heat. The small red one, not the big green one.",
                    new[] { "chilli", "pepper", "onion", "sweetcorn" }, "chilli"),
            }),
        new(
            "Ada, table 4",
            "The works. Just keep the heat off it.",
            new List<TicketQuestion>
            {
                new("q1", "The paprika sausage first, in thin discs.",
                    new[] { "pepperoni", "ham", "olive", "basil" }, "pepperoni"),
                new("q2", "Then the one with a cap and a stem that grows without light.",
                    new[] { "mushroom", "onion", "pepper", "pineapple" }, "mushroom"),
                new("q3", "The purple rings next. Raw, so they keep their bite.",
                    new[] { "onion", "olive", "ham", "sweetcorn" }, "onion"),
                new("q4", "Finish with the pesto leaf. Nothing with any heat in it.",
                    new[] { "basil", "chilli", "pepper", "pepperoni" }, "basil"),
            }),
    };

    /// <summary>
    /// Deterministic option order. The tickets are authored with the answer
    /// first so they stay readable, which would make the game trivial.
    /// Seeding a shuffle on the customer and question id scatters them
    /// without introducing randomness: the same ticket always comes back
    /// in the same order. Ported bit-for-bit from server.mjs's
    /// shuffleOptions (FNV-1a seed, xorshift generator).
    /// </summary>
    public static IReadOnlyList<string> ShuffleOptions(IReadOnlyList<string> options, string seed)
    {
        // Signed int32 throughout, not uint: JavaScript's `>>` is an
        // arithmetic (sign-extending) shift, so the generator must use the
        // same signed semantics to reproduce the same sequence bit-for-bit.
        // XOR, left-shift and (wrapping) multiplication give identical bits
        // either way; only `>>` differs between signed and unsigned.
        var hash = unchecked((int)2166136261);
        foreach (var character in seed)
        {
            hash ^= character;
            hash = unchecked(hash * 16777619);
        }

        int Next()
        {
            hash ^= hash << 13;
            hash ^= hash >> 17;
            hash ^= hash << 5;
            return hash;
        }

        var shuffled = new List<string>(options);
        for (var i = shuffled.Count - 1; i > 0; i -= 1)
        {
            var bits = unchecked((uint)Next());
            var j = (int)(bits / 4294967296.0 * (i + 1));
            (shuffled[i], shuffled[j]) = (shuffled[j], shuffled[i]);
        }
        return shuffled;
    }

    private static Ticket TicketFor(int index) => Tickets[((index % Tickets.Count) + Tickets.Count) % Tickets.Count];

    /// <summary>The ticket with its options shuffled, answers included. Server-side use only.</summary>
    public static (Ticket Ticket, IReadOnlyList<TicketQuestion> Questions) FullTicketFor(int index)
    {
        var ticket = TicketFor(index);
        var shuffled = ticket.Questions
            .Select(question => question with { Options = ShuffleOptions(question.Options, $"{ticket.Customer}:{question.Id}") })
            .ToList();
        return (ticket, shuffled);
    }

    /// <summary>
    /// The config as the player is allowed to see it: no answers, plus the
    /// ticket index so later hint and bake requests can be matched back to
    /// this ticket.
    /// </summary>
    public static GameConfig PublicConfigFor(int index)
    {
        var (ticket, questions) = FullTicketFor(index);
        return new GameConfig
        {
            Version = 1,
            Pizzeria = "Forno Piccolo",
            Customer = ticket.Customer,
            Note = ticket.Note,
            Base = new List<IngredientId> { new("sauce"), new("mozzarella") },
            Pantry = Pantry.All,
            TicketIndex = index,
            Questions = questions
                .Select(question => new Question
                {
                    Id = new QuestionId(question.Id),
                    Prompt = question.Prompt,
                    Options = question.Options.Select(option => new IngredientId(option)).ToList(),
                })
                .ToList(),
        };
    }
}
