"""Read-only, candidate-bound host observations. Never starts an app or connects to CDP."""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import platform
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'acceptance'))
from candidate_receipt import candidate_identity
from release_identity import identify, json_file, need, sha256


CHECK = r'''
const { officialBinary } = require('./dist/installer/official-rpm.js');
const { linuxBuild, linuxDataDir, instanceLock } = require('./dist/installer/official/linux-host.js');
const { linuxDesktopProcesses, linuxOwnsPort } = require('./dist/installer/official/linux-process.js');
const { defaultDebugArguments } = require('./dist/installer/official/host-integrity.js');
const { readPort } = require('./dist/installer/official/launch.js');
const { inPlaceStatus } = require('./dist/installer/in-place/index.js');
const { linuxOfficialRoot } = require('./dist/installer/official/linux-install.js');
const { requireIsolatedState } = require('./dist/installer/official/control.js');
const { join } = require('node:path');
const data = linuxDataDir();
const build = linuxBuild();
let isolatedState = false;
try {
    requireIsolatedState(join(linuxOfficialRoot, 'state', 'window-v2'));
    isolatedState = true;
} catch {}
const processes = linuxDesktopProcesses(officialBinary).map(({ pid, args, binary }) => {
    const lock = instanceLock(data, pid);
    const port = lock && readPort(data);
    return { currentImagePath: binary === officialBinary, profileLock: lock,
             defaultDebugArgs: defaultDebugArguments(args),
             existingLoopbackOwner: !!port && linuxOwnsPort(port, pid) };
});
console.log(JSON.stringify({ build, processes, isolatedState, inPlace: inPlaceStatus().kind }));
'''


def query(*args):
    result = subprocess.run(args, cwd=ROOT, capture_output=True, text=True, timeout=30,
                            env={**os.environ, 'LC_ALL': 'C', 'GIT_OPTIONAL_LOCKS': '0'})
    need(result.returncode == 0, f'{args[0]} failed ({result.returncode})')
    return result.stdout.strip()


def desktop_files():
    home = Path(os.getenv('XDG_DATA_HOME', ''))
    user = home if home.is_absolute() else Path.home() / '.local/share'
    result = {}
    for scope, base in [('system', Path('/usr/share')), ('user', user)]:
        for name in ('chatgpt', 'codex-desktop', 'codex-enhancer'):
            path = base / 'applications' / (name + '.desktop')
            if path.resolve() != path:
                value = 'redirected'
            elif path.is_file():
                value = sha256(path)
            else:
                value = 'other' if path.exists() else 'absent'
            result[scope + '/' + name] = value
    return result


def desktop_sessions():
    result = []
    for line in query('/usr/bin/loginctl', 'list-sessions', '--no-legend', '--no-pager').splitlines():
        fields = query('/usr/bin/loginctl', 'show-session', line.split()[0], '-p', 'Type',
                       '-p', 'Class', '-p', 'Remote', '-p', 'User', '-p', 'Active')
        values = dict(item.split('=', 1) for item in fields.splitlines())
        if values['Class'] == 'user' and values['Type'] in {'wayland', 'x11'}:
            result.append({'type': values['Type'], 'active': values['Active'] == 'yes',
                           'remote': values['Remote'] == 'yes', 'own': values['User'] == str(os.geteuid())})
    return result


def candidate(manifest):
    version = json_file(ROOT / 'package.json')['version']
    receipt, archives = candidate_identity(ROOT / 'state/acceptance', version, manifest)
    need(receipt['commit'] == query('git', 'rev-parse', 'HEAD'), 'Candidate commit mismatch')
    query('git', 'diff', '--quiet', 'HEAD', '--')
    actual = identify(ROOT, archives)
    need(not actual['archiveErrors'] and actual['candidate'] == receipt['candidate'],
         'Candidate source or runtime mismatch')
    archive = actual['archives']['linux-x86_64']
    need(archive['runtimeSha256'] == actual['candidate']['testRuntimeSha256'] and
         all(receipt['archives']['linux-x86_64'][key] == value for key, value in archive.items()),
         'Candidate Fedora archive mismatch')
    return {'commit': receipt['commit'], 'sourceSha256': actual['candidate']['sourceSha256'],
            **{key: archive[key] for key in ('version', 'archiveSha256', 'runtimeSha256')}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--candidate', type=Path)
    args = parser.parse_args()
    os_info = platform.freedesktop_os_release()
    need(os_info['ID'] == 'fedora' and platform.machine() == 'x86_64' and os.geteuid() != 0,
         'Requires an unprivileged Fedora x86_64 user')
    before = candidate(args.candidate)
    entries = desktop_files()
    owner = query('/usr/bin/rpm', '-q', 'chatgpt')
    for path in ('/usr/bin/chatgpt', '/usr/lib/chatgpt/ChatGPT', '/usr/lib/chatgpt/codex-launcher',
                 '/usr/share/applications/chatgpt.desktop'):
        need(query('/usr/bin/rpm', '-qf', path) == owner, 'Unexpected package owner')
    query('/usr/bin/rpm', '-V', '--noscripts', 'chatgpt')
    signature = query('/usr/bin/rpm', '-q', '--qf', '%{RSAHEADER:pgpsig}', 'chatgpt')
    community = query('/usr/bin/rpm', '-qa', '--qf', '%{NEVRA}\\n', 'codex-desktop').splitlines()
    stock_link = Path('/usr/bin/chatgpt').resolve() == Path('/usr/lib/chatgpt/codex-launcher')
    host = json.loads(query('node', '-e', CHECK))
    need(host['build'].split(':')[0] == owner, 'RPM build changed')
    need(entries == desktop_files() and candidate(args.candidate) == before,
         'Candidate or desktop entries changed during observation')
    print(json.dumps({'scope': 'read-only-preflight', 'releaseApproval': False,
                      'observedAt': datetime.now(timezone.utc).isoformat(), **before,
                      'os': os_info['PRETTY_NAME'], 'arch': platform.machine(),
                      'kernel': platform.release(), 'session': os.getenv('XDG_SESSION_TYPE'),
                      'selinux': query('/usr/bin/getenforce'), 'rpmVerify': 0,
                      'rpmHeaderSignature': signature, 'communityPackages': community,
                      'stockLinkResolvesToRpmLauncher': stock_link,
                      'desktopSessions': desktop_sessions(), 'probeSha256': sha256(Path(__file__)),
                      'entries': entries, **host}, indent=2))


if __name__ == '__main__':
    main()
