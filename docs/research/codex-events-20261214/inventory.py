"""Produce a content-free protocol and Desktop filter inventory for one installed build."""
import hashlib
import json
from pathlib import Path
import re
import struct
import subprocess
import sys
import tempfile

ROOT = Path('/usr/lib/chatgpt/resources')
BIN = ROOT / 'codex'


def run(*args):
    return subprocess.check_output(args, text=True).strip()


def digest(path):
    with path.open('rb') as file:
        return hashlib.file_digest(file, 'sha256').hexdigest()


def asset(archive, name):
    with (ROOT / archive).open('rb') as file:
        _, size, _, length = struct.unpack('<4I', file.read(16))
        item = json.loads(file.read(length))
        for part in name.split('/'):
            item = item['files'][part]
        file.seek(8 + size + int(item['offset']))
        return file.read(item['size']).decode()


def renderer():
    main = asset('app.asar', '.vite/build/app-server-host.js')
    client = asset('webview.asar', 'webview/assets/async/897228.23e5da3446.js')
    store = asset('webview.asar', 'webview/assets/async/448563.8b5cc75d62.js')
    begin = main.index('40994(e,t,r)')
    end = main.index('Object.entries(s).filter(([e,t])=>!t&&!o.has(e))', begin)
    flags = dict(re.findall(r'"([^"\n]+)":!([01])', main[begin:end]))
    return {
        'appServerHost': {
            'module': begin, 'optOutFilter': end, 'reference': main.index('u0=r(40994)'),
            'initialize': main.index('optOutNotificationMethods:[...u0.gC,"turn/diff/updated"]'),
            'flags': {key: flags[key] == '0' for key in [
                'thread/started', 'thread/status/changed', 'thread/closed', 'thread/reverted',
                'thread/archived', 'turn/started', 'turn/completed', 'item/completed', 'fs/changed']},
        },
        'renderer897228': {key: client.index(key + ':') for key in ['Dgwo', 'l00C']},
        'renderer448563': {
            'directPort': store.index('directPortGeneration'),
            'hostSubscription': store.index('field:"threadStatuses"', 2400000),
            'notifications': store.index('methods:["thread/status/changed","turn/started"'),
        },
    }


def files(root):
    return {str(p.relative_to(root)): digest(p) for p in root.rglob('*.ts')}


def methods(folder, name):
    return set(re.findall(r'"method": "([^"]+)"', (folder / (name + '.ts')).read_text()))


def inventory(source):
    with tempfile.TemporaryDirectory() as tmp:
        stable, full = Path(tmp) / 'stable', Path(tmp) / 'full'
        run(BIN, 'app-server', 'generate-ts', '--out', stable)
        run(BIN, 'app-server', 'generate-ts', '--out', full, '--experimental')
        tree = files(stable)
        official = source / 'codex-rs/app-server-protocol/schema/typescript'
        assert tree and tree == files(official), 'source tag or generator differs'
        cli = Path(run('which', 'codex'))
        return {
            'rpm': run('rpm', '-q', 'chatgpt'), 'rpmVerify': run('rpm', '-V', 'chatgpt'),
            'desktopServer': run(BIN, '--version'), 'standalone': run(cli, '--version'),
            'source': run('git', '-C', source, 'rev-parse', 'HEAD'),
            'sha256': {name: digest(ROOT / name) for name in ['codex', 'app.asar', 'webview.asar']}
                      | {'standalone': digest(cli)},
            'defaultTypesMatched': len(tree), 'withExperimentalTypes': len(files(full)),
            'renderer': renderer(),
            'methods': {name: {m: 'default-ts' if m in methods(stable, name) else 'experimental-ts-only'
                               for m in sorted(methods(full, name))
                               if m.startswith(('thread/', 'turn/', 'item/', 'fs/', 'project/', 'remoteControl/'))
                               or m in ('error', 'serverRequest/resolved', 'server/diagnostics', 'mcpServer/elicitation/request')}
                        for name in ['ClientRequest', 'ServerNotification', 'ServerRequest']},
        }


if __name__ == '__main__':
    print(json.dumps(inventory(Path(sys.argv[1])), indent=4))
