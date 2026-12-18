import json
from pathlib import Path
import sys

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root / "acceptance"))

from release_gate import DELIVERY_CHECKS, INSTALLATION_ASSERTIONS, acceptance_scope_at, check_platforms

checks, tests = acceptance_scope_at(root)
print(json.dumps({
    "automated": sorted({*tests, "gate-tests", *DELIVERY_CHECKS}),
    "delivery": sorted(DELIVERY_CHECKS),
    "checks": {key: sorted(check_platforms(key)) for key in checks},
    "installations": [
        {"mode": mode, "platform": platform, "assertions": assertions}
        for (mode, platform), assertions in INSTALLATION_ASSERTIONS.items()
    ],
}))
