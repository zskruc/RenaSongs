"""Read-only local release check. Supply the previous trusted APK for an upgrade comparison."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import zipfile

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = "com.zskruc.resonus.glasspreview"
# Public signing-certificate fingerprint, verified against 245. Never load a private key here.
CERTIFICATE = "fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def tool(name):
    for env in ["ANDROID_HOME", "ANDROID_SDK_ROOT"]:
        if os.getenv(env):
            base = Path(os.environ[env]) / "build-tools"
            candidates = [p for p in base.glob("*/" + name) if re.fullmatch(r"\d+(?:\.\d+)+", p.parent.name)]
            if candidates:
                return max(candidates, key=lambda p: tuple(map(int, p.parent.name.split("."))))
    require(shutil.which(name), "Set ANDROID_HOME or add " + name + " to PATH")
    return name


def run(*cmd):
    return subprocess.check_output(cmd, cwd=ROOT, text=True).strip()


def inspect(path):
    path = path.resolve(strict=True)
    badging = run(tool("aapt"), "dump", "badging", path)
    match = re.search(r"^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'", badging, re.M)
    require(match and match[1] == PACKAGE, "Wrong application ID")
    certs = run(tool("apksigner"), "verify", "--print-certs", path)
    # Build Tools 35/36 label by index, 37 also labels by signature scheme.
    # Require every listed signer to match, including across signature schemes.
    rows = [line.strip() for line in certs.splitlines() if "certificate SHA-256 digest:" in line]
    require(bool(rows), "apksigner returned no signer certificates")
    for line in rows:
        signer = re.fullmatch(r"(?:Signer #\d+|V\d+(?:\.\d+)? Signer(?: #\d+)?:) certificate SHA-256 digest: ([0-9a-fA-F]{64})", line)
        require(signer and signer[1].lower() == CERTIFICATE, "APK certificate differs from trusted RenaSongs")
    return int(match[2]), match[3]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("apk", type=Path)
    parser.add_argument("--previous", type=Path, required=True)
    parser.add_argument("--bundle", type=Path, help="Compare the exact Hermes payload with this local build")
    args = parser.parse_args()
    app = json.loads((ROOT / "app.json").read_text())["expo"]
    code, version = inspect(args.apk)
    old_code, old_version = inspect(args.previous)
    require(code == app["android"]["versionCode"] and version == app["version"], "Version does not match app.json")
    require(code > old_code and version != old_version, "Expected a new version and a higher Android versionCode")
    expected = f"RenaSongs-v{version}-code{code}-arm64-v8a.apk"
    require(args.apk.name == expected, "Name the release file " + expected)
    with zipfile.ZipFile(args.apk) as archive:
        require(archive.testzip() is None, "Damaged APK")
        abis = {name.split("/")[1] for name in archive.namelist() if name.startswith("lib/") and name.endswith(".so")}
        require(abis == {"arm64-v8a"} and "lib/arm64-v8a/libreactnative.so" in archive.namelist(), "Unexpected native libraries")
        bundle = archive.read("assets/index.android.bundle")
        require(bundle, "Missing application code")
        if args.bundle:
            require(bundle == args.bundle.read_bytes(), "Stale JavaScript bundle")
    digest = hashlib.sha256(args.apk.read_bytes()).hexdigest()
    checksum = Path(str(args.apk) + ".sha256")
    require(checksum.read_text().split() == [digest, expected], "Checksum file does not match")
    print(json.dumps(dict(apk=expected, version=version, code=code, previous=old_code, applicationId=PACKAGE,
                          abi="arm64-v8a", bytes=args.apk.stat().st_size, sha256=digest, certificate=CERTIFICATE,
                          hermesSha256=hashlib.sha256(bundle).hexdigest(),
                          head=run("git", "rev-parse", "HEAD"), uncommitted=bool(run("git", "status", "--porcelain"))), indent=2))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError, subprocess.CalledProcessError, zipfile.BadZipFile) as error:
        print("APK verification failed:", error, file=sys.stderr)
        sys.exit(1)
