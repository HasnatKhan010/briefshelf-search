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
    mark = page.locator("#source mark")
    expect(mark).to_contain_text("18 June")
    page.evaluate("document.fonts.ready")
    page.keyboard.press("/")
    expect(page.get_by_label("Search terms")).to_be_focused()
    page.get_by_label("Reading view").click()
    expect(page.locator("dialog mark")).to_contain_text("18 June")
    page.keyboard.press("Escape")
    expect(page.get_by_label("Reading view")).to_be_focused()
    page.context.grant_permissions(["clipboard-read", "clipboard-write"])
    page.get_by_label("Copy passage").click()
    assert page.evaluate("navigator.clipboard.readText()") == mark.text_content()
    page.locator("nav").get_by_text("Documents").click()
    expect(page.locator(".hit").first).to_be_visible()
    page.keyboard.press("/")
    expect(page.get_by_label("Search terms")).to_be_focused()
    expect(mark).to_contain_text("18 June")
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.get_by_text("Compare", exact=True).click()
    expect(page.locator(".diff-del").first).to_contain_text("12 June")
    expect(page.locator(".diff-add").first).to_contain_text("18 June")
    page.get_by_text("Done", exact=True).click()
    if "--capture" in sys.argv:
        page.screenshot(path=f"_site/check-{width}.png", full_page=True)
    page.locator(".rev").last.click()
    expect(page.locator("#source .prose")).to_contain_text("12 June")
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
    if "--capture" in sys.argv:
        page.screenshot(path=f"_site/conflict-{width}.png", full_page=True)
    expect(page.get_by_text("Export passage")).to_have_count(0)
    search("handoff")
    expect(mark).to_contain_text("18 June")
    page.get_by_text("Save query").click()
    expect(page.locator("#toast")).to_contain_text("Query saved")
    page.get_by_text("Retire", exact=True).click()
    page.get_by_text("Confirm", exact=True).click()
    for mode in ("keyword", "semantic", "hybrid"):
        page.locator(".segmented").get_by_text(mode).click()
        expect(page.get_by_text("No reliable match")).to_be_visible()
    page.locator("nav").get_by_text("Changes").click()
    expect(page.get_by_text("Source removed")).to_be_visible()
    page.locator(".quotes button").click()
    expect(page.locator("dialog")).to_contain_text("withdrawn")
    page.keyboard.press("Escape")
    page.get_by_text("Acknowledge", exact=True).click()
    expect(page.get_by_text("Acknowledged", exact=True)).to_be_visible()
    if "--capture" in sys.argv:
        page.screenshot(path=f"_site/changes-{width}.png", full_page=True)
    page.get_by_text("Run", exact=True).click()
    expect(page.get_by_text("No reliable match")).to_be_visible()
    page.get_by_label("Workspace").select_option("new")
    expect(page.locator("dialog")).to_be_visible()
    page.locator("[name=name]").fill("Testing")
    page.get_by_role("button", name="Create workspace").click()
    expect(page.locator("dialog")).not_to_be_visible()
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
