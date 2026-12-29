"""Build from a small hash-checked subset of RTLGym. No project mounts."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
DEFAULT = HERE.parent.parent / "rtlgym"
IMAGE = "rynitive-rtlgym:0.3.0-3"
TOOLCHAINS = ("rynitive-rtlgym:0.3.0-2", "rynitive-rtlgym:0.3.0-1")
PIN = "5f318d8"


class InputMismatch(ValueError):
    """The checkout cannot supply the reviewed worker inputs."""


def docker_cli():
    if os.name != "nt":
        return Path("/usr/bin/docker")
    roots = [Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Docker/Docker"]
    if os.environ.get("LOCALAPPDATA"):
        roots.append(Path(os.environ["LOCALAPPDATA"]) / "Programs/DockerDesktop")
    for root in roots:
        cli = root / "resources/bin/docker.exe"
        if root.is_absolute() and not str(root).startswith("\\\\") and cli.is_file():
            return cli
    return None


def prepare(source, target):
    for name, expected in json.loads((HERE / "inputs.json").read_text()).items():
        try:
            path = (source / name).resolve(strict=True)
            if not path.is_relative_to(source.resolve()):
                raise InputMismatch(f"External source path: {name}.")
            data = path.read_bytes().replace(b"\r\n", b"\n")
        except OSError as exc:
            raise InputMismatch(f"Cannot read {name}.") from exc
        if hashlib.sha256(data).hexdigest() != expected:
            raise InputMismatch(f"Unexpected contents of {name}.")
        dest = target / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(data)
    led = target / "tasks" / "led_blinker"
    led.mkdir(parents=True)
    for name in ("task.toml", "spec.md", "ref.sv", "test_led_blinker.py"):
        (led / name).write_bytes((HERE / "led_blinker" / name).read_bytes().replace(b"\r\n", b"\n"))
    for name in ("Dockerfile", "bridge.py", "benches.py"):
        (target / name).write_bytes((HERE / name).read_bytes().replace(b"\r\n", b"\n"))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", default=DEFAULT, type=Path)
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--upgrade", action="store_true", help="Reuse a local 0.3.0-2 or 0.3.0-1 toolchain offline")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="rynitive-build-") as tmp:
        try:
            prepare(args.source, Path(tmp))
        except InputMismatch as exc:
            print(f"RTLGym requires commit {PIN}. {exc} Nothing was built.", file=sys.stderr)
            raise SystemExit(2) from None
        print("Reviewed RTLGym 0.3.0 inputs verified.", flush=True)
        if args.check:
            return
        cli = docker_cli()
        endpoint = "npipe:////./pipe/docker_engine" if os.name == "nt" else "unix:///var/run/docker.sock"
        if not cli or not cli.is_file():
            raise SystemExit("Docker CLI unavailable. Install Docker Desktop with Linux containers before building.")
        extra = []
        if args.upgrade:
            # Never ask the registry to resolve a locally named image.
            def installed(tag):
                return subprocess.run([str(cli), "--host", endpoint, "image", "inspect", tag],
                                      stdout=subprocess.DEVNULL).returncode == 0
            base = next((tag for tag in TOOLCHAINS if installed(tag)), None)
            if not base:
                if installed(IMAGE):
                    print("Using the existing project worker. Checking it before launch.")
                    return
                raise SystemExit("No local toolchain available. Check Docker or run Setup-RTLgym.cmd.")
            recipe = Path(tmp) / "Dockerfile"
            original = recipe.read_text()
            recipe.write_text(f"FROM {base}\n" + original[original.index("WORKDIR /opt/worker"):])
            extra = ["--network=none", "--pull=false"]
        status = subprocess.run([str(cli), "--host", endpoint, "build", *extra, "--platform", "linux/amd64",
                                 "--tag", IMAGE, tmp])
        if status.returncode:
            raise SystemExit("Worker image build failed. Check the Docker error above.")
        print("Image built. Run npm run test:rtl to verify tool behavior.")


if __name__ == "__main__":
    main()
