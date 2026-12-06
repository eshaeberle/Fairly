#!/bin/bash
# Finder can launch scripts from a different directory. Start the server from this folder.
cd "$(dirname "$0")" || exit 1
# Replace the wrapper shell so the server receives terminal signals directly.
exec python3 server.py
