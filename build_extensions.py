"""Build unpackable Chromium and Firefox extensions from the same source."""
import json
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

root=Path(__file__).resolve().parent
source=root/'extension'

def build(firefox=False):
    manifest=json.loads((source/'manifest.json').read_text(encoding='utf-8'))
    version=manifest['version']
    browser='Firefox' if firefox else 'Chromium'
    omit={'panel.js'}
    if firefox:
        omit={'offscreen.html','offscreen.mjs','launch.js','permit.js','permit.html'}
        manifest.pop('minimum_chrome_version')
        manifest['permissions']=['storage','activeTab']
        manifest['background']={'scripts':['panel.js']}
        manifest['action']['default_title']='打开视动手势控制台'
        manifest['browser_specific_settings']={'gecko':{
            'id':'visionflow@beliefone.github.io','strict_min_version':'140.0',
            'data_collection_permissions':{'required':['none']}
        }}
    out=root/f'VisionFlow-{browser}-{version}.zip'
    with ZipFile(out,'w',compression=ZIP_DEFLATED,compresslevel=6) as z:
        z.writestr('extension/manifest.json',json.dumps(manifest,ensure_ascii=False,indent=2))
        for f in sorted(source.rglob('*')):
            if not f.is_file() or f.name in omit or f.name=='manifest.json' or f.name.startswith('.'):continue
            if f.suffix not in {'.css','.mjs','.js','.json','.html','.task','.wasm','.md'} and f.name!='LICENSE':continue
            z.write(f,f.relative_to(root).as_posix())
        for name in ['README.md','GUIDE.md','preview.png','Mac使用说明.txt','Windows使用说明.txt']:
            z.write(root/name,name)
    with ZipFile(out) as z:
        assert z.testzip() is None
    print(out.name,out.stat().st_size)
    return out

if __name__=='__main__':
    build()
    build(True)
