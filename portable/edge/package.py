"""Reproduce the Windows desktop build and extract it under a new folder.

The desktop page and the public questionnaire share almost all their bytes.
The versioned recipe stores only literal text or [offset, length] pairs from
the exact verified public HTML. Nothing in that file is evaluated by Python.
"""
import argparse
import hashlib
import json
from pathlib import Path
import shutil
import sys
from zipfile import ZipFile

HERE = Path(__file__).resolve().parent
PORTABLE = HERE.parent
sys.path.insert(0, str(PORTABLE))
import assemble
from verify import inspect

RECIPE = HERE/'desktop.json'


def sha(data):
    return hashlib.sha256(data).hexdigest()


def require(ok, message):
    if not ok:
        raise ValueError(message)


def make_recipe(released, desktop, receipt):
    ref = assemble.RELEASES['general']
    version = ref['tag'].split('-v')[-1]
    require(released.name == 'Draems-assessment-'+version+'.html', 'Use the versioned public questionnaire.')
    source, target = released.read_bytes(), desktop.read_bytes()
    checks = json.loads(receipt.read_bytes())
    require(checks['html_sha256'] == sha(target), 'Wrong desktop page.')
    require(checks['scanners'] == {k: v['sha256'] for k, v in assemble.RELEASES.items()}, 'Wrong scanners.')
    require(all(i['sha256'].encode() in source for i in assemble.RELEASES.values()), 'Wrong questionnaire.')
    require(b'/archive-start' not in source and b'/archive-start' in target and b'/intake/api/' not in target, 'Wrong editions.')
    # The common UTF-8 header and footer are copied, the two compiled program
    # bodies are ASCII. Stop literal runs only on complete character boundaries.
    width = 24
    chunks = {source[i:i+width]: i for i in range(0, len(source), width)}
    parts = []
    pos = start = 0
    while pos < len(target):
        match = chunks.get(target[pos:pos+width])
        if match is None or target[pos] & 192 == 128 or pos+width > len(target):
            pos += 1
            continue
        end = width
        while pos+end+4096 <= len(target) and source[match+end:match+end+4096] == target[pos+end:pos+end+4096]:
            end += 4096
        while match+end < len(source) and pos+end < len(target) and source[match+end] == target[pos+end]:
            end += 1
        while pos+end < len(target) and target[pos+end] & 192 == 128:
            end -= 1
        if start < pos:
            parts.append(target[start:pos].decode('utf-8'))
        parts.append([match, end])
        pos += end
        start = pos
    if start < len(target):
        parts.append(target[start:].decode('utf-8'))
    data = {'questionnaire': {'url': ref['url'].rsplit('/', 1)[0]+'/'+released.name, 'sha256': sha(source)},
            'windows': checks, 'page': parts}
    require(rebuild(source, data) == target, 'Desktop reconstruction failed.')
    RECIPE.write_bytes((json.dumps(data, ensure_ascii=True, indent=1)+'\n').encode())


def rebuild(source, recipe):
    require(sha(source) == recipe['questionnaire']['sha256'], 'Questionnaire checksum mismatch.')
    out = bytearray()
    for entry in recipe['page']:
        if isinstance(entry, str):
            out.extend(entry.encode('utf-8'))
        else:
            offset, length = entry
            require(0 <= offset < offset+length <= len(source), 'Invalid slice.')
            out.extend(source[offset:offset+length])
        require(len(out) < 8*1024*1024, 'Page too large.')
    require(sha(out) == recipe['windows']['html_sha256'], 'Desktop checksum mismatch.')
    return out


def build(work, cache):
    require(__debug__, 'Enable assertions for package verification.')
    work.mkdir(parents=True, exist_ok=False)
    cache.mkdir(parents=True, exist_ok=True)
    data = json.loads(RECIPE.read_bytes())
    expected = data['windows']
    inputs = work/'inputs'
    inputs.mkdir()
    for item in ['Start Draems.cmd', 'releases.json', 'runtime.json', 'service.py']:
        shutil.copyfile(PORTABLE/item, inputs/item)
    page = rebuild(assemble.source(data['questionnaire'], cache), data)
    (inputs/'assessment.html').write_bytes(page)
    assemble.ROOT = inputs
    stage = work/'build'
    measured = assemble.build(stage, cache)
    for key in ['scanners', 'html_sha256', 'engine_sha256', 'files', 'manifest_sha256', 'zip_sha256']:
        require(expected[key] == measured[key], 'The release differs at '+key+'.')
    archive = stage/'Draems Assessment for Windows.zip'
    verification = work/'Verification'
    verification.mkdir()
    shutil.copyfile(stage/'Build.json', verification/'Windows package.json')
    (work/'Distribution').mkdir()
    archive = archive.rename(work/'Distribution'/archive.name)
    require(sha(archive.read_bytes()) == expected['zip_sha256'], 'Unexpected ZIP digest.')
    destination = work/'Assessment élève'
    with ZipFile(archive) as z:
        require(not z.testzip() and len(z.namelist()) == expected['files']+1, 'Check ZIP entries.')
        z.extractall(destination)
    inspect(destination/'Draems')
    print('Exact release extracted and verified.')


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description=__doc__)
    mode = cli.add_mutually_exclusive_group(required=True)
    mode.add_argument('--record', nargs=3, type=Path, metavar=('PUBLIC_HTML', 'DESKTOP_HTML', 'RECEIPT'))
    mode.add_argument('--build', nargs=2, type=Path, metavar=('NEW_FOLDER', 'CACHE'))
    args = cli.parse_args()
    if args.record:
        make_recipe(*args.record)
    else:
        build(*(p.absolute() for p in args.build))
