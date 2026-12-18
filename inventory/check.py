"""Portable contract test using only generated files. No credentials or external data."""
import base64
import hashlib
import http.client
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import uuid
from zipfile import ZipFile
from urllib.parse import urlparse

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

def close_window(opt):
    with subprocess.Popen([sys.executable,'-I','-B',str(here/'scanner.py'),*opt,'--start','--no-browser'],
                          stdout=subprocess.PIPE,stderr=subprocess.STDOUT,encoding='utf-8') as job:
        try:
            for line in job.stdout:
                if line.startswith('http://127.0.0.1:'):
                    u=urlparse(line.strip())
                    break
            else:
                raise AssertionError('The private setup window did not start.')
            c=http.client.HTTPConnection('127.0.0.1',u.port,timeout=10)
            try:
                c.request('POST','/close','{}',{'Origin':'http://'+u.netloc,'Content-Type':'application/json','X-Draems':u.fragment})
                r=c.getresponse()
                require(r.status==200 and json.loads(r.read())=={'state':'closed'},'Incomplete close response.')
            finally:
                c.close()
            require(job.wait(timeout=12)==1,'Expected an unused setup window to close.')
        finally:
            if job.poll() is None:job.terminate()

def test_publish():
    import os
    from unittest.mock import patch
    sys.path.insert(0,str(here))
    import native_publish
    with tempfile.TemporaryDirectory() as work:
        staged=Path(work)/'checked.zip'
        output=Path(work)/'report.zip'
        staged.write_bytes(b'checked bytes'*100000)
        publish=native_publish._copy_new if os.name=='nt' else native_publish.publish_new
        with patch.object(os,'link',side_effect=OSError(45,'Links unsupported')):
            with patch.object(os,'fsync',side_effect=OSError('Media write failed')):
                try:
                    publish(staged,output)
                except OSError as err:
                    require(str(err)=='Media write failed','Copy stopped before flush.')
                else:
                    raise AssertionError('Ignored a failed write.')
            require(not output.exists() and staged.exists(),'Left a partial report.')
            publish(staged,output)
            require(staged.read_bytes()==output.read_bytes(),'Removable volume copy changed bytes.')
            output.write_bytes(b'other report')
            try:
                publish(staged,output)
            except FileExistsError:
                pass
            else:
                raise AssertionError('Did not refuse a competing report.')
            require(output.read_bytes()==b'other report','Replaced a competing report.')

def test():
    test_publish()
    plan={'schema':'draems.scan-request/2','archive':str(uuid.uuid4()),'request':str(uuid.uuid4()),
          'edition':edition,'roots':[['B04','full'],['S01','part']],'included':[['B01','B04']]}
    code=base64.urlsafe_b64encode(json.dumps(plan).encode()).decode().rstrip('=')
    opt=['--request',code]
    close_window(opt)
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
        rows['S01']['extent']='full'
        submit(2)
        require(not target.exists(),'A changed selection was read.')
        rows['S01']['extent']='part'
        value=rows['S01']['path']
        rows['S01']['path']=rows['B04']['path']
        submit(2)
        require(not target.exists(),'Overlap accepted.')
        rows['S01']['path']=value
        rows['S01']['path']=str(d/'private-name-missing')
        missing=submit(2)
        require('source folder for S01 does not exist' in missing and 'Checking ' not in missing,'Missing source was not identified before scanning.')
        rows['S01']['path']=value
        original=target
        target=d/'private-name-no-output'/'return.zip'
        missing=submit(2)
        require('output folder does not exist' in missing and 'Checking ' not in missing,'Missing output folder was not identified before scanning.')
        require(not target.parent.exists() and not original.exists(),'A failed selection created a directory or a result.')
        target=original
        require('Do not unzip or re-compress' in submit(0),'The success message must explain how to import the original ZIP.')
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
                if name.endswith(('.json','.jsonl')):
                    require(b'private-name' not in data and bytes(str(d),'utf8') not in data,'Private names in export.')
            for key in rows:
                spec=json.loads(z.read(key+'/spec.json'))
                require(spec['schema']=='draems.format-spec/1.0' and spec['draems']['profile']==edition,'Edition mismatch.')
                require(spec['totals']['held_files']==4 and spec['totals']['files']==5,'Incomplete file listing.')
                require(receipt['schema']=='draems.return/3' and receipt['version']=='3.0.0','Unexpected scanner version.')
                require(all(s.endswith(('.json','.jsonl')) for s in z.namelist()),'Unexpected non-record in return.')
                binding='/'.join([receipt['run'],plan['archive'],plan['request'],edition,key,receipt['parts']['answers.json']['sha256']])
                files,folders=([json.loads(r) for r in z.read(key+'/'+leaf+'.jsonl').splitlines()] for leaf in ('inventory','folders'))
                require(files[0][:2]==['draems.inventory/1',binding] and folders[0][:2]==['draems.folders/1',binding],'Missing source identity.')
                require(len(files)==5 and len(folders)==3 and folders[1][6]==4 and folders[2][3]=='Empty','Incomplete records.')
                require(sum(r[5] for r in files[1:])==folders[1][7]==spec['totals']['held_bytes'],'Wrong byte total.')
                require(len([r for r in files[1:] if r[9]=='Exact copy'])==1,'Incorrect group.')
                require(not any(b'unlistedtype' in z.read(k) or hashlib.sha256(b'synthetic').hexdigest().encode() in z.read(k) for k in z.namelist()),'Private suffix or content hash.')
        before=hashlib.sha256(target.read_bytes()).digest()
        submit(2)
        require(hashlib.sha256(target.read_bytes()).digest()==before,'Overwrote an existing ZIP.')
        target=d/'mail.zip'
        folder=Path(rows['B04']['path'])
        def message(i):
            return f'Message-ID: <synthetic-{i}@example.invalid>\nSubject: Example {i}\n\nApproved text {i}\n\n'
        for i in range(50):
            (folder/f'{i}.eml').write_bytes(message(i).encode())
        box=''.join('From service@example.invalid Sat May  4 12:00:00 2024\n'+message(i) for i in range(50,75))
        (folder/'INBOX').write_bytes(box.encode())
        (folder/'Notes').write_bytes(b'From the operations desk\nOrdinary note\n')
        (folder/'password').write_bytes(box.encode())
        for ext in ('pst','ost','olm'):
            (folder/('sample.'+ext)).write_bytes(b'synthetic test file')
        submit(0)
        with ZipFile(target) as z:
            data=json.loads(z.read('B04/Format overview.json'))
            mail=data['mail_counts']
            require(mail['messages']==75 and mail['implicit_mbox']['messages']==25,'Incorrect message occurrence count.')
            require(mail['implicit_mbox']['files']==1 and data['coverage']['protected_metadata_only']==1,'Incorrect suffixless classification.')
            require(mail['unparsed']==dict(olm=1,pst=1,ost=1),'Unparsed mail stores must remain visible.')
        print('Draems '+edition+'  /  consent, scope, measurements, reports, receipt and overwrite checks passed.')

if __name__=='__main__':
    test()
