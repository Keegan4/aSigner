"""Runs the sign model off the event loop, on threads of its own.

A prediction is pure CPU work, so running more at once than there are cores
only makes each one slower. Keeping them out of the threadpool that REST
requests share means a busy practice session cannot hold up the rest.
"""
import asyncio
import os
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from typing import TypeVar

from app.core.config import get_settings

T = TypeVar("T")


@lru_cache
def _executor() -> ThreadPoolExecutor:
    threads = get_settings().inference_threads or os.cpu_count() or 1
    return ThreadPoolExecutor(threads, thread_name_prefix="inference")


async def run_inference(fn: Callable[..., T], *args) -> T:
    """Call `fn` on an inference thread, after any calls already waiting for one."""
    return await asyncio.get_running_loop().run_in_executor(_executor(), fn, *args)
