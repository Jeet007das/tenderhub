"""The UI agent's browser port: Playwright MCP, attached to the admin's own Chrome through the Playwright Extension.

The Playwright MCP server runs next to TenderHub (Procfile: `playwright`, tools/playwright-mcp) with `--extension`, so
it drives the Chrome the admin already uses, not a separate browser. On the first browser call of a session the
extension shows its connect page in Chrome; the admin picks the TenderHub tab and allows it. That approval belongs to
one MCP session, so this adapter keeps a single session open across runs and opens a new one only when it drops (for
example after the MCP server restarts).

A worker task owns the session: the MCP client's anyio scopes must be closed by the task that opened them, and request
tasks come and go. Calls reach the worker through a queue, one at a time (there is one tab to drive). Only the tools
the engine uses are allowed; navigation, script runners, uploads, tab creation and closing are refused.

The server can forget a session while it sits idle (overnight, or after the laptop sleeps). It then answers 404, the
request never runs, and the call is sent once more in a new session instead of failing the run.
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
from collections.abc import AsyncGenerator
from typing import Any

log = logging.getLogger("ai.browser")

ALLOWED_TOOLS = frozenset(
    {
        "browser_tabs",
        "browser_evaluate",
        "browser_click",
        "browser_type",
        "browser_fill_form",
        "browser_press_key",
        "browser_select_option",
        "browser_wait_for",
        "browser_find",
        "browser_snapshot",
        "browser_hover",
        "browser_console_messages",
    }
)
TAB_ACTIONS = frozenset({"list", "select"})

Job = tuple[str, dict[str, Any], float, "asyncio.Future[tuple[str, bool]]"]


class SessionLost(Exception):
    """The server no longer has the MCP session. The request didn't run, so it is safe to send it again."""


def session_lost(exc: BaseException) -> bool:
    """A 404 for our session id (possibly inside the anyio task group's ExceptionGroup)."""
    from mcp.shared.exceptions import SessionNotFoundError

    if isinstance(exc, SessionNotFoundError | SessionLost):
        return True
    if isinstance(exc, BaseExceptionGroup):
        return any(session_lost(e) for e in exc.exceptions)
    return False


class PlaywrightMcp:
    def __init__(self, url: str) -> None:
        self.url = url
        self._queue: asyncio.Queue[Job | None] | None = None
        self._worker: asyncio.Task[None] | None = None
        self._lock = asyncio.Lock()
        self._connected = False

    @property
    def connected(self) -> bool:
        """A call went through in the current session (the user allowed the connection)."""
        return self._connected and self._worker is not None and not self._worker.done()

    async def call(self, tool: str, arguments: dict[str, Any], *, seconds: float = 30.0) -> tuple[str, bool]:
        if tool not in ALLOWED_TOOLS:
            return f"### Error\n{tool} is not allowed for the UI agent.", False
        if tool == "browser_tabs" and arguments.get("action") not in TAB_ACTIONS:
            return "### Error\nThe UI agent may only list and select tabs.", False
        if tool == "browser_console_messages":
            arguments = {"level": "error"}  # errors only, never saved to a file
        async with self._lock:
            for attempt in (1, 2):
                if self._worker is None or self._worker.done():
                    self._queue = asyncio.Queue()
                    self._worker = asyncio.create_task(self._serve(self._queue), name="playwright-mcp")
                assert self._queue is not None
                done: asyncio.Future[tuple[str, bool]] = asyncio.get_running_loop().create_future()
                await self._queue.put((tool, arguments, seconds, done))
                try:
                    return await asyncio.wait_for(asyncio.shield(done), seconds + 10)
                except TimeoutError:
                    return "### Error\nThe browser didn't answer in time.", False
                except SessionLost:
                    if attempt == 2:
                        return "### Error\nPlaywright MCP lost the session twice.", False
                    log.info("playwright mcp session expired; opening a new one")
                    await self._finished(self._worker)
            raise AssertionError("unreachable")

    @contextlib.asynccontextmanager
    async def _session(self) -> AsyncGenerator[Any]:
        """One MCP client session (tests replace this)."""
        import httpx2
        from mcp import Client
        from mcp.client.streamable_http import streamable_http_client

        async with (
            httpx2.AsyncClient(timeout=httpx2.Timeout(30.0, read=600.0)) as http,
            Client(streamable_http_client(self.url, http_client=http), cache=None) as client,
        ):
            yield client

    async def _serve(self, queue: asyncio.Queue[Job | None]) -> None:
        try:
            async with self._session() as client:
                log.info("playwright mcp session open")
                while True:
                    job = await queue.get()
                    if job is None:
                        return
                    tool, arguments, seconds, done = job
                    try:
                        result = await client.call_tool(tool, arguments, read_timeout_seconds=seconds)
                    except Exception as exc:
                        if not done.done():
                            if session_lost(exc):
                                done.set_exception(SessionLost())
                            else:
                                done.set_result((f"### Error\n{type(exc).__name__}", False))
                        if not isinstance(exc, TimeoutError):
                            raise  # the session is broken: end it; the next call opens a new one
                        continue
                    text = "\n".join(getattr(c, "text", "") for c in result.content if getattr(c, "text", None))
                    if not result.is_error:
                        self._connected = True
                    if not done.done():
                        done.set_result((text, not result.is_error))
        except Exception as exc:
            if session_lost(exc):
                log.info("playwright mcp session ended: the server no longer has it")
            else:
                log.warning("playwright mcp unavailable (%s)", type(exc).__name__)
        finally:
            self._connected = False
            while not queue.empty():
                job = queue.get_nowait()
                if job is not None and not job[3].done():
                    job[3].set_result(("### Error\nPlaywright MCP isn't reachable.", False))

    @staticmethod
    async def _finished(worker: asyncio.Task[None] | None) -> None:
        """Wait (briefly) for a worker whose session broke to wind down, so the next call opens a fresh one."""
        if worker is None or worker.done():
            return
        with contextlib.suppress(Exception):
            await asyncio.wait_for(asyncio.shield(worker), 5)

    async def aclose(self) -> None:
        worker, queue = self._worker, self._queue
        self._worker = self._queue = None
        if worker is None or worker.done():
            return
        if queue is not None:
            await queue.put(None)
        try:
            await asyncio.wait_for(worker, 5)
        except TimeoutError, asyncio.CancelledError:
            worker.cancel()
            with contextlib.suppress(BaseException):
                await worker
