"""Exercise the published UI on desktop and mobile. Uses only synthetic data."""
import sys
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread

from playwright.sync_api import expect, sync_playwright


def check(browser, url, width):
    page = browser.new_page(viewport={"width": width, "height": 960})
    page.set_default_timeout(5000)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.goto(url)
    mark = page.locator("mark")
    expect(mark).to_contain_text("18 June")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    if "--capture" in sys.argv:
        page.screenshot(path=f"_site/check-{width}.png", full_page=True)
    page.locator(".rev").last.click()
    expect(page.locator(".prose")).to_contain_text("12 June")
    page.get_by_label("Workspace").select_option("2")
    expect(mark).to_contain_text("24 June")
    page.get_by_label("Workspace").select_option("1")
    expect(mark).to_contain_text("18 June")
    query = page.get_by_label("Search terms")

    def search(text):
        query.fill(text)
        query.press("Enter")

    search("Review schedule")
    expect(page.get_by_text("Conflicting records")).to_be_visible()
    expect(page.get_by_text("Export passage")).to_have_count(0)
    search("handoff")
    expect(mark).to_contain_text("18 June")
    page.get_by_text("Retire", exact=True).click()
    page.get_by_text("Confirm", exact=True).click()
    for mode in ("keyword", "semantic", "hybrid"):
        page.locator(".segmented").get_by_text(mode).click()
        expect(page.get_by_text("No reliable match")).to_be_visible()
    page.get_by_label("Workspace").select_option("new")
    page.locator("[name=name]").fill("Testing")
    page.get_by_role("button", name="Create workspace").click()
    page.locator("#action button").click()
    page.locator("[name=title]").fill("Notes")
    page.locator("textarea").fill("📚 Intro\n\nZircon")
    page.get_by_text("Save source").click()
    page.locator("nav").get_by_text("Search").click()
    search("Zircon")
    expect(mark).to_have_text("Zircon")
    assert page.locator(".prose").text_content().replace("\r", "") == "📚 Intro\n\nZircon"
    page.get_by_text("New revision").click()
    page.locator("textarea").fill("Copper")
    page.locator("[name=replace]").check()
    page.get_by_text("Save source").click()
    expect(page.locator(".rev")).to_have_count(2)
    page.reload()
    expect(mark).to_contain_text("18 June")
    assert not errors, errors
    print(width, "passed")
    page.close()


if __name__ == "__main__":
    with ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory="_site")) as server:
        Thread(target=server.serve_forever, daemon=True).start()
        url = next((s for s in sys.argv if s.startswith("http")), f"http://127.0.0.1:{server.server_port}/")
        with sync_playwright() as p:
            browser = p.chromium.launch()
            for width in (1366, 390):
                check(browser, url, width)
            browser.close()
        server.shutdown()
