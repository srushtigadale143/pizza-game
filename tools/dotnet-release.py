#!/usr/bin/env python3
"""dotnet-release.py - the W5.09-style release workflow for the .NET backend.

Usage
    python3 tools/dotnet-release.py init     --workspace DIR
    python3 tools/dotnet-release.py pipeline --workspace DIR
    python3 tools/dotnet-release.py select   --workspace DIR --image TAG
    python3 tools/dotnet-release.py sync     --workspace DIR [--port N]
    python3 tools/dotnet-release.py check    --workspace DIR
    python3 tools/dotnet-release.py stop     --workspace DIR

init        copies the repo source into DIR/source as its own git history.
pipeline    runs the C# test suite, then builds a Podman image from
            DIR/source, tagged with its commit; records a passing or
            failing result in DIR/result.json and DIR/pipeline-history.json.
select      records which built-and-passing image DIR/sync should run.
            Refuses an image with no passing result in this workspace.
sync        stops whatever this workspace is currently running, starts the
            selected image with DIR/data mounted as /data (so the retained
            database and logs survive the swap), and checks /health.
check       re-runs the /health check against whatever is running now.
stop        stops the running container. The retained /data is kept.

This is this project's own build of the release workflow the W5 manual
describes (assets/integrated-release/release.py) - the game-agnostic
marking scheme is explicit that a learner may build their own game and
document how it maps onto the required architecture, rather than requiring
the supplied package.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
IMAGE_NAME = "pizza-game"
DEFAULT_PORT = 8080

SOURCE_ITEMS = [
    "PizzaGame.sln",
    "PizzaGame.Core",
    "PizzaGame.Core.Tests",
    "PizzaGame.Api",
    "public",
    "dist",
]


def run(cmd: list[str], **kwargs) -> subprocess.CompletedProcess:
    print(f"$ {' '.join(cmd)}")
    return subprocess.run(cmd, **kwargs)


def workspace_paths(workspace: Path) -> dict[str, Path]:
    return {
        "source": workspace / "source",
        "data": workspace / "data",
        "result": workspace / "result.json",
        "history": workspace / "pipeline-history.json",
        "selected": workspace / "selected.json",
        "running": workspace / "running.json",
    }


# ---------------------------------------------------------------- init


def cmd_init(workspace: Path) -> int:
    paths = workspace_paths(workspace)
    if paths["source"].exists():
        print(f"refusing to overwrite an existing workspace: {paths['source']}", file=sys.stderr)
        return 1

    workspace.mkdir(parents=True, exist_ok=True)
    paths["data"].mkdir(parents=True, exist_ok=True)
    paths["source"].mkdir(parents=True)

    for item in SOURCE_ITEMS:
        source = ROOT / item
        destination = paths["source"] / item
        if source.is_dir():
            shutil.copytree(
                source,
                destination,
                ignore=shutil.ignore_patterns("bin", "obj", "node_modules", "*.user"),
            )
        elif source.is_file():
            shutil.copy2(source, destination)

    run(["git", "init", "-q"], cwd=paths["source"], check=True)
    run(["git", "add", "-A"], cwd=paths["source"], check=True)
    run(
        ["git", "-c", "user.email=p5@local", "-c", "user.name=P5 release", "commit", "-q", "-m", "initial import"],
        cwd=paths["source"],
        check=True,
    )

    print(f"initialised release workspace at {workspace}")
    return 0


# ------------------------------------------------------------ pipeline


def cmd_pipeline(workspace: Path) -> int:
    paths = workspace_paths(workspace)
    source = paths["source"]
    if not source.is_dir():
        print(f"no source in {workspace}; run init first", file=sys.stderr)
        return 1

    status = run(["git", "status", "--porcelain"], cwd=source, capture_output=True, text=True, check=True)
    if status.stdout.strip():
        print("uncommitted changes in the release source - inspect the diff and commit first:", file=sys.stderr)
        print(status.stdout, file=sys.stderr)
        return 1

    commit = run(
        ["git", "rev-parse", "--short", "HEAD"], cwd=source, capture_output=True, text=True, check=True
    ).stdout.strip()

    tests = run(
        ["dotnet", "test", "PizzaGame.Core.Tests/PizzaGame.Core.Tests.csproj", "-c", "Release"],
        cwd=source,
        capture_output=True,
        text=True,
    )
    tests_passed = tests.returncode == 0
    print(tests.stdout[-4000:])
    if tests.stderr:
        print(tests.stderr[-2000:], file=sys.stderr)

    image = f"{IMAGE_NAME}:{commit}"
    built = False
    if tests_passed:
        build = run(
            [
                "podman", "build",
                "-t", image,
                "--build-arg", f"RELEASE_LABEL={commit}",
                "-f", str(source / "PizzaGame.Api" / "Containerfile"),
                str(source),
            ],
        )
        built = build.returncode == 0

    passed = tests_passed and built
    result = {
        "image": image if passed else None,
        "commit": commit,
        "testsPassed": tests_passed,
        "imageBuilt": built,
        "status": "pass" if passed else "fail",
        "builtAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }
    paths["result"].write_text(json.dumps(result, indent=2) + "\n", encoding="utf8")

    history = []
    if paths["history"].is_file():
        history = json.loads(paths["history"].read_text(encoding="utf8"))
    history.append(result)
    paths["history"].write_text(json.dumps(history, indent=2) + "\n", encoding="utf8")

    print(json.dumps(result, indent=2))
    return 0 if passed else 1


# --------------------------------------------------------------- select


def cmd_select(workspace: Path, image: str) -> int:
    paths = workspace_paths(workspace)
    if not paths["history"].is_file():
        print("no pipeline has run in this workspace yet", file=sys.stderr)
        return 1

    history = json.loads(paths["history"].read_text(encoding="utf8"))
    matched = [entry for entry in history if entry.get("image") == image and entry.get("status") == "pass"]
    if not matched:
        print(f'release.py select refuses "{image}": no passing result.json for it in this workspace', file=sys.stderr)
        return 1

    paths["selected"].write_text(json.dumps({"image": image}, indent=2) + "\n", encoding="utf8")
    print(f"selected {image}")
    return 0


# ----------------------------------------------------------------- sync


def container_name(workspace: Path) -> str:
    # Python's built-in hash() is randomised per process (PYTHONHASHSEED),
    # so it must not be used here: sync needs the same name for the same
    # workspace every time it runs, or it can never find the container it
    # is about to replace.
    digest = hashlib.sha256(str(workspace).encode("utf8")).hexdigest()[:10]
    return f"pizza-game-{digest}"


def cmd_sync(workspace: Path, port: int) -> int:
    paths = workspace_paths(workspace)
    if not paths["selected"].is_file():
        print("nothing selected; run select first", file=sys.stderr)
        return 1

    image = json.loads(paths["selected"].read_text(encoding="utf8"))["image"]
    name = container_name(workspace)

    run(["podman", "rm", "-f", name], capture_output=True)

    paths["data"].mkdir(parents=True, exist_ok=True)
    started = run(
        [
            "podman", "run", "-d",
            "--name", name,
            "-p", f"{port}:8080",
            "-v", f"{paths['data']}:/data:Z",
            image,
        ],
        capture_output=True,
        text=True,
    )
    if started.returncode != 0:
        print(started.stderr, file=sys.stderr)
        return 1

    paths["running"].write_text(
        json.dumps({"container": name, "image": image, "port": port}, indent=2) + "\n", encoding="utf8"
    )

    ok = wait_for_health(port)
    print(f"synced {image} on port {port}: {'ok' if ok else 'FAILED health check'}")
    return 0 if ok else 1


def wait_for_health(port: int, attempts: int = 20) -> bool:
    for _ in range(attempts):
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/health", timeout=2) as response:
                body = json.loads(response.read())
                print(json.dumps(body))
                return body.get("status") == "ok"
        except (urllib.error.URLError, ConnectionError, TimeoutError):
            time.sleep(1)
    return False


# ----------------------------------------------------------------- check


def cmd_check(workspace: Path) -> int:
    paths = workspace_paths(workspace)
    if not paths["running"].is_file():
        print("nothing is running in this workspace", file=sys.stderr)
        return 1

    running = json.loads(paths["running"].read_text(encoding="utf8"))
    ok = wait_for_health(running["port"], attempts=3)
    print(f"check: {'ok' if ok else 'FAILED'} (image {running['image']})")
    return 0 if ok else 1


# ------------------------------------------------------------------ stop


def cmd_stop(workspace: Path) -> int:
    paths = workspace_paths(workspace)
    if not paths["running"].is_file():
        print("nothing is running in this workspace")
        return 0

    running = json.loads(paths["running"].read_text(encoding="utf8"))
    run(["podman", "stop", running["container"]], capture_output=True)
    paths["running"].unlink(missing_ok=True)
    print(f"stopped {running['container']} (storage in {paths['data']} is kept)")
    return 0


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    subparsers = parser.add_subparsers(dest="command", required=True)

    for name in ("init", "pipeline", "check", "stop"):
        sub = subparsers.add_parser(name)
        sub.add_argument("--workspace", required=True, type=Path)

    select = subparsers.add_parser("select")
    select.add_argument("--workspace", required=True, type=Path)
    select.add_argument("--image", required=True)

    sync = subparsers.add_parser("sync")
    sync.add_argument("--workspace", required=True, type=Path)
    sync.add_argument("--port", type=int, default=DEFAULT_PORT)

    args = parser.parse_args(argv[1:])
    workspace = args.workspace.expanduser().resolve()

    if args.command == "init":
        return cmd_init(workspace)
    if args.command == "pipeline":
        return cmd_pipeline(workspace)
    if args.command == "select":
        return cmd_select(workspace, args.image)
    if args.command == "sync":
        return cmd_sync(workspace, args.port)
    if args.command == "check":
        return cmd_check(workspace)
    if args.command == "stop":
        return cmd_stop(workspace)

    parser.print_help()
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
