#!/usr/bin/env python3
"""peer-change.py - a simulated teammate's diff, for a bounded code review.

There is no real second learner on this project, so this script stands in
for "swap a bounded diff with a teammate" (P5 Step 4 / criterion 1.3): it
applies one small, plausible, and genuinely wrong change to src/present.ts,
so it can be reviewed exactly as if someone else had written it and opened
a PR.

Usage
    python3 tools/peer-change.py apply     # writes the flawed diff
    diff -u /dev/null src/present.ts       # or just open the file - see what "the teammate" changed
    python3 tools/peer-change.py revert    # restores the correct version

The flaw: toneFor's fix for the hint-unavailable tone bug is applied, but
the bake-retry case is missed - a classic partial fix, the kind a reviewer
genuinely needs to catch rather than rubber-stamp.
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TARGET = ROOT / "src" / "present.ts"

CORRECT = (
    "  if (outcome.status === 'rejected') return 'bad';\n"
    "  if (outcome.effect === 'hint-unavailable' || outcome.effect === 'bake-retry') return 'warn';\n"
    "  return 'good';\n"
)

# The teammate's diff: catches the hint-unavailable case (the bug they were
# asked to fix) but misses bake-retry entirely, leaving a failed bake's
# retry message painted 'good' - the same defect class, half-corrected.
FLAWED = (
    "  if (outcome.status === 'rejected') return 'bad';\n"
    "  if (outcome.effect === 'hint-unavailable') return 'warn';\n"
    "  return 'good';\n"
)


def apply_change() -> int:
    text = TARGET.read_text(encoding="utf8")
    if CORRECT not in text:
        print("expected text not found - is present.ts already changed?", file=sys.stderr)
        return 1
    TARGET.write_text(text.replace(CORRECT, FLAWED), encoding="utf8")
    print(f"applied the simulated teammate's diff to {TARGET.relative_to(ROOT)}")
    return 0


def revert_change() -> int:
    text = TARGET.read_text(encoding="utf8")
    if FLAWED not in text:
        print("expected flawed text not found - was apply run first?", file=sys.stderr)
        return 1
    TARGET.write_text(text.replace(FLAWED, CORRECT), encoding="utf8")
    print(f"reverted {TARGET.relative_to(ROOT)} to the corrected version")
    return 0


def main(argv: list[str]) -> int:
    if len(argv) != 2 or argv[1] not in {"apply", "revert"}:
        print(__doc__)
        return 2
    return apply_change() if argv[1] == "apply" else revert_change()


if __name__ == "__main__":
    sys.exit(main(sys.argv))
