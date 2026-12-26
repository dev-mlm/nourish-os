"""Unpack only flat PDF sets into a fresh temporary directory for verification."""
from pathlib import Path
from zipfile import BadZipFile, ZipFile
import io
import re
import sys
import zlib

try:
    with ZipFile(io.BytesIO(sys.stdin.buffer.read())) as archive:
        if sum(item.file_size for item in archive.infolist()) > 256 * 1024 * 1024:
            sys.exit(1)
        for item in archive.infolist():
            if not re.fullmatch(r"manifest\.json|[A-Za-z0-9_-]+\.pdf", item.filename):
                sys.exit(1)
            with (Path(sys.argv[1]) / item.filename).open("xb") as out:
                out.write(archive.read(item))
except (BadZipFile, FileExistsError, RuntimeError, EOFError, zlib.error):
    sys.exit(1)
