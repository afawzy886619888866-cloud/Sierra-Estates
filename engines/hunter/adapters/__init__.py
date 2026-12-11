"""Source adapters: dubizzle, bayut, aqarmap, facebook groups, whatsapp DMs.

All adapters share the :class:`engines.hunter.adapters.base.BaseAdapter`
contract (discover → parse → run) and never decide owner/broker themselves —
that is ``BrokerFilter``'s job downstream.
"""
from __future__ import annotations
