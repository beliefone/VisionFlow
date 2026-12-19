"""Build a portable Chrome extension and a self-contained, offline preview."""
from pathlib import Path
from base64 import b64encode
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import json

root = Path(__file__).resolve().parent
ext = root / "extension"


def offline():
    def read(name):
        return (ext / name).read_text(encoding='utf-8')

    assets = {
        name: b64encode((ext / name).read_bytes()).decode('ascii')
        for name in ['vendor/vision_bundle.mjs', 'vendor/wasm/vision_wasm_internal.js',
                     'vendor/wasm/vision_wasm_internal.wasm', 'models/face_landmarker.task',
                     'models/gesture_recognizer.task', 'vendor/ort.wasm.min.mjs',
                     'vendor/ort-wasm-simd-threaded.mjs','vendor/ort-wasm-simd-threaded.wasm',
                     'models/roi.onnx','models/roi-landmarks.onnx','vendor/ONNX-LICENSE.md',
                     'vendor/YOLO-LICENSE.md']
    }
    boot = '''
    const cache = new Map();
    function bytes(name){
      const b=atob(assets[name]), a=new Uint8Array(b.length);
      for(let k=0;k<b.length;k++)a[k]=b.charCodeAt(k);
      return a;
    }
    function resource(path,type){
      if(!cache.has(path))cache.set(path,URL.createObjectURL(new Blob([bytes(path)],{type})));
      return cache.get(path);
    }
    const {FaceLandmarker,GestureRecognizer}=await import(resource('vendor/vision_bundle.mjs','text/javascript'));
    '''
    def inline(name):
        return '\n'.join(line for line in read(name).splitlines() if not line.startswith('import '))
    # Use local blob URLs even when opened via file:// with no network.
    worker=inline('locator.mjs')+'\n'+inline('roi-worker.mjs')
    # Create URLs inside the classic file:// worker. The worker and page
    # may have different opaque origins, so transfer the actual bytes.
    worker=worker.replace('export ','').replace("await import('./vendor/ort.wasm.min.mjs')","await import(urls.ort)")
    worker=worker.replace("ort.env.wasm.proxy=false;","ort.env.wasm.proxy=false;ort.env.wasm.wasmPaths={mjs:urls.js,wasm:urls.wasm};")
    for name in ['roi','roi-landmarks']:
        worker=worker.replace("new URL('models/"+name+".onnx',import.meta.url).href","urls['"+name+"']")
    worker=worker.replace("self.onmessage=async({data:{image,t,epoch}})=>{","""let urls;
    self.onmessage=async({data:{image,t,epoch,assets}})=>{
      if(assets){
        urls=assets;
        for(const k of ['ort','js','wasm'])
          urls[k]=URL.createObjectURL(new Blob([assets[k]],{type:k==='wasm'?'application/wasm':'text/javascript'}));
      }""")
    boot+="""let workerURL;
    function localAssets(){
      return {
        ort:bytes('vendor/ort.wasm.min.mjs'),
        js:bytes('vendor/ort-wasm-simd-threaded.mjs'),
        wasm:bytes('vendor/ort-wasm-simd-threaded.wasm'),
        roi:bytes('models/roi.onnx'),
        'roi-landmarks':bytes('models/roi-landmarks.onnx')
      };
    }
    function localWorker(){
      if(workerURL)return workerURL;
      const source=""" +json.dumps(worker)+""";
      return workerURL=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
    }
    """
    vision='\n'.join(map(inline,['hog.mjs','models/playback-svm.mjs','playback.mjs','thumb.mjs','roi_stream.mjs','vision.mjs']))
    vision=vision.replace("new URL('./roi-worker.mjs',import.meta.url)","localWorker()").replace("localWorker(),{type:'module'}","localWorker()")
    vision=vision.replace("worker.postMessage({});","worker.postMessage({assets:localAssets()});")
    vision=vision.replace("await FilesetResolver.forVisionTasks(new URL('vendor/wasm',import.meta.url).href)",
        """{wasmLoaderPath:resource('vendor/wasm/vision_wasm_internal.js','text/javascript'),
            wasmBinaryPath:resource('vendor/wasm/vision_wasm_internal.wasm','application/wasm')}""")
    for model in ['face_landmarker', 'gesture_recognizer']:
        name='models/'+model+'.task'
        vision=vision.replace("modelAssetPath:'"+name+"'", "modelAssetBuffer:bytes('"+name+"')")
    app=read('app.mjs').split('\n',3)[3]
    script='const assets='+json.dumps(assets)+';\n'+boot+read('models/point-mlp.mjs')+'\n'+inline('models/aux-mlp.mjs')+'\n'+inline('aux_window.mjs')+'\n'+inline('roi_vote.mjs')+'\n'+inline('engine.mjs')+'\n'+vision+'\n'+read('camera.mjs')+'\n'+app
    assert 'modelAssetPath' not in script and 'FilesetResolver' not in script
    html=read('index.html').replace('<link rel="stylesheet" href="app.css">','<style>'+read('app.css')+'</style>')
    html=html.replace('<script src="sites.js"></script>','<script>'+read('sites.js')+'</script>')
    html=html.replace('<script src="updates.js"></script><script type="module" src="update-panel.mjs"></script>', '')
    return html.replace('<script type="module" src="app.mjs"></script>', '<script type="module">'+script+'</script>')


def build():
    path=root.parent/'VisionFlow-Mac.zip'
    with ZipFile(path,'w',compression=ZIP_DEFLATED,compresslevel=6) as package:
        def add(name,data):
            entry=ZipInfo('VisionFlow/'+name)
            entry.create_system=3
            entry.external_attr=(0o100755 if name.endswith('.command') else 0o100644)<<16
            package.writestr(entry,data,compress_type=ZIP_DEFLATED)
        for folder in ['extension','samples','tests','experiments','updater']:
            for file in sorted((root/folder).rglob('*')):
                if file.is_file() and not file.name.startswith('.') and '__pycache__' not in file.parts:
                    add(file.relative_to(root).as_posix(), file.read_bytes())
        for name in ['Mac使用说明.txt','Windows使用说明.txt','GUIDE.md','build_extensions.py','prepare_tests.py','Start-Mac.command','preview.py','preview.png','README.md','PRIVACY.md','STORE.md','pack_mac.py']:
            data=(root/name).read_bytes()
            add(name,data if name.endswith('.png') else data.replace(b'\r\n',b'\n'))
        add('VisionFlow.html',offline().encode())
    with ZipFile(path) as archive:
        assert archive.testzip() is None
        assert archive.getinfo('VisionFlow/Start-Mac.command').external_attr>>16==0o100755
        print(path,path.stat().st_size,len(archive.namelist()))


if __name__=='__main__':
    build()
