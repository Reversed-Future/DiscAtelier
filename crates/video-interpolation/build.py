"""Offline x64 build. Never stages files into the installed VLC or release tree."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import zipfile

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]
ART = REPO / "artifacts"
OUT = ART / "rife-build"


def verified(path, expected):
    raw = path.read_bytes()
    if hashlib.sha256(raw).hexdigest() != expected:
        raise ValueError(f"Unexpected SHA-256 for {path.name}")
    return raw


def prepare(source, archive):
    OUT.mkdir(parents=True, exist_ok=True)
    for name, sha in json.loads((HERE / "upstream.json").read_text()).items():
        data = verified(source / name, sha)
        if name.endswith(".comp"):
            body = re.sub(b"\n +", b"\n", data[data.index(b"#version"):])
            symbol = Path(name).stem + "_comp_data"
            (OUT / (name + ".hex.h")).write_text(
                f"static const char {symbol}[] = {{" + ",".join(map(str, body)) + "};\n"
            )
        else:
            if name == "rife.h":
                # Grant our Vulkan adapter access only in the pinned build copy.
                if data.count(b"private:") != 1:
                    raise ValueError("Unexpected RIFE header")
                data = data.replace(b"private:", b"private:\n    friend class VideoCompute;")
            if name == "warp.cpp":
                # NCNN 20261020 removed use_shader_pack8. Retain scalar and pack4.
                flag = b"if (opt.use_shader_pack8)"
                if data.count(flag) != 1:
                    raise ValueError("Unexpected warp implementation")
                data = data.replace(flag, b"if (false)")
            (OUT / name).write_bytes(data)
    verified(archive, "5164903c7a3f719196aab81a87c10b9bc2e19e218dfcb4b43023510f2194b385")
    sdk = "ncnn-20261020-windows-vs2019/x64"
    with zipfile.ZipFile(archive) as z:
        for f in z.namelist():
            if f.startswith(sdk + "/"):
                z.extract(f, OUT)
    vlc = ART / "subtitle-vlc-sdk/vlc-3.0.22.tar.xz"
    verified(vlc, "e2cc1cf0ae0902a09da5a37c249a8a4e4b5ec4dc095443b8e1493c6a7cc138ea")
    subprocess.run(["tar", "-xf", vlc, "-C", OUT, "vlc-3.0.22/include"], check=True)
    return OUT / sdk


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="Verified RIFE src directory")
    parser.add_argument("archive", type=Path, help="NCNN Windows VS2019 x64 SDK zip")
    parser.add_argument("--tests", action="store_true", help="Build standalone smoke tests")
    args = parser.parse_args()
    sdk = prepare(args.source, args.archive)
    core = REPO / "target/release/vlc/libvlccore.dll"
    verified(core, "c60bae45e8acad3515294afa3f8e15d541be512622a6e689fc35be60ac4e31a7")
    libs = ["ncnn", "glslang", "SPIRV", "MachineIndependent", "GenericCodeGen",
            "OSDependent", "glslang-default-resource-limits"]
    subprocess.run([
        "cl", "/nologo", "/O2", "/openmp", "/MD", "/EHsc", "/std:c++17",
        "/DNOMINMAX", "/I.", "/I" + str(sdk / "include/ncnn"), HERE / "native/worker.cpp",
        "rife.cpp", "warp.cpp", "/Fe:atelier-rife.exe", "/link",
        "/libpath:" + str(sdk / "lib"), *[lib + ".lib" for lib in libs]
    ], cwd=OUT, check=True)
    subprocess.run([
        "gcc", "-std=gnu11", "-O2", "-Wall", "-shared", "-DHAVE_SSIZE_T",
        "-Ivlc-3.0.22/include", HERE / "native/atelier_rife.c", core, "-lbcrypt",
        "-o", "libatelier_rife_plugin.dll"
    ], cwd=OUT, check=True)
    for name in ("atelier-rife.exe", "libatelier_rife_plugin.dll"):
        print(name, hashlib.sha256((OUT / name).read_bytes()).hexdigest())
    if args.tests:
        for name in ("policy", "lookahead"):
            subprocess.run([
                "gcc", "-std=gnu11", "-Wall", "-O2", HERE / f"tests/{name}.c",
                "-o", f"{name}.exe"
            ], cwd=OUT, check=True)
            subprocess.run([OUT / f"{name}.exe"], cwd=OUT, check=True)
        subprocess.run([
            "cl", "/nologo", "/O2", "/openmp", "/MD", "/EHsc", "/std:c++17",
            "/DNOMINMAX", "/I.", "/I" + str(sdk / "include/ncnn"), HERE / "tests/quality.cpp",
            "rife.obj", "warp.obj", "/Fe:quality.exe", "/link",
            "/libpath:" + str(sdk / "lib"), *[lib + ".lib" for lib in libs]
        ], cwd=OUT, check=True)


if __name__ == "__main__":
    main()
