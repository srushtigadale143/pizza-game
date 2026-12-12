/*
 * Pantry.cs - the full pantry of ingredients, ported 1:1 from
 * tools/server.mjs's PANTRY. This list, and every ticket in TicketCatalog,
 * is server-only data: the colour/label/kind fields are safe to expose to
 * the client, but a ticket's correct answer never is.
 */

using PizzaGame.Core;

namespace PizzaGame.Api.GameData;

public static class Pantry
{
    public static readonly IReadOnlyList<Ingredient> All = new List<Ingredient>
    {
        new() { Id = new IngredientId("sauce"), Label = "Tomato sauce", Kind = IngredientKind.Sauce, Colour = "#c1341f" },
        new() { Id = new IngredientId("mozzarella"), Label = "Mozzarella", Kind = IngredientKind.Cheese, Colour = "#f6e3b4" },
        new() { Id = new IngredientId("pepperoni"), Label = "Pepperoni", Kind = IngredientKind.Topping, Colour = "#b63a2e" },
        new() { Id = new IngredientId("mushroom"), Label = "Mushroom", Kind = IngredientKind.Topping, Colour = "#cbb094" },
        new() { Id = new IngredientId("olive"), Label = "Black olive", Kind = IngredientKind.Topping, Colour = "#3b3a42" },
        new() { Id = new IngredientId("pepper"), Label = "Green pepper", Kind = IngredientKind.Topping, Colour = "#5fa052" },
        new() { Id = new IngredientId("onion"), Label = "Red onion", Kind = IngredientKind.Topping, Colour = "#b98fc0" },
        new() { Id = new IngredientId("ham"), Label = "Ham", Kind = IngredientKind.Topping, Colour = "#e8958c" },
        new() { Id = new IngredientId("pineapple"), Label = "Pineapple", Kind = IngredientKind.Topping, Colour = "#f0a500" },
        new() { Id = new IngredientId("basil"), Label = "Basil", Kind = IngredientKind.Topping, Colour = "#4e8c3f" },
        new() { Id = new IngredientId("chilli"), Label = "Chilli", Kind = IngredientKind.Topping, Colour = "#d6422b" },
        new() { Id = new IngredientId("sweetcorn"), Label = "Sweetcorn", Kind = IngredientKind.Topping, Colour = "#ffd34d" },
    };
}
