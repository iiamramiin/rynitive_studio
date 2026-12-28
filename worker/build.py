"""Build from a small hash-checked subset of RTLgym 4e714b7. No project mounts."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
DEFAULT = HERE.parent.parent / "rtlgym"
IMAGE = "rynitive-rtlgym:0.3.0-1"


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
        path = (source / name).resolve(strict=True)
        if not path.is_relative_to(source.resolve()):
            raise ValueError(f"External source path: {name}")
        data = path.read_bytes().replace(b"\r\n", b"\n")
        if hashlib.sha256(data).hexdigest() != expected:
            raise ValueError(f"Use the reviewed RTLgym commit 4e714b7. Unexpected contents of {name}.")
        dest = target / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(data)
    for name in ("Dockerfile", "bridge.py"):
        (target / name).write_bytes((HERE / name).read_bytes().replace(b"\r\n", b"\n"))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", default=DEFAULT, type=Path)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="rynitive-build-") as tmp:
        prepare(args.source, Path(tmp))
        print("Reviewed RTLgym 0.3.0 inputs verified.", flush=True)
        if args.check:
            return
        cli = docker_cli()
        endpoint = "npipe:////./pipe/docker_engine" if os.name == "nt" else "unix:///var/run/docker.sock"
        if not cli or not cli.is_file():
            raise SystemExit("Docker CLI unavailable. Install Docker Desktop with Linux containers before building.")
        subprocess.run([str(cli), "--host", endpoint, "build", "--platform", "linux/amd64",
                        "--tag", IMAGE, tmp], check=True)
        print("Image built. Run npm run test:rtl to verify tool behavior.")


if __name__ == "__main__":
    main()
