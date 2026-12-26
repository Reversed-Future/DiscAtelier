"""Exercise unmodified Windows installers only on disposable GitHub-hosted runners."""
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import time
import winreg

if os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted" or os.environ.get("GITHUB_ACTIONS") != "true":
    raise SystemExit("Requires a fresh GitHub-hosted Windows runner")

temp = Path(os.environ["RUNNER_TEMP"])
libraries = [Path(os.environ["LOCALAPPDATA"]) / name / "library.sqlite3"
             for name in ("DiscAtelier", "com.reversedfuture.discatelier")]
key = r"Software\Reversed-Future\DiscAtelier"
target = os.environ["TARGET"]
origins = os.environ["ORIGIN"].split("-to-")
package = os.environ["PACKAGE"]
if any(path.exists() for path in libraries):
    raise RuntimeError("Expected a clean Windows profile")


def install(version, kind):
    installer = temp / f"DiscAtelier_{version}_x64-{kind}.exe"
    args = ["/P", "/UPDATE"] if kind == "update" else ["/S"]
    subprocess.run([installer, *args], check=True, timeout=240)
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key) as reg:
        path = Path(winreg.QueryValue(reg, None)) / "discatelier-desktop.exe"
    installed = subprocess.check_output([
        "pwsh", "-NoProfile", "-Command",
        "(Get-Item -LiteralPath $env:APP_EXE).VersionInfo.ProductVersion"
    ], env={**os.environ, "APP_EXE": str(path)}, text=True).strip()
    assert version == installed, (installed, version)
    print("Installed", version, kind, hashlib.sha256(path.read_bytes()).hexdigest(), flush=True)
    return path


def launch(path, expected):
    env = {**os.environ, "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS":
           "--force-renderer-accessibility"}
    proc = subprocess.Popen([path], cwd=path.parent, env=env)
    try:
        time.sleep(7)
        print("Process", proc.pid, "exit", proc.poll(), "database locations",
              [p.parent.name for p in libraries if p.exists()], flush=True)
        if proc.poll() is not None:
            raise RuntimeError(f"Early exit: {proc.returncode:#x}")
        subprocess.run(["pwsh", "-NoProfile", "-File", Path(__file__).with_name("window.ps1"),
                        str(proc.pid), expected], check=True, timeout=65)
        assert proc.poll() is None
    except Exception:
        subprocess.run(["pwsh", "-NoProfile", "-Command", """
            Get-Process discatelier-desktop,msedgewebview2 -ErrorAction SilentlyContinue |
                Select-Object Id,MainWindowTitle,Responding
            Get-WinEvent -FilterHashtable @{LogName='Application';Level=2;StartTime=(Get-Date).AddMinutes(-3)} -MaxEvents 4 -ErrorAction SilentlyContinue |
                Select-Object -ExpandProperty Message | Select-Object -First 12
            Get-ChildItem "$env:LOCALAPPDATA/DiscAtelier/logs" -File -ErrorAction SilentlyContinue |
                ForEach-Object { Get-Content $_.FullName -Tail 6 }
        """])
        raise
    finally:
        # Only terminate the process started on this disposable VM, never a process by name.
        proc.terminate()
        proc.wait(timeout=15)
        time.sleep(3)


def snapshot():
    with sqlite3.connect(library.as_uri() + "?mode=ro", uri=True) as db:
        assert db.execute("pragma integrity_check").fetchall() == [("ok",)]
        assert not db.execute("pragma foreign_key_check").fetchall()
        return [db.execute("select * from " + name + " order by 1").fetchall()
                for name in ("schema_migrations", "works", "editions", "media",
                             "copies", "purchases", "edition_tags", "tag_presets")]


def check_components(root):
    # Mirror the 0.8.0 updater's content checks against the installed components.
    required = json.loads((temp / "latest.json").read_text(encoding="utf8"))["compact"]["requires"]
    assert required and set(required) <= {"mpv", "netease-runtime", "vlc", "jre", "whisper"}
    for group, expected in required.items():
        directory = root / group
        entries = {p.relative_to(directory).as_posix(): p for p in directory.rglob("*") if p.is_file()}
        tree = hashlib.sha256()
        for name, path in sorted(entries.items()):
            if group == "vlc" and name in ("libaacs.dll", "libbdplus.dll"):
                continue
            tree.update(name.encode() + b"\0")
            tree.update(hashlib.sha256(path.read_bytes()).digest())
        assert tree.hexdigest() == expected, group
        print("Verified installed component", group, flush=True)


