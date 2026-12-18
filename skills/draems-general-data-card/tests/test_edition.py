"""Contract checks for the Draems edition, scanner and report."""
import hashlib
import re
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from zipfile import ZipFile

from pypdf import PdfReader

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / 'scripts' / 'datacard.py'
EDITION = 'general'
LABEL = 'General business'
PDF = 'Draems-General-Data-Card.pdf'
FIXTURE = ROOT / 'assets' / 'examples' / 'files.synthetic.json'


class EditionTests(unittest.TestCase):
    def test_scanner_inventory_and_pdf_stay_in_sync(self):
        with tempfile.TemporaryDirectory() as work:
            folder = Path(work).resolve()
            inputs, output = folder / 'test selection', folder / 'report'
            inputs.mkdir()
            rows = json.loads(FIXTURE.read_text(encoding='utf-8'))
            for name, value in rows.items():
                self.assertEqual(name, Path(name).name)
                (inputs / name).write_bytes(bytes(value) if isinstance(value, list) else value.encode())
            with ZipFile(inputs / 'test archive.zip', 'w') as archive:
                archive.writestr('private-name.txt', b'Synthetic member')
            (inputs / 'another.unknown-custom-suffix').write_bytes(b'Synthetic member')
            source = {p.name: hashlib.sha256(p.read_bytes()).digest() for p in inputs.iterdir()}
            cmd = [sys.executable, '-I', str(SCRIPT), 'run', '--source', str(inputs), '--output', str(output), '--workers', '1']
            subprocess.run(cmd, check=True, capture_output=True, timeout=180)
            data = json.loads((output / 'spec.json').read_text(encoding='utf-8'))
            profile = json.loads((output / 'profile.json').read_text(encoding='utf-8'))
            self.assertEqual(data['schema'], 'draems.format-spec/1.0')
            self.assertEqual(data['totals']['held_files'], len(source))
            self.assertEqual(data['totals']['files'], len(source) + 1)
            self.assertEqual(profile['inventory']['bytes'], data['totals']['held_bytes'])
            held = data['draems']
            self.assertEqual((held['schema'], held['profile']), ('draems.archive/1.0', EDITION))
            for key in ('formats', 'years'):
                for measure in ('files', 'bytes'):
                    self.assertEqual(sum(r[measure] for r in held[key]), data['totals']['held_' + measure])
            for text in [str(inputs), 'private-name', 'unknown-custom-suffix', *source.keys()]:
                self.assertNotIn(text, json.dumps(held))
            pdf = PdfReader(output / PDF)
            text = '\n'.join(page.extract_text() for page in pdf.pages)
            self.assertIn(LABEL + ' / selected files', text)
            self.assertIn('Data format specification of the original files', ' '.join(text.split()))
            self.assertEqual(pdf.metadata.producer, 'Draems')
            self.assertEqual(pdf.metadata.author, 'Draems')
            self.assertEqual(set(re.findall(r'\b[a-z0-9.-]+\.(?:com|net|org|io)\b', text.lower())), {'draems.io'})
            for page in pdf.pages:
                for annotation in page.get('/Annots', []):
                    self.assertNotIn('/URI', annotation.get_object().get('/A', {}))
            self.assertEqual(source, {p.name: hashlib.sha256(p.read_bytes()).digest() for p in inputs.iterdir()})
            data['draems']['formats'][0]['files'] += 1
            fake = folder / 'altered.json'
            fake.write_text(json.dumps(data), encoding='utf-8')
            (folder / 'answers.json').write_text('{}', encoding='utf-8')
            before = (output / PDF).read_bytes()
            failed = subprocess.run([sys.executable, '-I', str(SCRIPT), 'render', '--profile', str(output / 'profile.json'),
                                     '--answers', str(folder / 'answers.json'), '--spec', str(fake), '--output', str(output / PDF)],
                                    capture_output=True, timeout=120)
            self.assertNotEqual(failed.returncode, 0)
            self.assertEqual(before, (output / PDF).read_bytes())


if __name__ == '__main__':
    unittest.main()
