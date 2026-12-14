"""Only allow-listed local log fields for the already-documented samples."""
from pathlib import Path
from datetime import datetime
from hashlib import sha256
import re, json, sys
if sys.argv[1:] != ['--read-existing']:
    sys.exit('Read-only collection requires --read-existing')
root = Path.home()
receipt = json.loads((root/'.local/share/codex-enhancer/official/state/official/launch.json').read_text())
start = datetime.fromisoformat(receipt['startedAt'])
known = {'41a55df340b4': 'C', 'c035fba0e6f8': 'W', '79155cfbe706': 'W2'}
rows = []
for f in (root/'.local/state/codex/logs/2026/12/14').glob('codex-desktop*.log'):
    if str(receipt['pid']) not in f.name: continue
    for line in f.open(errors='ignore'):
        match = re.search(r'chatgpt_conversation_refetch_(started|completed)\b',line)
        if not match: continue
        fields = dict(re.findall(r'\b(conversationId|statusBefore|statusAfter|currentNodeApplied|reason|asyncStatus)=([^\s]+)',line))
        alias = known.get(sha256(fields.pop('conversationId','').encode()).hexdigest()[:12])
        if not alias: continue
        stamp = re.search(r'\d{4}-\d\d-\d\dT[\d:.]+Z',line)
        if not stamp or datetime.fromisoformat(stamp[0]) < start: continue
        safe = {'true','false','missed_messages','explicit_update','work_followup','idle','error','streaming','active-tpp-turn','active-async-turn','null',*'1234567'}
        rows.append(dict(sample=alias,at=stamp[0],event=match[1],**{k:v if v in safe else 'other' for k,v in fields.items()}))
print(json.dumps(sorted(rows,key=lambda e:e['at']), indent=2))
