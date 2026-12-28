"""Run against a deployed suite with two fresh, isolated browser identities.

Usage: python live_check.py https://your-deployment.example
Creates and deletes test accounts. Never uses a saved browser profile.
"""
from pathlib import Path
import secrets
import sys
import time
from urllib.parse import urlsplit
from uuid import UUID

from playwright.sync_api import expect, sync_playwright


def origin_of(url):
    parts = urlsplit(url)
    if parts.scheme != "https" and not (
        parts.scheme == "http" and parts.hostname in ("127.0.0.1", "localhost")
    ):
        raise ValueError("Supply an HTTPS origin or a loopback test server")
    if not parts.hostname or parts.username or parts.password:
        raise ValueError("Unexpected deployment URL")
    return f"{parts.scheme}://{parts.netloc}"


def post(page, op, **fields):
    assert origin_of(page.url) == ORIGIN
    return page.evaluate("""async payload => {
      const result = await fetch('/api/studio', {
        method: 'POST', headers: {'Content-Type':'application/json'},
        credentials: 'same-origin', body: JSON.stringify(payload)
      })
      return {status: result.status, data: await result.json().catch(()=>null)}
    }""", {"op": op, **fields})


def current_space(page):
    page.locator("#spaces").wait_for(timeout=20000)
    return str(UUID(page.locator("#spaces").input_value()))


class Member:
    def __init__(self, browser):
        self.context = browser.new_context()
        self.page = self.context.new_page()
        self.page.set_default_timeout(30000)
        self.page.on("pageerror", lambda e: print(str(e)[:200],flush=True))
        self.page.on("response", lambda r: print(r.status,r.url.split('?')[0],flush=True) if r.status>=400 else None)
        self.cdp = self.context.new_cdp_session(self.page)
        self.cdp.send("WebAuthn.enable")
        self.cdp.send("WebAuthn.addVirtualAuthenticator", {"options": {
            "protocol": "ctap2", "transport": "internal",
            "hasResidentKey": True, "hasUserVerification": True,
            "isUserVerified": True, "automaticPresenceSimulation": True,
        }})
        self.attempted = False
        self.name = "studio" + secrets.token_hex(5)

    def register(self):
        self.page.goto(ORIGIN + "/")
        assert origin_of(self.page.url) == ORIGIN
        self.page.fill("#name", self.name)
        self.attempted = True
        self.page.click("#register")
        self.personal = current_space(self.page)

    def open(self, app, space):
        self.page.goto(f"{ORIGIN}/{app}/?space={space}")
        expect(self.page.locator(".work")).to_be_visible(timeout=30000)
        assert current_space(self.page) == space

    def login(self):
        if self.page.locator("#name").is_visible():
            self.page.fill("#name", self.name)
        self.page.click("#login")
        current_space(self.page)

    def cleanup(self):
        try:
            if not self.attempted:
                return
            # Only this ephemeral context has the credential created above.
            self.page.goto(ORIGIN + "/")
            current = post(self.page, "home")
            result = current if current["status"] != 200 else post(self.page, "deleteAccount", confirm="DELETE", expectedAccount=current["data"]["user"]["id"])
            if result["status"] == 401:
                self.login()
                current = post(self.page, "home")
                result = current if current["status"] != 200 else post(self.page, "deleteAccount", confirm="DELETE", expectedAccount=current["data"]["user"]["id"])
            if not 200 <= result["status"] < 300:
                raise RuntimeError(f"Account cleanup returned HTTP {result['status']}")
        finally:
            self.context.close()


def exercise(owner, guest):
    owner.register()
    guest.register()
    space = owner.personal
    assert guest.personal != space
    target = {"app": "planner", "space": space}
    a, b = owner.page, guest.page
    assert post(b, "read", **target)["status"] in (403, 404)
    print("Registered two passkeys and verified workspace isolation", flush=True)

    a.click("#manage")
    a.click("#invite")
    a.locator("#link").wait_for()
    invite = a.locator("#link").input_value()
    assert origin_of(invite) == ORIGIN
    b.goto(invite)
    b.click("#join")
    expect(b.locator("#spaces")).to_have_value(space,timeout=20000)
    for app in ("tasks", "proofs", "planner"):
        owner.open(app, space)
        guest.open(app, space)
        if app == "tasks":
            a.locator(".upload input").set_input_files({
                "name": "Team.md", "mimeType": "text/plain", "buffer": b"Send the new cover by Monday"})
            expect(b.locator("#lines")).to_contain_text("Send the new cover", timeout=35000)
            item = a.locator(".taskline").first
            item.locator("[data-key=picked]").check()
            item.locator("[data-key=owner]").fill("Alex")
            expect(b.locator("[data-key=owner]").first).to_have_value("Alex", timeout=35000)
            print("Shared source and task assignment passed", flush=True)
        if app == "proofs":
            art = Path(__file__).resolve().parents[2]/"design-pick-ranker"/"samples"/"00-Forma.png"
            a.locator(".upload input").set_input_files(str(art))
            expect(b.locator(".proofzoom img")).to_be_visible(timeout=45000)
            a.locator(".proofgrid textarea").fill("Review the cover")
            expect(b.locator(".proofgrid textarea")).to_have_value("Review the cover", timeout=35000)
            print("Private design upload, download and captions passed", flush=True)
    print("Joined a shared workspace and opened all three apps", flush=True)

    marker = "Shared " + secrets.token_hex(5)
    option = '[aria-label="Option row 1"]'
    a.fill(option, marker)
    expect(b.locator(option)).to_have_value(marker, timeout=30000)
    read = post(b, "read", **target)
    assert read["status"] == 200
    state = read["data"]
    assert state["version"] > 0
    stale = {"version": state["version"] - 1, "snapshot": state["snapshot"]}
    assert post(b, "save", **target, **stale)["status"] == 409
    print("Planner sync passed and the server rejected a stale write", flush=True)

    a.goto(ORIGIN + "/")
    assert current_space(a) == space
    a.click("#manage")
    a.once("dialog", lambda dialog: dialog.accept())
    a.locator("#members button").click()
    deadline = time.monotonic() + 20
    while post(b, "read", **target)["status"] not in (403, 404):
        if time.monotonic() > deadline:
            raise AssertionError("The removed member retained read access")
        b.wait_for_timeout(500)
    assert post(b, "save", **target, version=state["version"], snapshot=state["snapshot"])["status"] in (403, 404)
    print("Revoked guest read and write access", flush=True)

    a.goto(ORIGIN + "/")
    a.click("#logout")
    expect(a.locator("#login")).to_be_visible(timeout=30000)
    assert post(a, "read", **target)["status"] == 401
    owner.login()
    owner.open("planner", space)
    expect(a.locator(option)).to_have_value(marker, timeout=30000)
    print("Signed out, signed back in, and recovered the saved plan", flush=True)


if __name__ == "__main__":
    ORIGIN = origin_of(sys.argv[1])
    with sync_playwright() as p:
        browser = p.chromium.launch()
        members = []
        try:
            for _ in range(2):
                members.append(Member(browser))
            exercise(*members)
        finally:
            if sys.exc_info()[0]:
                for member in members:
                    print("Test page", member.page.url.split("?")[0], member.page.locator("body").inner_text()[:350])
            failures = []
            for member in reversed(members):
                try:
                    member.cleanup()
                except Exception as exc:
                    failures.append((member.name, type(exc).__name__))
            browser.close()
            if failures:
                raise RuntimeError(f"Check cleanup for these test accounts: {failures}")
            print("Cleaned up ephemeral accounts", flush=True)
