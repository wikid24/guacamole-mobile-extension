#!/usr/bin/env python3
"""Validate, build, and optionally publish a GitHub release for guac-mobile-ui.jar."""

import argparse
import hashlib
import json
import os
import pathlib
import shutil
import subprocess
import sys
import zipfile

ROOT = pathlib.Path(__file__).resolve().parent
EXT_DIR = ROOT / "ext"
DEFAULT_OUT = ROOT / "guac-mobile-ui.jar"
LOCAL_ENV = ROOT / "dev" / ".env.local"


def read_local_env_var(name: str) -> str | None:
    if os.environ.get(name):
        return os.environ[name]
    if not LOCAL_ENV.is_file():
        return None
    for raw in LOCAL_ENV.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        if k.strip() == name:
            return v.strip().strip('"').strip("'")
    return None


def deploy_jar(jar_path: pathlib.Path, deploy_dir: pathlib.Path) -> None:
    if not deploy_dir.is_dir():
        sys.exit(f"Error: deploy directory not reachable: {deploy_dir}")
    dest = deploy_dir / jar_path.name
    shutil.copy2(jar_path, dest)
    print(f"Copied:  {dest}")


def run(cmd: list[str], capture: bool = False) -> subprocess.CompletedProcess:
    return subprocess.run(
        cmd,
        cwd=ROOT,
        check=True,
        text=True,
        capture_output=capture,
    )


def build_jar(out_path: pathlib.Path) -> pathlib.Path:
    manifest_path = EXT_DIR / "guac-manifest.json"
    if not manifest_path.is_file():
        sys.exit(f"Error: missing {manifest_path}")

    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        sys.exit(f"Error: invalid JSON in {manifest_path}: {exc}")

    for field in ("guacamoleVersion", "name", "namespace"):
        if not manifest.get(field):
            sys.exit(f"Error: guac-manifest.json is missing required field '{field}'")

    js_files = manifest.get("js", [])
    css_files = manifest.get("css", [])
    entries = ["guac-manifest.json", *css_files, *js_files]

    for rel in entries:
        file_path = EXT_DIR / rel
        if not file_path.is_file():
            sys.exit(f"Error: file listed in manifest not found: {file_path}")
        if file_path.stat().st_size == 0:
            sys.exit(f"Error: file is empty: {file_path}")

    node = shutil.which("node")
    if node:
        for rel in js_files:
            run([node, "--check", str(EXT_DIR / rel)])
        print("JS syntax check: OK (node --check)")
    else:
        print("JS syntax check: skipped locally (node not installed; runs in GitHub Actions)")

    out_path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(out_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for rel in entries:
            zf.write(EXT_DIR / rel, arcname=rel)

    with zipfile.ZipFile(out_path, "r") as zf:
        bad = zf.testzip()
        if bad is not None:
            sys.exit(f"Error: corrupt entry in JAR: {bad}")
        jar_entries = zf.namelist()

    sha256 = hashlib.sha256(out_path.read_bytes()).hexdigest()
    size_kb = out_path.stat().st_size / 1024
    print(f"Built:   {out_path} ({size_kb:.1f} KB)")
    print(f"Entries: {', '.join(jar_entries)}")
    print(f"SHA-256: {sha256}")
    return out_path


def publish_release(tag: str, notes: str | None = None) -> None:
    if not tag.startswith("v"):
        sys.exit("Error: release tag must start with 'v' (for example: v1.0.2).")

    status = run(["git", "status", "--porcelain"], capture=True).stdout.strip()
    if status:
        sys.exit(
            "Error: uncommitted changes detected. Commit your changes first, then re-run:\n"
            "  git add -A && git commit -m \"Prepare release\"\n"
            f"  python build.py --release {tag}"
        )

    existing = run(["git", "tag", "-l", tag], capture=True).stdout.strip()
    if existing:
        sys.exit(f"Error: tag '{tag}' already exists locally. Pick a new version tag.")

    print(f"Pushing current branch and tag '{tag}' to origin...")
    run(["git", "push", "origin", "HEAD"])
    if notes:
        run(["git", "tag", "-a", tag, "-m", notes])
    else:
        run(["git", "tag", tag])
    run(["git", "push", "origin", tag])
    print(
        f"\nTag '{tag}' pushed! GitHub Actions is now building and publishing guac-mobile-ui.jar:\n"
        "  https://github.com/wikid24/guacamole-mobile-extension/releases"
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Build and test guac-mobile-ui.jar.")
    parser.add_argument(
        "-o",
        "--output",
        type=pathlib.Path,
        default=DEFAULT_OUT,
        help="Output .jar path (default: ./guac-mobile-ui.jar)",
    )
    parser.add_argument(
        "--deploy-dir",
        type=pathlib.Path,
        default=None,
        help="Optional directory to copy the built .jar to (defaults to GUAC_DEPLOY_DIR env / dev/.env.local)",
    )
    parser.add_argument(
        "--no-deploy",
        action="store_true",
        help="Skip copying the built .jar to GUAC_DEPLOY_DIR",
    )
    parser.add_argument(
        "--release",
        metavar="TAG",
        help="After a successful build, push commits and tag TAG (e.g. v1.0.2) to publish on GitHub",
    )
    parser.add_argument(
        "--notes",
        metavar="TEXT",
        help="Optional release notes stored in an annotated git tag for GitHub Releases",
    )
    args = parser.parse_args()

    built_jar = build_jar(args.output.resolve())
    if not args.no_deploy:
        deploy_target = args.deploy_dir
        if deploy_target is None:
            env_dir = read_local_env_var("GUAC_DEPLOY_DIR")
            if env_dir:
                deploy_target = pathlib.Path(env_dir)
        if deploy_target is not None:
            deploy_jar(built_jar, deploy_target)

    if args.release:
        publish_release(args.release, args.notes)


if __name__ == "__main__":
    main()
