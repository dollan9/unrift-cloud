#!/usr/bin/env python3
"""Narrow periodic invocation of the enabled UNRIFT knowledge archive worker."""
import hashlib
import hmac
import json
import subprocess
import time
import urllib.error
import urllib.request

CONTAINER = "unrift-adapter-adapter-1"
URL = "https://unrift-cloud.vercel.app/api/internal/knowledge-archive"

class RejectRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None

def main():
    raw = subprocess.check_output(
        ["/usr/bin/docker", "exec", CONTAINER, "printenv", "UNRIFT_API_TOKEN"],
        stderr=subprocess.DEVNULL, timeout=5,
    )
    token = raw.decode("utf-8").rstrip("\n")
    if not token:
        raise RuntimeError("Archive runner credential unavailable")
    now = str(int(time.time()))
    signature = hmac.new(token.encode(), ("unrift.archive.tick.v1\n" + now).encode(), hashlib.sha256).hexdigest()
    request = urllib.request.Request(URL, data=b"", method="POST", headers={
        "X-Unrift-Archive-Time": now,
        "X-Unrift-Archive-Signature": signature,
        "Content-Type": "application/json",
    })
    try:
        with urllib.request.build_opener(RejectRedirect()).open(request, timeout=48) as response:
            # Never log a response payload: it may contain private status metadata.
            if response.headers.get_content_type() != "application/json":
                raise RuntimeError("Archive worker did not return JSON")
            body = json.loads(response.read(65536))
            if body.get("ok") is not True:
                raise RuntimeError("Archive worker reported failure")
            print("UNRIFT archive tick: HTTP", response.status)
    except urllib.error.HTTPError as error:
        print("UNRIFT archive tick: HTTP", error.code)
        raise SystemExit(1)
    except urllib.error.URLError:
        print("UNRIFT archive tick: connection unavailable")
        raise SystemExit(1)

if __name__ == "__main__":
    try:
        main()
    except (subprocess.SubprocessError, RuntimeError, ValueError):
        print("UNRIFT archive tick: configuration unavailable")
        raise SystemExit(1)
