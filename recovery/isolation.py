"""Quarantine already-registered Mac materials. No app construction, signing or launch."""
import os
from pathlib import Path
import platform
import plistlib
import re
import subprocess
import sys
import uuid

from files import canonical, digest, directory, document, encode, fingerprint, opened, present, require
from inventory import inventory
from receipts import MAC, MAC_ARCHIVE, mac_storage, historical_location, verify_copy
from snapshots import move_exclusive, sync_dir, verify, write_new


OFFICIAL = 'anchor apple generic and identifier "com.openai.codex" and certificate leaf[subject.OU] = "2DC432GLL2"'


def signature(path, official):
    directory(path, owned=False)
    requirements = ['-R=' + OFFICIAL] if official else []
    sign = '/usr/bin/codesign'
    checked = subprocess.run([sign, '--verify', '--deep', '--strict', *requirements, path], capture_output=True)
    require(checked.returncode == 0, 'mac-signature')
    details = subprocess.run([sign, '--display', '--verbose=4', path], capture_output=True)
    match = re.search(rb'^CDHash=([0-9a-f]{40})$', details.stderr, re.M)
    require(details.returncode == 0 and match, 'mac-code-hash')
    if official:
        with opened(path / 'Contents/_CodeSignature/CodeResources', owned=False) as stream:
            seal = plistlib.load(stream)['files2']['Resources/app.asar']['hash2']
        require(isinstance(seal, bytes) and seal.hex() == fingerprint(path / MAC_ARCHIVE, owned=False),
                'mac-resource-seal')
    return match[1].decode()


def native_checks(state, receipt, copy, original):
    require(sys.platform == 'darwin' and platform.machine() == 'arm64' and os.geteuid() != 0, 'native-mac-required')
    source = Path(receipt['source']['path'])
    require(source.parent in (Path('/Applications'), Path.home() / 'Applications') and
            source.name in ('Codex.app', 'ChatGPT.app'), 'unknown-mac-original')
    stock = signature(source, True)
    current = signature(copy, False)
    if 'mac' in receipt:
        require(current == receipt['mac']['patchedCodeHash'] and
                signature(original, True) == receipt['mac']['originalCodeHash'], 'mac-historical-signature')
    active = subprocess.run(['/usr/sbin/lsof', '-n', '-P', '-t', '+D', state], capture_output=True)
    require(active.returncode == 1 and not active.stderr and not active.stdout, 'mac-writers-or-unknown')
    return stock


def validate(state, vault, pin, host):
    require(state.name == 'state' and not any(part.lower().endswith('.app') or part.lower() in
            ('applications', '.codex', 'keychains', 'codex-home') for part in state.parts), 'mac-root')
    if os.name == 'nt':
        directory(state, private=True)
    else:
        require(not directory(state).st_mode & 0o022, 'shared-mac-state')
    require(not present(state / '.mac-copy') and not present(state / '.mac-copy-lock'), 'mac-unresolved-transaction')
    previous = verify(vault, pin)['inventory']
    current = inventory(state, host)
    kind, receipt = verify_copy(state)
    require(kind in ('mac-bundle', 'mac-metadata') and receipt['status'] == 'installed', 'mac-receipt')
    for key in ('kind', 'sourceId', 'receiptSha256', 'hostId', 'members'):
        require(previous.get(key) == current.get(key), 'mac-backup-mismatch')
    stored = mac_storage(state)
    backup = Path(receipt['backup']['archive'])
    original = backup.parents[2] if kind == 'mac-bundle' else backup.parent
    moves = [(state / MAC, stored / 'copy'), (original, stored / 'original')]
    locations = [historical_location(*pair) for pair in moves]
    for item in locations:
        directory(item)
    if kind == 'mac-metadata':
        require({p.name for p in locations[1].iterdir()} == {backup.name, backup.name + '.mac-signature'},
                'mixed-mac-backups')
    stock = native_checks(state, receipt, *locations)
    proof = dict(format=1, source=current['sourceId'], receipt=current['receiptSha256'], stock=stock,
                 snapshot=pin, moves=[[str(a), str(b)] for a, b in moves], cutover=False)
    if present(stored):
        directory(stored, private=True)
        require({p.name for p in stored.iterdir()} <= {'plan.json', 'copy', 'original'}, 'unknown-isolation-data')
        require(document(stored / 'plan.json') == proof, 'mac-isolation-conflict')
    return stored, proof, moves


def isolate(state, vault, pin, host=None, confirm=None):
    state = canonical(state)
    stored, proof, moves = validate(state, vault, pin, host)
    confirmation = digest(encode(proof))
    if confirm is not None:
        require(confirm == confirmation, 'review-current-mac-plan')
        if not present(stored):
            staging = state / ('.recovery-plan-' + str(uuid.uuid4()))
            staging.mkdir(mode=0o700)
            write_new(staging / 'plan.json', [encode(proof)])
            sync_dir(staging)
            move_exclusive(staging, stored)
            sync_dir(state)
        for before, after in moves:
            require(validate(state, vault, pin, host)[1] == proof, 'mac-state-changed')
            if not present(after):
                move_exclusive(before, after)
                sync_dir(before.parent)
                sync_dir(stored)
        require(validate(state, vault, pin, host)[1] == proof, 'mac-isolation-readback')
    return dict(**proof, confirm=confirmation, isolated=all(present(after) for _, after in moves))
