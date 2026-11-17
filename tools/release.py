#!/usr/bin/env python3
"""release.py - pack and verify a local release of the game.

Usage
    python3 tools/release.py pack   ../releases/playable-01
    python3 tools/release.py verify ../releases/playable-01
    python3 ../releases/playable-01/serve.py

A release is a self-contained copy of the built game plus the host that serves
it. Scope is local only: nothing here publishes anywhere.
"""

from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PAYLOAD = ["dist", "public", "tools/server.mjs", "package.json"]

SERVE_TEMPLATE = '''#!/usr/bin/env python3
"""Starts this release. Stop with Ctrl+C."""

import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent

if __name__ == "__main__":
    print(f"serving release {HERE.name}")
    try:
        sys.exit(subprocess.call(["node", "tools/server.mjs"], cwd=HERE, env=os.environ))
    except KeyboardInterrupt:
        sys.exit(0)
'''


def digest(path: Path) -> str:
    sha = hashlib.sha256()
    sha.update(path.read_bytes())
    return sha.hexdigest()


def collect(base: Path) -> dict[str, str]:
    files: dict[str, str] = {}
    for entry in sorted(base.rglob("*")):
        if entry.is_file() and entry.name != "manifest.json":
            files[entry.relative_to(base).as_posix()] = digest(entry)
    return files


def pack(target: Path) -> int:
    dist = ROOT / "dist"
    if not dist.is_dir() or not (dist / "app.js").is_file():
        print("dist/ is missing or unbuilt. Run `npm run build` first.", file=sys.stderr)
        return 1

    if target.exists():
        shutil.rmtree(target)
    target.mkdir(parents=True)

    for item in PAYLOAD:
        source = ROOT / item
        destination = target / item
        destination.parent.mkdir(parents=True, exist_ok=True)
        if source.is_dir():
            shutil.copytree(source, destination)
        else:
            shutil.copy2(source, destination)

    serve = target / "serve.py"
    serve.write_text(SERVE_TEMPLATE, encoding="utf8")
    serve.chmod(0o755)

    manifest = {
        "name": target.name,
        "scope": "local",
        "game": "pizza-order-ticket",
        "packedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "commands": {
            "serve": f"python3 {target.name}/serve.py",
            "verify": f"python3 tools/release.py verify {target}",
        },
        "files": collect(target),
    }
    (target / "manifest.json").write_text(
        json.dumps(manifest, indent=2) + "\n", encoding="utf8"
    )

    print(f"packed {len(manifest['files'])} files into {target}")
    print(f"next: python3 tools/release.py verify {target}")
    return 0


def verify(target: Path) -> int:
    manifest_path = target / "manifest.json"
    if not manifest_path.is_file():
        print(f"no manifest in {target}", file=sys.stderr)
        return 1

    manifest = json.loads(manifest_path.read_text(encoding="utf8"))
    recorded: dict[str, str] = manifest["files"]
    present = collect(target)

    missing = sorted(set(recorded) - set(present))
    added = sorted(set(present) - set(recorded))
    changed = sorted(
        name for name in set(recorded) & set(present) if recorded[name] != present[name]
    )

    for name in missing:
        print(f"missing: {name}")
    for name in added:
        print(f"unexpected: {name}")
    for name in changed:
        print(f"changed: {name}")

    required = ["dist/app.js", "public/index.html", "tools/server.mjs", "serve.py"]
    absent = [name for name in required if not (target / name).is_file()]
    for name in absent:
        print(f"required file absent: {name}")

    node = subprocess.run(
        ["node", "--check", str(target / "tools" / "server.mjs")],
        capture_output=True,
        text=True,
    )
    if node.returncode != 0:
        print(f"server.mjs failed its syntax check:\n{node.stderr}")

    ok = not (missing or added or changed or absent) and node.returncode == 0
    print(
        f"release {manifest['name']} ({manifest['scope']} scope) "
        f"packed {manifest['packedAt']}: {'VERIFIED' if ok else 'FAILED'}"
    )
    return 0 if ok else 1


def main(argv: list[str]) -> int:
    if len(argv) != 3 or argv[1] not in {"pack", "verify"}:
        print(__doc__)
        return 2

    target = Path(argv[2]).expanduser()
    if not target.is_absolute():
        target = (ROOT / target).resolve()

    return pack(target) if argv[1] == "pack" else verify(target)


if __name__ == "__main__":
    sys.exit(main(sys.argv))
