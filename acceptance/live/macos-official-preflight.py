"""Observe a pinned Mac engineering candidate without opening or attaching to a desktop app."""
import argparse
from datetime import datetime, timezone
from hashlib import sha256
import io
import json
import os
from pathlib import Path
import platform
import plistlib
import re
import shlex
import shutil
import subprocess
import tarfile
from tempfile import TemporaryDirectory


C_PROBE = r'''
#include <sys/types.h>
#include <sys/sysctl.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
#include <libproc.h>
int main(void) {
    const char *key = "net.inet.tcp.pcblist_n";
    size_t size = 0;
    if (sysctlbyname(key, NULL, &size, NULL, 0) || size < 24 || size > 8*1024*1024) return 1;
    uint32_t *buffer = calloc(size, 1);
    if (!buffer || sysctlbyname(key, buffer, &size, NULL, 0) || size < 24) return 2;
    struct proc_bsdinfo bsd = {0};
    int reported = proc_pidinfo(getpid(), PROC_PIDTBSDINFO, 0, &bsd, sizeof(bsd));
    printf("native %zu %u %u %u %d\n", size, buffer[1], buffer[0], buffer[size/4-6],
           reported == sizeof(bsd) && bsd.pbi_pid == getpid());
    free(buffer);
    return 0;
}
'''

NODE_PROBE = r'''
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const { locateMac, macProfileOwned } = require('./dist/installer/official/mac-host.js');
const { macCreated, macHasDesktop, mappedExecutable, requireMacNetworkEvidence } = require('./dist/installer/official/mac-process.js');
const { macNetworkSample } = require('./dist/installer/official/mac-network.js');
const host = locateMac();
function query(name, ...args) {
    return execFileSync(name, args, {encoding:'utf8', timeout:5000, maxBuffer:8388608});
}
const processRows = query('/bin/ps','-axww','-o','pid=,comm=').trim().split('\n');
const current = processRows.filter(row=>row.endsWith(' '+host.binary)).map(row=>{
    const pid = Number(row.trim().split(/\s+/)[0]);
    const command = query('/bin/ps','-ww','-p',String(pid),'-o','command=');
    const mapping = query('/usr/sbin/lsof','-nP','-a','-p',String(pid),'-d','txt','-Ffin');
    const inode = fs.statSync(host.binary,{bigint:true}).ino.toString();
    return { mapped:mappedExecutable(mapping,host.binary,inode), profileLock:macProfileOwned(host.dataDir,pid),
        portFilePresent:fs.existsSync(require('node:path').join(host.dataDir,'DevToolsActivePort')), hasDebug:/--remote-debugging/.test(command),
        profileOverride:/--(user-data-dir|profile-directory)/.test(command), sandboxDisabled:/--no-sandbox/.test(command),
        recognizedAsEnhanced:!!macCreated(pid,host.binary) };
});
const pcs=execFileSync('/usr/sbin/sysctl',['-b','net.inet.tcp.pcblist_n'],{maxBuffer:8388608});
const netstat=query('/usr/sbin/netstat','-anW','-p','tcp');
const sample=macNetworkSample(query('/usr/bin/nettop','-m','tcp','-n','-L','1','-J','state'));
if (!sample) throw Error('Unrecognized TCP data');
const rows=sample.listeners;
const direct = fs.readFileSync(0,'utf8').split('\n').filter(s=>s.startsWith('tcp'));
const ports = direct.map(s=>s.trim().split(/\s+/)).filter(cols=>cols[5]==='LISTEN').map(cols=>Number(cols[3].split('.').at(-1)));
const portComparison = direct.length ? JSON.stringify(ports.sort())===JSON.stringify(rows.map(r=>r.port).sort()) : null;
const test = query(process.execPath,'--test','--test-reporter=tap','dist/installer/official/mac-process.test.js');
if (!/^# fail 0$/m.test(test) || !/^# skipped 0$/m.test(test)) throw Error('Native socket cases incomplete');
requireMacNetworkEvidence().then(()=>console.log(JSON.stringify({
    build:host.build.split(':')[0], node:process.version, existingDesktop:macHasDesktop(), current,
    netstatBytes:Buffer.byteLength(netstat), pcbBytes:pcs.length, pcbCount:pcs.readUInt32LE(4),
    shellTcpRows:direct.length, portComparison, nativeSocketTests:Number(/^# pass (\d+)$/m.exec(test)[1]),
    listeners:rows.length, ipv6:rows.filter(r=>r.family==='tcp6').length,
    wildcards:rows.filter(r=>r.local.startsWith('*')).length, preflight:true,
})));
'''


def need(ok, message):
    if not ok:
        raise ValueError(message)


def command(cwd, *args):
    return subprocess.run(args, cwd=cwd, capture_output=True, timeout=90, text=True, check=True).stdout.strip()


