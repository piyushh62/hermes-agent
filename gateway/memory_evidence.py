"""Host memory samplers and classification shared by lifecycle and status readers."""
import json
import logging
from datetime import datetime, UTC
from pathlib import Path
from typing import Any, Optional

logger = logging.getLogger(__name__)

# Thresholds on system MemAvailable.  ``critical`` doubles as the lifecycle
# ledger's OOM-suspicion heuristic: a level that makes a later unclean death
# "suspected OOM" already warns while the process is alive.
CRITICAL_AVAILABLE_KIB = 64 * 1024  # < 64 MiB available
CRITICAL_AVAILABLE_FRACTION = 0.05  # < 5% of MemTotal
_ELEVATED_AVAILABLE_KIB = 128 * 1024  # < 128 MiB available
_ELEVATED_AVAILABLE_FRACTION = 0.15  # < 15% of MemTotal
PRESSURE_CRITICAL = "critical"
_PRESSURE_TIERS = (  # order-sensitive: worst first
    (PRESSURE_CRITICAL, CRITICAL_AVAILABLE_KIB, CRITICAL_AVAILABLE_FRACTION),
    ("elevated", _ELEVATED_AVAILABLE_KIB, _ELEVATED_AVAILABLE_FRACTION),
)
# Every level ``classify_pressure`` (and so ``collect_memory_status``'s ``pressure``) can return.
PRESSURE_LEVELS = ("ok", *(tier[0] for tier in _PRESSURE_TIERS), "unknown")

def _nonneg_int(value: Any) -> Optional[int]:
    """Return *value* if it is a non-negative int (bools rejected), else None."""
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else None


def to_mb(kib: Any) -> Optional[int]:
    return None if _nonneg_int(kib) is None else kib // 1024


def parse_iso(value: Any) -> Optional[datetime]:
    try:
        parsed = datetime.fromisoformat(value) if isinstance(value, str) and value else None
    except ValueError:
        return None
    return parsed.replace(tzinfo=UTC) if parsed is not None and parsed.tzinfo is None else parsed


def classify_pressure(available_kib: Any, total_kib: Any) -> str:
    """``ok``/``elevated``/``critical`` from MemAvailable/MemTotal; ``unknown`` when the
    sample is missing/malformed — "could not read it" must never read as "fine"."""
    available, total = _nonneg_int(available_kib), _nonneg_int(total_kib)
    if available is None:
        return "unknown"
    fraction = available / total if total else None
    for level, kib_floor, frac_floor in _PRESSURE_TIERS:
        if available < kib_floor or (fraction is not None and fraction < frac_floor):
            return level
    return "ok"


def _proc_fields(path: str, wanted: dict[str, str]) -> dict[str, int]:
    """``{dst: int}`` for each ``src: dst`` key found in a ``Key: value`` or ``key value``
    (``/proc/vmstat``, cgroup ``memory.events``) file."""
    found: dict[str, int] = {}
    try:
        with open(path, encoding="utf-8-sig") as fh:
            for line in fh:
                key, *values = line.replace(":", " ", 1).split() or [""]
                if key in wanted:
                    found[wanted[key]] = int(values[0])
                    if len(found) == len(wanted):
                        break
    except (OSError, ValueError, IndexError):
        return {}
    return found


def sample_memory() -> dict[str, Any]:
    """Cheap /proc snapshot (KiB): own RSS + MemTotal/MemAvailable + swap used.  Linux-only
    (``{}`` elsewhere), never raises; the 30s heartbeat embeds it so OOM cycles are classifiable."""
    sample = _proc_fields("/proc/self/status", {"VmRSS": "rss_kib"})
    mem = _proc_fields("/proc/meminfo", {"MemTotal": "mem_total_kib", "MemAvailable": "mem_available_kib",
                                         "SwapTotal": "SwapTotal", "SwapFree": "SwapFree"})
    swap_total, swap_free = mem.pop("SwapTotal", None), mem.pop("SwapFree", None)
    sample.update(mem)
    if swap_total is not None and swap_free is not None:
        sample["swap_used_kib"] = swap_total - swap_free
    return sample


