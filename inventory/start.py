"""Draems setup. Install pinned wheels in a disposable local environment."""
import argparse
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import venv

def main():
    parser=argparse.ArgumentParser(description='Draems Inventory setup for Python 3.12')
    parser.add_argument('--request',required=True)
    parser.add_argument('--questions',action='store_true')
    parser.add_argument('--no-browser',action='store_true')
    parser.add_argument('--test',action='store_true')
    args=parser.parse_args()
    base=Path(__file__).resolve().parent
    if sys.version_info[:2]!=(3,12):
        print('Use a standard Python 3.12 installation with venv and pip.',file=sys.stderr)
        return 2
    os.umask(0o077)
    scanner=base/'scanner.py'
    command=[sys.executable,'-I','-B',str(scanner),'--request',args.request,'--questions']
    if args.questions:
        return subprocess.call(command)
    if subprocess.call(command,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL):
        print('This request does not match the edition. Copy a new scan prompt.',file=sys.stderr)
        return 2
    print('Preparing the verified local scanner. This step uses PyPI.',flush=True)
    with tempfile.TemporaryDirectory(prefix='draems-setup-') as tmp:
        folder=Path(tmp)/'environment'
        venv.EnvBuilder(with_pip=True).create(folder)
        exe=folder/('Scripts/python.exe' if os.name=='nt' else 'bin/python')
        args_pip=[str(exe),'-I','-B','-m','pip','--isolated','install','--quiet','--disable-pip-version-check',
                  '--no-input','--require-hashes','--only-binary=:all:','--index-url','https://pypi.org/simple',
                  '-r',str(base/'requirements.lock')]
        if subprocess.call(args_pip,cwd=base):
            print('Installation could not finish. Check PyPI access and Python 3.12 wheel support. Do not disable checksum checks.',file=sys.stderr)
            return 2
        if args.test:
            return subprocess.call([str(exe),'-I','-B',str(base/'check.py')],cwd=base)
        command=[str(exe),'-I','-B',str(scanner),'--request',args.request,'--start']
        if args.no_browser:
            command.append('--no-browser')
        return subprocess.call(command,cwd=base)

if __name__=='__main__':
    try:
        sys.exit(main())
    except KeyboardInterrupt:
        sys.exit(3)
    except (OSError,subprocess.SubprocessError):
        print('Setup stopped. Check local temporary storage and Python 3.12.',file=sys.stderr)
        sys.exit(2)
