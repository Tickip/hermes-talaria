"""Talaria is a dashboard-only plugin: its web app lives in ``dashboard/``.

Hermes serves those files at ``/dashboard-plugins/talaria/app/index.html``.
There is nothing to register on the agent side.
"""


def register(ctx) -> None:  # noqa: D401 - Hermes plugin entry point
    return None
