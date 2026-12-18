"""Serve only the extension assets locally. No access to an actual Douyin tab."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import webbrowser

class Preview(SimpleHTTPRequestHandler):
    extensions_map={**SimpleHTTPRequestHandler.extensions_map,'.mjs':'text/javascript','.wasm':'application/wasm'}
    def __init__(self,*args,**kwargs):
        super().__init__(*args,directory=str(Path(__file__).parent/'extension'),**kwargs)

if __name__=='__main__':
    with ThreadingHTTPServer(('127.0.0.1',0),Preview) as server:
        url=f'http://127.0.0.1:{server.server_port}/index.html'
        print('VisionFlow preview:',url,flush=True)
        webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
