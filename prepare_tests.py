"""Prepare optional MediaPipe sample images and the generated offline preview."""
from hashlib import sha256
from urllib.request import urlopen
from pack_mac import root, offline

samples = {
    'portrait.jpg': 'a6f11efaa834706db23f275b6115058fa87fc7f14362681e6abe14e82749de3e',
    'thumb_up.jpg': '5d673c081ab13b8a1812269ff57047066f9c33c07db5f4178089e8cb3fdc0291',
}

if __name__ == '__main__':
    (root / 'samples').mkdir(exist_ok=True)
    for name, digest in samples.items():
        path = root / 'samples' / name
        if path.exists():
            data = path.read_bytes()
        else:
            with urlopen('https://storage.googleapis.com/mediapipe-assets/' + name, timeout=30) as response:
                data = response.read()
        if sha256(data).hexdigest() != digest:
            raise ValueError(f'{name} checksum mismatch. No files overwritten.')
        if not path.exists():
            path.write_bytes(data)
    (root / 'VisionFlow.html').write_text(offline(), encoding='utf-8')
    print('Samples and offline preview ready.')