def stage(path, pin, work):
    data = path.read_bytes()
    need(sha256(data).hexdigest() == pin, 'Candidate manifest digest mismatch')
    candidate = json.loads(data)
    version = candidate['version']
    need(re.fullmatch(r'\d+\.\d+\.\d+', version), 'Expected a numbered candidate')
    item = candidate['archives']['macos-arm64']
    name = f'session-board-{version}-macos-arm64'
    need(item['version'] == version and item['file'] == name + '.tar.gz', 'Mac archive identity mismatch')
    raw = (path.parent / item['file']).read_bytes()
    need(sha256(raw).hexdigest() == item['archiveSha256'], 'Wrong archive')
    with tarfile.open(fileobj=io.BytesIO(raw), mode='r:gz') as archive:
        for member in archive:
            parts = Path(member.name).parts
            need(parts and parts[0] == name and '..' not in parts and (member.isfile() or member.isdir()),
                 'Unsafe member')
        archive.extractall(work, filter='data')
    root = work / name
    release = json.loads((root/'release.json').read_bytes())
    need(release['platform'] == 'macos-arm64' and release['version'] == version, 'Release mismatch')
    return root, dict(commit=candidate['commit'], sourceSha256=candidate['candidate']['sourceSha256'],
                      version=version, archiveSha256=item['archiveSha256'], runtimeSha256=item['runtimeSha256'])


def verify(root, identity):
    files = root / 'dist'
    h = sha256()
    for path in sorted((item for item in files.rglob('*') if item.is_file()), key=lambda p: p.relative_to(files).as_posix()):
        h.update(path.relative_to(files).as_posix().encode() + b'\0' + sha256(path.read_bytes()).digest())
    need(h.hexdigest() == identity['runtimeSha256'], 'Runtime mismatch')


def sample(text, manager):
    session, native, result = text.strip().splitlines()
    need(session == manager, 'Unexpected launch context')
    _, size, count, start, end, own = native.split()
    record = json.loads(result)
    return dict(context=manager, nativePcbBytes=int(size), nativeCount=int(count),
                frameSizes=[int(start),int(end)], procPidInfoSelf=own == '1',
                **record)


def observe(work, root):
    node = shutil.which('node')
    need(node and Path(node).is_absolute(), 'Node missing')
    (work/'probe.c').write_text(C_PROBE)
    command(work, '/usr/bin/xcrun','clang','-Os','probe.c','-o','probe')
    (root/'observe.cjs').write_text(NODE_PROBE)
    script = f'''#!/bin/zsh
set -eu
umask 077
export PATH=/usr/bin:/bin:/usr/sbin:/sbin LC_ALL=C
cd {shlex.quote(str(work))}
/bin/launchctl managername
./probe
cd {shlex.quote(root.name)}
/usr/sbin/netstat -anW -p tcp | {shlex.quote(node)} observe.cjs
'''
    app = work/'Evidence.app'
    binary = app/'Contents/MacOS/observe'
    binary.parent.mkdir(parents=True)
    info = dict(CFBundleIdentifier='com.hongyong.enhancer-test.net-preflight', CFBundleName='TCP Preflight',
                CFBundleExecutable='observe', CFBundlePackageType='APPL', LSUIElement=True)
    (app/'Contents/Info.plist').write_bytes(plistlib.dumps(info))
    binary.write_text(script.replace('umask 077', 'umask 077\nexec >'+shlex.quote(str(work/'gui-result'))))
    binary.chmod(0o700)
    command(work, '/usr/bin/codesign','--sign','-',str(app))
    command(work, '/usr/bin/codesign','--verify','--deep','--strict',str(app))
    manager = command(work, '/bin/launchctl','managername')
    initial = sample(command(work,'/bin/zsh','-c',script),manager)
    command(work,'/usr/bin/open','-W','-n','-g',str(app))
    gui = sample((work/'gui-result').read_text(),'Aqua')
    need(gui['build'] == initial['build'], 'Host updated during observation')
    return initial, gui


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('manifest', type=Path)
    parser.add_argument('--sha256', required=True)
    args = parser.parse_args()
    need(platform.system()=='Darwin' and platform.machine()=='arm64' and os.getuid() != 0
         and Path('/dev/console').stat().st_uid == os.getuid(), 'Ordinary console owner on Apple Silicon required')
    with TemporaryDirectory(prefix='enhancer-network-') as temporary:
        work = Path(temporary).resolve()
        root, identity = stage(args.manifest, args.sha256, work)
        verify(root, identity)
        before, gui = observe(work, root)
        targets = ['mac-host','mac-process','mac-network','mac-launch','socket','document','shim','launcher',
                   'control','debug-discovery','launch']
        tap = command(root, 'node','--test','--test-reporter=tap',
                      *(f'dist/installer/official/{test}.test.js' for test in targets))
        counts = dict((k,int(n)) for k,n in re.findall(r'^# (tests|pass|fail|skipped) (\d+)$',tap,re.M))
        need(counts.get('pass') and counts['fail'] == 0, 'No native regression results')
        verify(root, identity)
        print(json.dumps(dict(scope='macos-preflight-only', releaseApproval=False, **identity,
                              observedAt=datetime.now(timezone.utc).isoformat(), os=platform.mac_ver()[0],
                              osBuild=command(root,'/usr/bin/sw_vers','-buildVersion'), arch=platform.machine(),
                              probeSha256=sha256(Path(__file__).read_bytes()).hexdigest(),
                              context=[before,gui], tests=counts), indent=2))


if __name__ == '__main__':
    main()
