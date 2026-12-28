"""Production smoke test using a fresh, isolated QA mailbox in our AgentMail project."""
import json
import os
import re
import secrets
import time
import urllib.request
from playwright.sync_api import sync_playwright, expect

origin = "https://fieldwork-studio-hk.vercel.app"
base = "https://api.agentmail.to/v0/inboxes"
name = "fieldworkqa" + secrets.token_hex(8)
password = secrets.token_urlsafe(28)
replacement = secrets.token_urlsafe(28)


def provider(path="", method="GET", data=None):
    request = urllib.request.Request(base + path, method=method,
        headers={"Authorization": "Bearer " + os.environ["AGENTMAIL_API_KEY"],
                 "Content-Type": "application/json"},
        data=json.dumps(data).encode() if data else None)
    with urllib.request.urlopen(request, timeout=20) as result:
        return json.loads(result.read() or b"{}")


def receive(subject):
    for _ in range(16):
        time.sleep(3)
        for item in provider("/" + email + "/messages")["messages"]:
            if not item["subject"].startswith(subject):
                continue
            code = re.search(r"[A-F0-9]{4}(?: [A-F0-9]{4}){3}", item.get("preview",""))
            if code:
                return code.group()
    raise RuntimeError("No matching message in disposable QA inbox")


def exercise(page):
    page.goto(origin + "/?method=password")
    page.fill("#username",name)
    page.fill("#password",password)
    page.click("#submitPassword")
    page.locator("#spaces").wait_for()
    personal = page.locator("#spaces").input_value()
    page.fill("#address",email)
    page.click("#sendCode")
    page.locator("#mailCode").wait_for()
    page.fill("#mailCode",receive("Verify your Fieldwork email"))
    page.fill("#mailPassword",password)
    page.click("#confirmCode")
    expect(page.locator("#settings summary")).to_contain_text("Email verified",timeout=25000)
    print("Verified disposable project mailbox",flush=True)
    page.click("#logout")
    page.locator("#login").wait_for()
    page.goto(origin + "/?method=reset")
    page.fill("#address",email)
    page.click("#sendCode")
    page.locator("#mailCode").wait_for()
    page.fill("#mailCode",receive("Reset your Fieldwork password"))
    page.fill("#mailPassword",replacement)
    page.click("#confirmCode")
    expect(page.locator("#notice")).to_contain_text("Password reset",timeout=20000)
    page.fill("#password",replacement)
    page.click("#submitPassword")
    expect(page.locator("#spaces")).to_have_value(personal,timeout=25000)
    print("Recovery and email sign-in restored the original workspace",flush=True)


def cleanup(page):
    page.goto(origin)
    def call(op, **args):
        return page.evaluate("""async body=>(await fetch('/api/studio',{method:'POST',
          headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})).json()""",
          {"op":op,**args})
    for candidate in (replacement,password):
        if not call("home").get("user"):
            call("passwordLogin",username=name,password=candidate)
        user=call("home").get("user")
        if user:
            assert user["name"]==name
            assert call("deleteAccount",confirm="DELETE",expectedAccount=user["id"])["ok"]
            print("Temporary account removed",flush=True)
            return


with sync_playwright() as p:
    browser=p.chromium.launch()
    page=browser.new_page()
    email=provider(method="POST",data={"username":name})["inbox_id"]
    assert email==name+"@agentmail.to"
    try:
        exercise(page)
    finally:
        try:
            cleanup(page)
        finally:
            browser.close()
            provider("/"+email,"DELETE")
            print("Temporary inbox removed",flush=True)
