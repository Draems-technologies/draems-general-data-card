"""Portable contract test using only generated files. No credentials or external data."""
import base64
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import uuid
from zipfile import ZipFile

here=Path(__file__).resolve().parent
edition=json.loads((here/'collection.json').read_text(encoding='utf-8'))['edition']
def require(ok,what):
    if not ok:
        raise AssertionError(what)
def run(*words,result=0):
    p=subprocess.run([sys.executable,'-I','-B',str(here/'scanner.py'),*map(str,words)],
                     timeout=240,stdout=subprocess.PIPE,stderr=subprocess.STDOUT,encoding='utf-8')
    require(p.returncode==result,p.stdout[-900:])
    return p.stdout

def test():
    plan={'schema':'draems.scan-request/2','archive':str(uuid.uuid4()),'request':str(uuid.uuid4()),
          'edition':edition,'roots':[['B04','full'],['S01','part']],'included':[['B01','B04']]}
    code=base64.urlsafe_b64encode(json.dumps(plan).encode()).decode().rstrip('=')
    opt=['--request',code]
    form=json.loads(run(*opt,'--questions'))
    require(form['edition']==edition and 'mail' in form['per_system']['B04'],'Email systems were not included.')
    require('mail' not in form['per_system']['S01'],'An unrelated system was labelled as email.')
    answers=form['declaration_format']
    require(not any(v for k,v in answers.items() if k!='sources'),'Permission must start unchecked.')
    with tempfile.TemporaryDirectory() as work:
        d=Path(work).resolve()
        target=d/'return.zip'
        inputs=d/'local.json'
        def submit(result):
            inputs.write_text(json.dumps(answers),encoding='utf-8')
            output=run(*opt,'--answers',inputs,'--output',target,result=result)
            require('private-name' not in output and str(d) not in output,'Private information in progress log.')
            return output
        for key,row in answers['sources'].items():
            folder=d/('private-name-'+key)
            folder.mkdir()
            (folder/'empty').mkdir()
            (folder/'private-name.step').write_bytes(b'synthetic')
            (folder/'second-private-name.step').write_bytes(b'synthetic')
            (folder/'private-name.unlistedtype').write_bytes(b'other')
            with ZipFile(folder/'test.zip','w') as archive:
                archive.writestr('entry.txt',b'synthetic')
            row.update(path=str(folder),extent=dict(plan['roots'])[key],export='Approved export',contents='Synthetic files')
            if 'mail' in row:
                row['mail']='Operations role, internal export'
        submit(2)
        require(not target.exists(),'The scanner ran without consent.')
        answers.update({k:True for k in answers if k!='sources'})
        rows=answers['sources']
        value=rows['S01']['path']
        rows['S01']['path']=rows['B04']['path']
        submit(2)
        require(not target.exists(),'Overlap accepted.')
        rows['S01']['path']=value
        submit(0)
        with ZipFile(target) as z:
            require(z.testzip() is None and len(z.namelist())==13,'Partial or broken ZIP.')
            receipt=json.loads(z.read('manifest.json'))
            totals=receipt['on_disk']
            require(receipt['contributions']['B04']['distinct']==3 and receipt['contributions']['S01']['distinct']<=1,'First-source attribution failed.')
            require(totals['files']==8 and totals['across_copies']>=2 and totals['within_copies']==2 and totals['unchecked']==0,'Cross-system reconciliation failed.')
            require(receipt['plan']==plan and len(receipt['parts'])==12,'Receipt does not match request.')
            groups=json.loads(z.read('content.json'))
            require(groups['schema']=='draems.content/1' and sum(row[6] for row in groups['rows'])==8,'Incomplete allocation.')
            require(sum(r[6] for r in groups['rows'] if r[3]=='within')==2,'Copies within a folder differ.')
            require(sum(r[6] for r in groups['rows'] if r[3]=='across')==totals['across_copies'],'Different cross-source copies.')
            require(any(r[0]=='S01' and r[1]=='step' and r[3]=='across' and r[4:6]==['B04','step'] for r in groups['rows']),'Missing format attribution.')
            payload=json.dumps(groups)
            require('private-name' not in payload and 'unlistedtype' not in payload and hashlib.sha256(b'synthetic').hexdigest() not in payload,'Private identifiers in allocation.')
            for name,part in receipt['parts'].items():
                data=z.read(name)
                require(len(data)==part['bytes'] and hashlib.sha256(data).hexdigest()==part['sha256'],'Unverified part.')
                if name.endswith('.json'):
                    require(b'private-name' not in data and bytes(str(d),'utf8') not in data,'Private names in export.')
            for key in rows:
                spec=json.loads(z.read(key+'/spec.json'))
                require(spec['schema']=='draems.format-spec/1.0' and spec['draems']['profile']==edition,'Edition mismatch.')
                require(spec['totals']['held_files']==4 and spec['totals']['files']==5,'Incomplete file listing.')
                require(z.read(key+'/Inventory.xlsx').startswith(b'PK') and z.read(key+'/Draems Data Card.pdf').startswith(b'%PDF-'),'Missing documents.')
        before=hashlib.sha256(target.read_bytes()).digest()
        submit(2)
        require(hashlib.sha256(target.read_bytes()).digest()==before,'Overwrote an existing ZIP.')
        print('Draems '+edition+'  /  consent, scope, measurements, reports, receipt and overwrite checks passed.')

if __name__=='__main__':
    test()
