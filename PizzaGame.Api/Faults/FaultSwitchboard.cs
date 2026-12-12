/*
 * FaultSwitchboard.cs - the single piece of mutable, process-wide state
 * that lets evidence be gathered for the failure paths on purpose. Ported
 * from tools/server.mjs's `fault` variable and /api/fault/<mode> route.
 */

using PizzaGame.Api.Hints;

namespace PizzaGame.Api.Faults;

public sealed class FaultSwitchboard
{
    private volatile HintMode hintMode = HintMode.Success;
    private volatile bool ovenDown;
    private volatile bool collectorDown;

    public HintMode HintMode
    {
        get => hintMode;
        set => hintMode = value;
    }

    public bool OvenDown
    {
        get => ovenDown;
        set => ovenDown = value;
    }

    public bool CollectorDown
    {
        get => collectorDown;
        set => collectorDown = value;
    }

    /// <summary>Applies a named fault mode. Returns false for an unrecognised name.</summary>
    public bool TryApply(string mode)
    {
        switch (mode)
        {
            case "clear":
            case "none":
                HintMode = HintMode.Success;
                OvenDown = false;
                CollectorDown = false;
                return true;
            case "hint-success":
                HintMode = HintMode.Success;
                return true;
            case "hint-validation":
                HintMode = HintMode.Validation;
                return true;
            case "hint-timeout":
                HintMode = HintMode.Timeout;
                return true;
            case "bake-down":
                OvenDown = true;
                return true;
            case "collector-down":
                CollectorDown = true;
                return true;
            default:
                return false;
        }
    }

    public object Describe() => new
    {
        hintMode = HintMode.ToString(),
        ovenDown = OvenDown,
        collectorDown = CollectorDown,
    };
}
