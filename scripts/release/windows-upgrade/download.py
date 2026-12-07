"""Stage only verified NSIS assets from the current repository on a hosted runner."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess

repo = os.environ["GITHUB_REPOSITORY"]
target = os.environ["TARGET"]
root = Path(os.environ["RUNNER_TEMP"])
if target and not re.fullmatch(r"\d+\.\d+\.\d+", target):
    raise ValueError("Invalid target version")


def api(path):
    return ["gh", "api", f"repos/{repo}/{path}"]


releases = json.loads(subprocess.check_output(api("releases?per_page=100")))


def fetch(version, kind):
    release, = [r for r in releases if r["tag_name"] == f"v{version}"]
    if version == target and not release["draft"]:
        raise ValueError("The target must be a draft")
    name = f"DiscAtelier_{version}_x64-{kind}.exe"
    asset, = [a for a in release["assets"] if a["name"] == name]
    dest = root / name
    with dest.open("xb") as out:
        subprocess.run(api(f"releases/assets/{asset['id']}") +
                       ["-H", "Accept: application/octet-stream"], stdout=out, check=True)
    with dest.open("rb") as data:
        digest = hashlib.file_digest(data, "sha256").hexdigest()
    if asset["digest"] != "sha256:" + digest or asset["size"] != dest.stat().st_size:
        raise ValueError(f"Asset mismatch: {name}")
    print(name, digest, flush=True)
    if version == target and kind == "update":
        manifest, = [a for a in release["assets"] if a["name"] == "latest.json"]
        data = subprocess.check_output(api(f"releases/assets/{manifest['id']}") +
                                       ["-H", "Accept: application/octet-stream"])
        assert manifest["digest"] == "sha256:" + hashlib.sha256(data).hexdigest()
        info = json.loads(data)
        assert info["version"] == version and info["compact"]["url"] == asset["url"]
        (root / "latest.json").write_bytes(data)


for origin in os.environ["ORIGIN"].split("-to-"):
    fetch(origin, "setup")
if target:
    fetch(target, os.environ["PACKAGE"])
