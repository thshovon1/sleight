"""Write release/Sleight-<version>.zip and its SHA-256, using only the Python standard library.

Timestamps and order are fixed, so the same files and zlib version give the same bytes.
"""
import hashlib
import json
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "sleight"
VERSION = json.loads((APP / "manifest.json").read_text())["version"]


def archive(target, files, base):
    with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as out:
        for path in sorted(files):
            if not path.is_file() or path.is_symlink():
                continue
            relative = path.relative_to(base)
            if any(part.startswith(".") or part in {"node_modules", "__pycache__"} for part in relative.parts):
                continue
            info = zipfile.ZipInfo(relative.as_posix(), (2026, 12, 17, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            out.writestr(info, path.read_bytes(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    with zipfile.ZipFile(target) as check:
        assert check.testzip() is None
        assert "manifest.json" in check.namelist()
    print(target.name, target.stat().st_size, hashlib.sha256(target.read_bytes()).hexdigest())


if __name__ == "__main__":
    out = ROOT / "release"
    out.mkdir(exist_ok=True)
    target = out / f"Sleight-{VERSION}.zip"
    archive(target, APP.rglob("*"), APP)
    digest = hashlib.sha256(target.read_bytes()).hexdigest()
    (out / f"{target.name}.sha256").write_text(f"{digest}  {target.name}\n")
