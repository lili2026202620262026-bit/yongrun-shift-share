"""构建静态演练页。每个标签页在浏览器内单独运行 Python 和 SQLite。"""

import argparse
import gzip
import hashlib
import io
import json
import shutil
import tarfile
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
VERSION = "0.28.3"
ARCHIVE = f"pyodide-{VERSION}.tgz"
ASSETS = {
    ARCHIVE: (
        f"https://registry.npmjs.org/pyodide/-/{ARCHIVE}",
        "bc3accb122c2c5d840b26ce56b100a21ab94aea4fe387a5b5c072ec6a88b7a62"),
    "LICENSE-pyodide.txt": (
        f"https://raw.githubusercontent.com/pyodide/pyodide/{VERSION}/LICENSE",
        "1f256ecad192880510e84ad60474eab7589218784b9a50bc7ceee34c2b91f1d5"),
    "LICENSE-CPython.txt": (
        "https://raw.githubusercontent.com/python/cpython/v3.13.2/LICENSE",
        "78b12c3a81360b357002334f0e70ea0e92eebf7a9b358805c03c48484945f3bb"),
}
BACKEND = ("engine.py", "seed.py", "api.py", "assistant_local.py", "balance.py")


def checked(cache, name, url, digest):
    target = cache / name
    if target.is_file():
        data = target.read_bytes()
    else:
        print("Downloading", name, flush=True)
        with urllib.request.urlopen(url, timeout=120) as response:
            data = response.read()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError(f"文件校验失败 {name}")
    if not target.exists():
        with target.open("xb") as file:
            file.write(data)
    return data


def runtime(cache, dest):
    dest.mkdir()
    cache.mkdir(parents=True, exist_ok=True)
    for name, (url, digest) in ASSETS.items():
        data = checked(cache, name, url, digest)
        if name == ARCHIVE:
            with tarfile.open(fileobj=io.BytesIO(data), mode="r:gz") as archive:
                for asset in ("pyodide.js", "pyodide.asm.js", "pyodide-lock.json", "python_stdlib.zip"):
                    (dest / asset).write_bytes(archive.extractfile("package/" + asset).read())
                wasm = archive.extractfile("package/pyodide.asm.wasm").read()
                (dest / "pyodide.asm.wasm.bin").write_bytes(gzip.compress(wasm, compresslevel=6, mtime=0))
        else:
            (dest / name).write_bytes(data)
    # 仅加入本项目使用的 SQLite 扩展，校验值来自固定版本 Pyodide 的锁文件。
    sqlite = json.loads((dest / "pyodide-lock.json").read_bytes())["packages"]["sqlite3"]
    name = sqlite["file_name"]
    url = f"https://cdn.jsdelivr.net/pyodide/v{VERSION}/full/{name}"
    (dest / name).write_bytes(checked(cache, name, url, sqlite["sha256"]))


def build(out, cache):
    out = out.resolve()
    cache = cache.resolve()
    if out.exists() and (not out.is_dir() or any(out.iterdir())):
        raise ValueError("请使用空目录，避免覆盖文件或发布无关内容")
    if out == cache or out in cache.parents:
        raise ValueError("缓存不能放在发布目录内")
    out.mkdir(parents=True, exist_ok=True)
    runtime(cache, out / "runtime")
    with zipfile.ZipFile(out / "services.zip", "w") as archive:
        for name in BACKEND:
            info = zipfile.ZipInfo(name)
            content = (ROOT / "backend" / name).read_bytes().replace(b"\r\n", b"\n")
            archive.writestr(info, content, compress_type=zipfile.ZIP_DEFLATED)
    for file in (ROOT / "web").iterdir():
        if (file.is_file() and not file.is_symlink() and not file.name.startswith(".")
                and file.suffix in (".html", ".css", ".svg", ".js")
                and file.name not in ("worker.js", "runtime.js")):
            shutil.copyfile(file, out / file.name)
    for name in ("worker.js", "runtime.js"):
        shutil.copyfile(ROOT / "online" / name, out / name)
    (out / ".nojekyll").touch()
    print("Built", out)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", required=True, type=Path, help="空的发布目录")
    parser.add_argument("--cache", type=Path, default=Path.home() / ".cache" / "yr-pyodide")
    args = parser.parse_args()
    build(args.out, args.cache)
