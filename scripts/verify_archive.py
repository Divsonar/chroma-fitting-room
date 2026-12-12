"""Build the archive, run both unit suites, and exercise the served demo offline."""

import subprocess
import sys
import time
import uuid
from contextlib import ExitStack
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def docker(*args, **kwargs):
    return subprocess.run(["docker", *args], cwd=ROOT, check=True, **kwargs)


def build(target, stack, run_id):
    print(f"Building {target}", flush=True)
    tag = f"chroma-archive-check:{run_id}-{target}"
    docker("buildx", "build", "--load", "--target", target, "--tag", tag, ".")
    stack.callback(docker, "image", "rm", tag, stdout=subprocess.DEVNULL)
    return tag


def wait_for_service(container):
    check = (
        "import json, urllib.request; "
        "assert json.load(urllib.request.urlopen('http://127.0.0.1:8080/api/health', "
        "timeout=2))['status'] == 'ok'"
    )
    deadline = time.monotonic() + 45
    while time.monotonic() < deadline:
        try:
            docker("exec", container, "python", "-c", check, capture_output=True)
            return
        except subprocess.CalledProcessError:
            time.sleep(0.5)
    raise RuntimeError("The isolated server did not become healthy within 45 seconds.")


def main():
    with ExitStack() as stack:
        run_id = uuid.uuid4().hex
        app = build("runtime", stack, run_id)
        for target in ("ui-tests", "api-tests"):
            image = build(target, stack, run_id)
            print(f"Running {target} without a network", flush=True)
            docker("run", "--rm", "--network", "none", image)

        browser = build("browser-tests", stack, run_id)
        container = docker(
            "run", "--detach", "--network", "none", app, capture_output=True, text=True
        ).stdout.strip()
        try:
            wait_for_service(container)
            # Both Chrome and the app have loopback and no external interface.
            docker("run", "--rm", "--init", "--shm-size=512m", "--network",
                   f"container:{container}", browser)
        except (RuntimeError, subprocess.CalledProcessError):
            docker("logs", container)
            raise
        finally:
            docker("rm", "--force", container, stdout=subprocess.DEVNULL)
    print("Both unit suites and the isolated archive browser journey passed.")


if __name__ == "__main__":
    try:
        main()
    except FileNotFoundError:
        sys.exit("Docker CLI is required. Start a Linux Docker engine and try again.")
    except subprocess.CalledProcessError as error:
        sys.exit(error.returncode)
