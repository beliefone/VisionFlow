"""Offline upgrade and rejection tests. Run with macOS zsh and/or PowerShell."""
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from zipfile import ZipFile

root=Path(__file__).resolve().parents[1]
shell=shutil.which('pwsh') or shutil.which('powershell.exe')

def simulate(folder,platform):
    # Only the transport is mocked. All writes are confined to a fresh install copy.
    if platform=='Mac':
        script=(root/'updater/Update-Mac.command').read_text()
        start=script.index('download()')
        end=script.index('\n',start)
        script=script[:start]+'''download() { cp "fixture/${2:t}" "$2"; }'''+script[end:]
        (folder/'test.command').write_text(script)
        command=['/bin/zsh','-f','test.command']
    else:
        shutil.copy(root/'updater/Update-Windows.ps1',folder)
        command=[shell,'-NoProfile','-Command',"""
            function Invoke-RestMethod { Get-Content fixture/release.json -Raw | ConvertFrom-Json }
            function Invoke-WebRequest { param($OutFile) Copy-Item fixture/update.zip $OutFile }
            ./Update-Windows.ps1
        """]
    return subprocess.run(command,cwd=folder,capture_output=True,timeout=20)

def test(platform,case):
    with tempfile.TemporaryDirectory(prefix='vf test ') as d:
        base=Path(d)
        fixture=base/'fixture'
        fixture.mkdir()
        old=base/'extension'
        old.mkdir()
        manifest=json.loads((root/'extension/manifest.json').read_text())
        manifest['version']='0.7.9'
        (old/'manifest.json').write_text(json.dumps(manifest))
        (old/'launch.js').write_text('old')
        manifest['version']='0.7.10'
        if case=='wrong-browser':
            manifest['background']={'scripts':['panel.js']}
            manifest['browser_specific_settings']={'gecko':{'id':'visionflow@beliefone.github.io'}}
        archive=fixture/'update.zip'
        with ZipFile(archive,'w') as z:
            z.writestr('extension/manifest.json',json.dumps(manifest))
            for name in ['launch.js','panel.js','index.html','app.mjs','sites.js','engine.mjs','vision.mjs']:
                if case=='incomplete' and name=='app.mjs':continue
                z.writestr('extension/'+name,'new')
        digest=hashlib.sha256(archive.read_bytes()).hexdigest()
        if case=='corrupt':digest='a'*64
        data={'tag_name':'v0.7.10','draft':False,'prerelease':False,'assets':[{
            'name':'VisionFlow-Chromium-0.7.10.zip','state':'uploaded','digest':'sha256:'+digest}]}
        (fixture/'release.json').write_text(json.dumps(data))
        result=simulate(base,platform)
        assert not list(base.glob('.vf-update*'))
        backups=list(base.glob('extension-backup-*'))
        if case=='upgrade':
            assert result.returncode==0 and (old/'launch.js').read_text()=='new',result
            assert len(backups)==1 and (backups[0]/'launch.js').read_text()=='old'
        else:
            assert result.returncode!=0 and not backups and (old/'launch.js').read_text()=='old',result
        print(platform,case,'passed')

if __name__=='__main__':
    platforms=(['Mac'] if sys.platform=='darwin' else [])+(['Windows'] if shell else [])
    if not platforms:sys.exit('Requires macOS or PowerShell')
    for platform in platforms:
        for case in ['upgrade','corrupt','incomplete','wrong-browser']:test(platform,case)