_PSI_ROOT = Path("/proc/pressure")


def _psi_fields(path: Path) -> dict[str, float]:
    """``{some_avg10, some_avg60, full_avg10, full_avg60}`` from one PSI file, whose lines read
    ``some avg10=0.00 avg60=0.00 avg300=0.00 total=0``."""
    fields: dict[str, float] = {}
    with open(path, encoding="utf-8-sig") as fh:
        for line in fh:
            kind, *pairs = line.split() or [""]
            if kind not in ("some", "full"):
                continue
            for key, _, value in (pair.partition("=") for pair in pairs):
                if key in ("avg10", "avg60"):
                    fields[f"{kind}_{key}"] = float(value)
    return fields


def sample_pressure_stall(root: Optional[Path] = None) -> dict[str, dict[str, float]]:
    """Linux PSI stall percentages: ``{"memory": {...}, "io": {...}}`` from ``/proc/pressure``
    (``root`` overrides it for tests).  A resource whose file is missing or unparsable is left
    out, so off Linux the result is ``{}``.  Never raises."""
    base = _PSI_ROOT if root is None else root
    sample: dict[str, dict[str, float]] = {}
    for resource in ("memory", "io"):
        try:
            if fields := _psi_fields(base / resource):
                sample[resource] = fields
        except (OSError, ValueError):
            continue
    return sample


_VMSTAT_PATH = "/proc/vmstat"
_CGROUP_ROOT = Path("/sys/fs/cgroup")
def _cgroup_v2_events_path() -> Optional[Path]:
    """This process's cgroup v2 ``memory.events``, or ``None`` without a unified-hierarchy entry.
    Resolve membership per sample: a supervisor can move a running gateway."""
    try:
        from gateway.cgroup_cleanup import own_cgroup_path

        own = own_cgroup_path()
    except (ImportError, OSError, ValueError):
        return None
    return _CGROUP_ROOT / own.lstrip("/") / "memory.events" if own else None


def sample_oom_kills() -> dict[str, Any]:
    """Kernel OOM-kill counters, so the next boot can tell whether the kernel OOM-killed a
    process while this life was dying: ``boot_id``, ``host_oom_kills`` (``oom_kill`` in
    ``/proc/vmstat``, host-wide: counts every process the kernel OOM-killed) and
    ``cgroup_oom_kills`` (``oom_kill`` in this process's cgroup v2 ``memory.events``: only kills
    inside the gateway's own cgroup, i.e. its systemd unit or container, tool subprocesses
    included) with ``cgroup_id`` (the cgroup directory's inode: a recreated cgroup, e.g. after a
    systemd unit or container restart, gets a new one and a counter reset to 0).  Each key is
    present only when readable: Linux-only (``{}`` elsewhere), cgroup v1 has no counter.  Never
    raises."""
    sample: dict[str, Any] = {}
    try:
        from hermes_cli.process_identity import live_boot_id

        if boot_id := live_boot_id():
            sample["boot_id"] = boot_id
    except Exception:
        logger.debug("boot_id unavailable for the OOM-kill sample", exc_info=True)
    sample.update(_proc_fields(_VMSTAT_PATH, {"oom_kill": "host_oom_kills"}))
    if (events := _cgroup_v2_events_path()) is not None and (
            counter := _proc_fields(str(events), {"oom_kill": "cgroup_oom_kills"})):
        try:
            sample.update(counter, cgroup_id=events.parent.stat().st_ino)
        except (OSError, ValueError):
            pass  # cgroup removed between the read and the stat: no comparable counter
    return sample


def read_json(path: Path) -> Optional[dict[str, Any]]:
    try:
        data = json.loads(path.read_text(encoding="utf-8-sig"))
    except (OSError, ValueError):
        return None
    return data if isinstance(data, dict) else None
