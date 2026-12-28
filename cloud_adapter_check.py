"""Round trip two independent tabs through the team's snapshot interface."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

from playwright.sync_api import expect, sync_playwright


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def check(browser, url):
    errors = []

    def open_tab():
        tab = browser.new_page()
        tab.set_default_timeout(6000)
        tab.on("pageerror", lambda e: errors.append(str(e)))
        tab.add_init_script("""
            window.writes=0
            window.cloud={
              register(adapter){ window.shelf=adapter; return adapter.refresh() },
              changed(){ window.writes++ }
            }
        """)
        tab.goto(url)
        expect(tab.get_by_text("No documents yet")).to_be_visible()
        assert tab.evaluate("writes") == 0
        return tab

    first, second = open_tab(), open_tab()
    first.locator("#action button").click()
    first.locator('[name="title"]').fill('Allocation <b>check</b>')
    first.locator('[name="body"]').fill("Send artwork to client by Monday")
    first.get_by_text("Save source").click()
    expect(first.locator("#source")).to_contain_text("Allocation <b>check</b>")
    first.locator("nav").get_by_text("Tasks").click()
    first.locator('[data-key="picked"]').check()
    first.locator('[data-key="owner"]').fill("Lee")
    first.locator("nav").get_by_text("Search").click()
    first.get_by_label("Search terms").fill("artwork")
    first.get_by_text("Save query").click()
    expect(first.locator("#toast")).to_contain_text("Query saved")
    snapshot = first.evaluate("shelf.read()")
    assert first.evaluate("writes") == 4
    assert len(snapshot["records"]) == len(snapshot["tasks"]) == 1

    push = "async snapshot => { await shelf.write(snapshot); await shelf.refresh() }"
    second.evaluate(push, snapshot)
    second.locator("nav").get_by_text("Tasks").click()
    expect(second.locator('[data-key="owner"]')).to_have_value("Lee")
    assert second.evaluate("writes") == 0
    second.locator("nav").get_by_text("Documents").click()
    second.get_by_text("Retire", exact=True).click()
    second.get_by_text("Confirm", exact=True).click()
    expect(second.locator("#source")).to_contain_text("withdrawn")
    returned = second.evaluate("shelf.read()")
    first.evaluate(push, returned)
    first.locator("nav").get_by_text("Changes").click()
    expect(first.locator("#body")).to_contain_text("Source removed")
    assert first.evaluate("shelf.read()") == returned
    assert first.evaluate("""async () => {
      for (const edit of [
          s=>s.records[0].ranks={"<b>":1},
          s=>s.logs[0].events[0].id='1);bad()',
          s=>s.clients[0].id='1" bad',
          s=>s.records[0].status='<b>active</b>',
          s=>s.logs[0].events[0].previous.revision='1'
      ]) {
        const copy=await shelf.read()
        edit(copy)
        try {
          await shelf.write(copy)
          if (!copy.records[0].ranks || (await shelf.read()).records[0].ranks) return false
        } catch {}
      }
      return true
    }""")
    assert first.evaluate("shelf.read()") == returned
    first.evaluate(push, None)
    assert first.evaluate("shelf.read()")["records"] == []
    assert not errors, errors
    print("BriefShelf shared collection passed")


if __name__ == "__main__":
    host = partial(Quiet, directory="_site")
    with ThreadingHTTPServer(("127.0.0.1", 0), host) as server, sync_playwright() as p:
        Thread(target=server.serve_forever, daemon=True).start()
        browser = p.chromium.launch()
        try:
            check(browser, f"http://127.0.0.1:{server.server_port}/")
        finally:
            browser.close()
            server.shutdown()
