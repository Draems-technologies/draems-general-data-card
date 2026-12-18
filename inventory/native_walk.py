"""Read-only, descriptor-based enumeration adapted from TGDC Data Card 1.6.0.
See LICENSE.txt and DESKTOP-NOTICE.txt in the staged application.
"""
from collections import Counter, defaultdict
from contextlib import contextmanager
import os
import stat
import time

import formatspec
import portable
from profiler import open_nofollow
from spec_taxonomy import is_sensitive_path


class Item(formatspec.Entry):
    __slots__ = ('offline','inferred_mbox')


def offline(info):
    # macOS SF_DATALESS. Windows OFFLINE, RECALL_ON_OPEN, RECALL_ON_DATA_ACCESS.
    return bool(getattr(info, 'st_flags', 0) & 0x40000000 or
                getattr(info, 'st_file_attributes', 0) & (0x1000 | 0x40000 | 0x400000))


class RecheckEntry:
    """Independent enumeration API for the second look at the same OS view."""
    def __init__(self, fd, parent, name):
        self.fd=fd
        self.name=name
        self.path=os.path.join(str(parent),name)
        self._info=None

    def stat(self, *, follow_symlinks):
        if follow_symlinks:
            raise ValueError('Links are excluded.')
        if self._info is None:
            self._info=(os.lstat(self.path) if portable.WINDOWS else
                        os.stat(self.name,dir_fd=self.fd,follow_symlinks=False))
        return self._info

    def is_symlink(self):
        return stat.S_ISLNK(self.stat(follow_symlinks=False).st_mode)


@contextmanager
def child_entries(fd, directory, verifying):
    target=portable.scandir_target(fd,directory)
    if verifying:
        names=os.listdir(target)
        yield (RecheckEntry(fd,directory,name) for name in names)
    else:
        with os.scandir(target) as entries:
            yield entries


class Listing:
    def __init__(self, emit, on_issue):
        self.emit, self.on_issue = emit, on_issue
        self.folders = {}
        self.stats = Counter()
        self.entries = []
        self.bytes = 0
        self.recheck = None

    def scan(self, roots, verifying=False):
        if len(roots) != 1 or (not verifying and not roots[0].is_dir()):
            raise ValueError('Select one folder.')
        root = roots[0]
        if is_sensitive_path((root.name,)):
            raise ValueError('Select an ordinary folder.')
        pending = [(root, '')]
        files, stats = self.entries, self.stats
        phase = 'verifying' if verifying else 'listing'
        last = 0
        while pending:
            directory, relative = pending.pop()
            if time.monotonic() - last >= .4:
                self.emit(phase, files=len(files), folders=len(self.folders), bytes=self.bytes)
                last = time.monotonic()
            any_entry, bad = False, False
            try:
                fd = open_nofollow(directory, directory=True)
                try:
                    with child_entries(fd,directory,verifying) as entries:
                        for item in entries:
                            any_entry = True
                            name = item.name
                            child = relative + '/' + name if relative else name
                            try:
                                if portable.is_link_entry(item):
                                    stats['symlinks'] += 1
                                    continue
                                if name.startswith('.') or portable.hidden_entry(item):
                                    stats['hidden_entries'] += 1
                                    continue
                                info = portable.entry_stat(item)
                            except OSError:
                                stats['unreadable_entries'] += 1
                                self.on_issue('File metadata unavailable',child)
                                bad = True
                                continue
                            if portable.is_link_stat(info):
                                stats['symlinks'] += 1
                                continue
                            protected = is_sensitive_path((name,))
                            if stat.S_ISDIR(info.st_mode):
                                if protected:
                                    stats['credential_folders'] += 1
                                elif offline(info):
                                    self.folders[child] = 'Online only'
                                    stats['unreadable_folders'] += 1
                                    stats['offline_folders'] += 1
                                    self.on_issue('Online-only folder',child)
                                else:
                                    pending.append((directory / name, child))
                            elif stat.S_ISREG(info.st_mode):
                                entry = Item(0, child, str(directory / name), info.st_size, info.st_mtime_ns,
                                             *portable.identity(info)[:2], protected)
                                entry.offline = offline(info)
                                files.append(entry)
                                self.bytes += entry.size
                                if protected:
                                    stats['protected'] += 1
                                elif entry.offline:
                                    stats['offline'] += 1
                                    self.on_issue('Online-only file',child)
                                if len(files) % 512 == 0 and time.monotonic() - last >= .4:
                                    self.emit(phase, files=len(files), folders=len(self.folders), bytes=self.bytes)
                                    last = time.monotonic()
                            else:
                                stats['special_files'] += 1
                finally:
                    os.close(fd)
            except OSError as exc:
                stats['unreadable_folders'] += 1
                reason = 'Access denied' if isinstance(exc, PermissionError) and not any_entry else 'Listing incomplete'
                self.folders[relative] = reason
                self.on_issue(reason,relative)
                continue
            self.folders[relative] = 'Listing incomplete' if bad else 'Listed' if any_entry else 'Empty'
        files.sort(key=lambda e:e.rel)
        if not verifying:
            stats['orphan_volumes'] += formatspec.assign_parts([e for e in files if not e.credential and not e.offline])
        self.emit(phase, files=len(files), folders=len(self.folders), bytes=self.bytes)
        return files, stats

    def verify(self, roots):
        """Check the observed tree again, without following links or reopening file data."""
        check = Listing(self.emit, self.on_issue)
        check.scan(roots, verifying=True)
        if check.folders.get('') not in ('Listed','Empty') and not check.entries:
            self.recheck=dict(files=None,bytes=None,subfolders=None)
            self.on_issue('The selected folder could not be listed again','')
            return Counter(selection_unavailable=1)
        self.recheck=dict(files=len(check.entries),bytes=check.bytes,subfolders=len(check.folders)-1)
        prior = {e.rel:e for e in self.entries}
        changes = Counter()
        for item in check.entries:
            original = prior.pop(item.rel,None)
            if original is None:
                changes['added'] += 1
                self.on_issue('New file since listing',item.rel)
            elif (item.size,item.mtime_ns,item.dev,item.ino,item.offline) != (
                    original.size,original.mtime_ns,original.dev,original.ino,original.offline):
                changes['changed'] += 1
                self.on_issue('File changed since listing',item.rel)
        for name in prior:
            changes['missing'] += 1
            self.on_issue('File no longer listed',name)
        for name in set(self.folders) | set(check.folders):
            if self.folders.get(name) != check.folders.get(name):
                changes['folders_changed'] += 1
                self.on_issue('Folder listing changed',name)
        for key in ('hidden_entries','credential_folders','special_files','symlinks','unreadable_entries'):
            diff=abs(self.stats[key]-check.stats[key])
            if diff:
                changes['exclusion_or_error_count_delta']+=diff
        return changes


# One process per selection. Never pass a private path or a digest to the UI
# through the report tables. The observer sees the same rows as native spec.json.
_active = None


@contextmanager
def observe_formats():
    global _active
    if _active is not None:
        raise RuntimeError('Another native scan is active.')
    _active = defaultdict(lambda:[0,0,0,0,set(),0])
    try:
        yield _active
    finally:
        _active = None


def record_format(category, label, size, sha, inside):
    if _active is not None:
        slot = _active[label,category]
        idx = 2 if inside else 0
        slot[idx] += 1
        slot[idx+1] += size
        if sha:
            slot[4].add(sha)
            slot[5] += 1
