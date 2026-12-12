"""Scan tracked Git blobs or a proposed source ZIP. Never print matching contents."""

import argparse
import io
from pathlib import Path, PurePosixPath
import re
import subprocess
from zipfile import ZipFile

from PIL import Image


CREDENTIAL = re.compile(
    rb"AIza[0-9A-Za-z_-]{35}|AQ\.[0-9A-Za-z_-]{25,}|ya29\.[A-Za-z0-9_.-]{20,}|"
    rb"-----BEGIN (?:RSA |EC |OPENSSH |ENCRYPTED )?PRIVATE KEY-----|"
    rb"(?:gh[pousr]_|github_pat_)[a-zA-Z0-9_]{20,}|AKIA[A-Z0-9]{16}|"
    rb"sk-(?:proj-)?[a-zA-Z0-9_-]{30,}|[\"']type[\"']\s*:\s*[\"']service_account[\"']"
)
PRIVATE_DIRS = {".git", ".tools", ".venv", "__pycache__", "node_modules", "recordings", "artifacts"}
PRIVATE_FILES = {"application_default_credentials.json", "credentials.db", ".netrc", ".npmrc",
                 ".pypirc", "id_rsa", "id_ed25519"}


def git(*args):
    return subprocess.check_output(["git", *args])


def inspect_entry(name, data):
    path = PurePosixPath(name)
    if (PRIVATE_DIRS.intersection(path.parts) or path.name in PRIVATE_FILES or
        path.name.startswith(".env") and path.name != ".env.example" or
        path.suffix.lower() in {".pem", ".key", ".log", ".har", ".webm", ".mp4", ".wav", ".sqlite", ".db"}):
        raise SystemExit(f"Review private artifact path: {name}")
    if CREDENTIAL.search(data):
        raise SystemExit(f"Review credential signature in: {name}")
    if path.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp"}:
        with Image.open(io.BytesIO(data)) as image:
            # GPS, camera owner, camera body serial number, lens serial number.
            if {34853, 42032, 42033, 42037}.intersection(image.getexif()):
                raise SystemExit(f"Review private photo metadata in: {name}")
        return 1
    return 0


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--zip", type=Path, help="Scan the actual ZIP upload.")
    parser.add_argument("--history", action="store_true", help="Check reachable historical blobs for credential signatures.")
    args = parser.parse_args()
    photos = 0
    if args.zip:
        with ZipFile(args.zip) as archive:
            names = [n for n in archive.namelist() if not n.endswith("/")]
            for name in names:
                photos += inspect_entry(name, archive.read(name))
    else:
        names = git("ls-files", "-z").decode().rstrip("\0").split("\0")
        for name in names:
            photos += inspect_entry(name, git("show", ":" + name))
    print(f"Scanned {len(names)} files, including {photos} raster images. No flagged paths, credential signatures or private photo tags.")
    if args.history:
        objects = {line.split(b" ", 1)[0] for line in git("rev-list", "--objects", "--all").splitlines()}
        types = subprocess.check_output(["git", "cat-file", "--batch-check"], input=b"\n".join(objects)+b"\n")
        blobs = [row.split()[0].decode() for row in types.splitlines() if row.split()[1] == b"blob"]
        for oid in blobs:
            if CREDENTIAL.search(git("cat-file", "blob", oid)):
                raise SystemExit(f"Review historical blob {oid}")
        print(f"Checked {len(blobs)} unique historical blobs. No credential signatures found.")


if __name__ == "__main__":
    main()