app = install(origins[0], "setup")
launch(app, "home")
library, = [path for path in libraries if path.exists()]
settings = library.parent / "playback-settings.json"
preferences = dict(smtcEnabled=False, mpvExecutable="", makeMkvLibrary="", vlcLibrary="", makeMkvFallback=False)
settings.write_text(json.dumps(preferences), encoding="utf8")
with sqlite3.connect(library) as db:
    db.executescript("""
        INSERT INTO works VALUES ('w','music','UpgradeSample','Artist');
        INSERT INTO editions(id,work_id,edition_label,barcode,catalog_number)
          VALUES ('e','w','Sample','','');
        INSERT INTO media VALUES ('m','e',1,'cd','CD');
        INSERT INTO copies VALUES ('c','e','owned','2026-01-01T00:00:00Z','','','',1);
        INSERT INTO purchases VALUES ('c','100','CNY','','');
        INSERT INTO edition_tags VALUES ('e',0,'SampleTag');
        INSERT INTO tag_presets VALUES ('SampleTag');
    """)
db.close()
before = snapshot()
origin_core = tuple(map(int, origins[0].split("-", 1)[0].split(".")))
if origin_core <= (0, 9, 3):
    assert len(before[0]) == {"0.9.1": 27, "0.9.2": 28, "0.9.3": 28}.get(origins[-1], 22)
else:
    scripts = sorted(Path("crates/storage-sqlite/migrations").glob("*.sql"))
    assert 28 <= len(before[0]) <= len(scripts)
    for script, (number, checksum) in zip(scripts[28:], before[0][28:]):
        assert number == int(script.name.split("_")[0]) and checksum == hashlib.sha256(script.read_bytes()).hexdigest()
print("Original migration 22:", before[0][21], flush=True)
launch(app, "collection")
if len(origins) == 2:
    assert install(origins[1], "setup") == app
    launch(app, "migration-error")
    assert snapshot() == before
if target:
    target_core = tuple(map(int, target.split("-", 1)[0].split(".")))
    verify_reuse = package == "update" and origin_core >= (0, 7, 1)
    if verify_reuse:
        check_components(app.parent)
    assert install(target, package) == app
    if verify_reuse:
        check_components(app.parent)
    if target_core >= (0, 8, 1):
        plugin = app.parent / "vlc/plugins/stream_filter/libatelier_playlist_seek_plugin.dll"
        print("Installed VLC playlist filter SHA256", hashlib.sha256(plugin.read_bytes()).hexdigest(), flush=True)
    if target_core >= (0, 8, 0):
        runtime = app.parent / "whisper"
        for backend in ("cpu", "vulkan"):
            assert (runtime / f"atelier-speech-{backend}.exe").stat().st_size > 0
        sample = (runtime / "benchmark.pcm").read_bytes()
        assert len(sample) == 384000
        result = subprocess.run([runtime / "atelier-speech-cpu.exe", runtime / "ggml-silero-v5.1.2.bin", "en", "vad"],
                                input=(len(sample) // 2).to_bytes(4, "little") + bytes(4) + sample,
                                capture_output=True, check=True, timeout=30)
        assert result.stdout.splitlines()[1].startswith(b"speech:")
        print("Verified speech workers and Silero on bundled sample", flush=True)
    if target_core > (0, 7, 1):
        models = app.parent / "bundled-models" / "rife-v4.6"
        for filename, digest in {
            "flownet.param": "724569596bcd1e7b9fa50455c604777ebed99746d2ef40aa86e31b5725f1053c",
            "flownet.bin": "f334ed2260149ce0188a6dcf049844e8b0cdd912e01cbcfb63553157d2508958",
        }.items():
            assert hashlib.sha256((models / filename).read_bytes()).hexdigest() == digest, filename
        print("Bundled RIFE v4.6 verified", package, flush=True)
    expected = list(before[0])
    if target_core > (0, 8, 2):
        scripts = sorted(Path("crates/storage-sqlite/migrations").glob("*.sql"))
        for script in scripts[len(expected):]:
            version = int(script.name.split("_")[0])
            assert version == len(expected) + 1
            expected.append((version, hashlib.sha256(script.read_bytes()).hexdigest()))
    for _ in range(2):
        launch(app, "collection")
        after = snapshot()
        assert after[0] == expected
        assert after[1:] == before[1:]
        stored = json.loads(settings.read_text(encoding="utf8"))
        assert all(stored[k] == v for k, v in preferences.items())
    print("Upgrade and restart passed. Migrations verified, collection, tags and purchase unchanged.")
