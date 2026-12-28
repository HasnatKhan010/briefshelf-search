"""Exercise the Tasks workflow against a disposable static demo."""
import json
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

from playwright.sync_api import expect, sync_playwright


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


with ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory="_site")) as server, sync_playwright() as p:
    Thread(target=server.serve_forever, daemon=True).start()
    browser = p.chromium.launch()
    page = browser.new_page()
    page.set_default_timeout(9000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    url = sys.argv[1] if len(sys.argv) > 1 and sys.argv[1].startswith("http") else f"http://127.0.0.1:{server.server_port}/"
    page.goto(url)
    page.get_by_role("button", name="Tasks", exact=True).click()
    page.wait_for_selector(".work")
    page.evaluate("document.fonts.ready")
    for width in (320, 390, 768, 1024, 1366):
        page.set_viewport_size({"width": width, "height": 900})
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), width
        if "--capture" in sys.argv and width in (390, 1366):
            page.screenshot(path=f"_site/check{width}.png")
    page.locator(".upload input").set_input_files([
        {"name": "New client.md", "mimeType": "text/plain", "buffer": b"Notes\nSend client proofs by Monday <test>"},
        {"name": "Budget.txt", "mimeType": "text/plain", "buffer": b"Budget $175"}])
    expect(page.locator("#toast")).to_contain_text("Imported 2 of 2")
    row = page.locator(".taskline").filter(has_text="Send client proofs")
    row.locator("[data-key=picked]").check()
    row.locator("[data-key=owner]").fill("Robin")
    row.locator("[data-key=due]").fill("2027-06-15")
    page.get_by_label("Show lines").select_option(label="Money")
    expect(page.locator("#lines")).to_contain_text("Budget $175")
    with page.expect_download() as saved:
        page.locator("#handoff").click()
    body = saved.value.path().read_text(encoding="utf-8")
    assert all(x in body for x in ["Robin", "2027-06-15", "New client.md", "line 2"])
    assert "$175" not in body and "<test>" not in body
    assert not errors, errors
    print("Tasks passed", url)
    browser.close()
    server.shutdown()
