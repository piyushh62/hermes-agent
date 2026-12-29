"""Exit reasons shared by gateway readers and writers."""
from typing import Any

# ``exit_reason`` values the out-of-loop watchdogs (gateway/shutdown_watchdog.py) stamp together with
# ``gateway_state: degraded`` right before they hard-exit a wedged process (#113372).
WATCHDOG_EXIT_REASONS = frozenset({"loop_liveness_watchdog", "shutdown_watchdog"})


def is_watchdog_exit_reason(reason: Any) -> bool:  # str check first: an unhashable one would raise
    return isinstance(reason, str) and reason in WATCHDOG_EXIT_REASONS
