"""Build portable ZIPs or store submissions for Chromium and Firefox."""
import argparse
import json
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED, ZipInfo

root=Path(__file__).resolve().parent
source=root/'extension'
updaters=['Update-Mac.command','Update-Windows.cmd','Update-Windows.ps1','更新说明.txt']

def add_updaters(z):
    for name in updaters:
        data=(root/'updater'/name).read_bytes()
        info=ZipInfo(name)
        info.create_system=3
        info.external_attr=(0o100755 if name.endswith('.command') else 0o100644)<<16
        if name.endswith(('.cmd','.ps1')):
            data=data.replace(b'\r\n',b'\n').replace(b'\n',b'\r\n')
        z.writestr(info,data,compress_type=ZIP_DEFLATED)

def build(firefox=False,store=False):
    manifest=json.loads((source/'manifest.json').read_text(encoding='utf-8'))
    version=manifest['version']
    browser='Firefox' if firefox else 'Chromium'
    omit={'panel.js'}
    if firefox:
        omit={'offscreen.html','offscreen.mjs','launch.js','permit.js','permit.html'}
        manifest.pop('minimum_chrome_version')
        manifest['permissions']=['storage','activeTab']
        manifest['background']={'scripts':['panel.js']}
        manifest['action']['default_title']='打开视动控制台'
        manifest['browser_specific_settings']={'gecko':{
            'id':'visionflow@beliefone.github.io','strict_min_version':'140.0',
            'data_collection_permissions':{'required':['none']}
        }}
    if store:
        omit.update({'updates.js','update-panel.mjs'})
    prefix='' if store else 'extension/'
    channel='-Store' if store else ''
    out=root/f'VisionFlow-{browser}{channel}-{version}.zip'
    with ZipFile(out,'w',compression=ZIP_DEFLATED,compresslevel=6) as z:
        z.writestr(prefix+'manifest.json',json.dumps(manifest,ensure_ascii=False,indent=2))
        for f in sorted(source.rglob('*')):
            if not f.is_file() or f.name in omit or f.name=='manifest.json' or f.name.startswith('.'):continue
            if f.suffix not in {'.png','.css','.onnx','.mjs','.js','.json','.html','.task','.wasm','.md'} and f.name!='LICENSE':continue
            path=prefix+f.relative_to(source).as_posix()
            if store and f.name in {'launch.js','index.html'}:
                # Let the store handle updates. Never check the portable release feed.
                text=f.read_text(encoding='utf-8')
                text=text.replace("importScripts('updates.js');",'')
                text=text.replace('<script src="updates.js"></script><script type="module" src="update-panel.mjs"></script>','')
                z.writestr(path,text)
            else:
                z.write(f,path)
        if not store:
            add_updaters(z)
            for name in ['README.md','GUIDE.md','PRIVACY.md','preview.png','Mac使用说明.txt','Windows使用说明.txt']:
                z.write(root/name,name)
    with ZipFile(out) as z:
        assert z.testzip() is None
        assert all(prefix+icon in z.namelist() for icon in manifest['icons'].values())
    print(out.name,out.stat().st_size)
    return out

if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--store',action='store_true',help='Package for browser stores, without portable updaters')
    store=parser.parse_args().store
    build(store=store)
    build(True,store=store)
    if not store:
        # Existing installs can upgrade in place without downloading a full ZIP by hand.
        with ZipFile(root/'VisionFlow-Updater.zip','w') as z:
            add_updaters(z)
