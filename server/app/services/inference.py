"""Runs the sign model off the event loop, on threads of its own.

A prediction is mostly CPU work outside Python, but not all of it: around it the
threads compete with the event loop for the interpreter. Beyond two they only
take it from the loop, whatever the number of cores, and everything else waits
(docs/capacity.md has the numbers). More processes use more cores. Keeping them out of the threadpool that REST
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

# In one process; see above.
MAX_THREADS = 2


@lru_cache
def _executor() -> ThreadPoolExecutor:
    threads = get_settings().inference_threads or min(MAX_THREADS, os.cpu_count() or 1)
    return ThreadPoolExecutor(threads, thread_name_prefix="inference")


async def run_inference(fn: Callable[..., T], *args) -> T:
    """Call `fn` on an inference thread, after any calls already waiting for one."""
    return await asyncio.get_running_loop().run_in_executor(_executor(), fn, *args)
