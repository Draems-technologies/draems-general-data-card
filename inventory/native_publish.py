"""Commit a checked ZIP to a new name on the same volume."""
import os
from pathlib import Path
import shutil


def _copy_new(staged, target):
    """Exclusive fallback for removable media without hard links."""
    created = None
    try:
        # Keep O_EXCL even if the name was free when the scan started.
        with Path(staged).open('rb') as source, open(
            target, 'xb', opener=lambda path, flags: os.open(path, flags, 0o600)
        ) as final:
            created = os.fstat(final.fileno())
            shutil.copyfileobj(source, final, length=1024 * 1024)
            final.flush()
            if os.fstat(final.fileno()).st_size != os.fstat(source.fileno()).st_size:
                raise OSError('Incomplete report copy.')
            os.fsync(final.fileno())
    except BaseException:
        if created is not None:
            try:
                # Do not delete a replacement if the path changed during the copy.
                if os.path.samestat(created, os.stat(target, follow_symlinks=False)):
                    os.unlink(target)
            except FileNotFoundError:
                pass
        raise


def publish_new(staged, target):
    """Never replace an existing report. The caller owns staging cleanup."""
    if os.name == 'nt':
        os.rename(staged, target)  # Windows rename refuses an existing file.
        return
    try:
        os.link(staged, target)
    except FileExistsError:
        raise
    except OSError:
        _copy_new(staged, target)
