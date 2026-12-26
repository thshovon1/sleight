"""Write the release files, using only the Python standard library.

    python3 tools/package.py [output directory, release/ by default]

- Sleight-<version>.zip            the extension, ready to load
- Sleight-<version>-Developer.zip  the extension with its tests, tools and documentation
- a .sha256 file for each

Timestamps and order are fixed, so the same files and zlib version give the same bytes.
"""
import hashlib
import json
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / "sleight"
VERSION = json.loads((APP / "manifest.json").read_text(encoding="utf8"))["version"]
STAMP = (2026, 12, 25, 0, 0, 0)
DOCUMENTS = ["README.md", "CHANGELOG.md", "LICENSE", "package.json", "package-lock.json"]
DIRECTORIES = ["sleight", "tests", "tools", "bench", "docs"]


def archive(target, files, base):
    with zipfile.ZipFile(target, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as out:
        for path in sorted(files):
            if not path.is_file() or path.is_symlink():
                continue
            relative = path.relative_to(base)
            if any(part.startswith(".") or part in {"node_modules", "__pycache__"} for part in relative.parts):
                continue
            info = zipfile.ZipInfo(relative.as_posix(), STAMP)
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            out.writestr(info, path.read_bytes(), compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
    with zipfile.ZipFile(target) as check:
        assert check.testzip() is None
        assert {"manifest.json", "sleight/manifest.json"} & set(check.namelist())
    digest = hashlib.sha256(target.read_bytes()).hexdigest()
    target.with_name(target.name + ".sha256").write_text(f"{digest}  {target.name}\n")
    print(target.name, target.stat().st_size, digest)


if __name__ == "__main__":
    output = Path(sys.argv[1]).resolve() if len(sys.argv) > 1 else ROOT / "release"
    output.mkdir(parents=True, exist_ok=True)
    archive(output / f"Sleight-{VERSION}.zip", APP.rglob("*"), APP)
    work = [ROOT / name for name in DOCUMENTS]
    for directory in DIRECTORIES:
        work.extend((ROOT / directory).rglob("*"))
    archive(output / f"Sleight-{VERSION}-Developer.zip", work, ROOT)
