"""A broken publication record is not evidence that an upload can be reclaimed."""
import pytest

from persistence import PermanentStoreError
from tests.contracts.gateway.test_hosted_room_attachments_contract import _abort, _commit, _entry, _put, _room


@pytest.mark.parametrize("raw", ["{", "null", '{"attachments":null}', '{"attachments":[{"attachment_id":[]}]}'])
def test_abort_leaves_the_commitment_intact(backend, scope_a, monkeypatch, raw):
    store = backend.open(scope_a)
    _room(store)
    _, ids = _commit(store, [_entry(_put(store))], viewer=True, hold=True)
    with monkeypatch.context() as patch:
        patch.setattr("persistence.sqlite.gateway.hosted_room_attachments._owner_event",
                      lambda *args: {"payload_json": raw})
        with pytest.raises(PermanentStoreError):
            _abort(store, ids)
    assert _abort(store, ids) == 1
