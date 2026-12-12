"""Package the native release binary and the notices from its locked Cargo dependencies."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import zipfile


def output(*args):
    return subprocess.check_output(args, text=True).strip()


def main():
    host = next(line.split()[1] for line in output("rustc", "-vV").splitlines()
                if line.startswith("host:"))
    cargo = json.loads(output("cargo", "metadata", "--locked", "--offline",
                              "--format-version", "1", "--filter-platform", host))
    project = next(p for p in cargo["packages"] if p["id"] == cargo["resolve"]["root"])
    root = Path(project["manifest_path"]).parent
    target = Path(cargo["target_directory"])
    exe = target / "release" / ("radx.exe" if os.name == "nt" else "radx")
    version = project["version"]
    if output(exe, "--version").split() != ["RADx", version, "wire=1"]:
        raise SystemExit("Build the matching native release binary before packaging")
    if os.getenv("GITHUB_REF_TYPE") == "tag" and os.getenv("GITHUB_REF_NAME") != f"v{version}":
        raise SystemExit("Release tag must match Cargo.toml")
    dest = target / "dist"
    dest.mkdir(exist_ok=True)
    archive = dest / f"radx-{version}-{host}.zip"
    with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED, strict_timestamps=False) as bundle:
        bundle.write(exe, exe.name)
        for name in ["README.md", "LICENSE", "CHANGELOG.md", "Cargo.lock"]:
            bundle.write(root / name, name)
        for path in sorted((root / "docs").glob("*.md")):
            bundle.write(path, path.relative_to(root))
        for pkg in cargo["packages"]:
            if pkg["id"] == project["id"]:
                continue
            source = Path(pkg["manifest_path"]).parent
            for path in sorted(source.rglob("*")):
                if path.is_file() and path.name.upper().startswith(("LICENSE", "COPYING", "NOTICE")):
                    bundle.write(path, f"licenses/{pkg['name']}-{pkg['version']}/{path.relative_to(source).as_posix()}")
    digest = hashlib.sha256(archive.read_bytes()).hexdigest()
    archive.with_suffix(".zip.sha256").write_text(f"{digest}  {archive.name}\n", encoding="ascii")
    print(archive)
    print(digest)


if __name__ == "__main__":
    main()
