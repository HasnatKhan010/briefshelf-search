"""Check first-time signup when a browser declines the passkey request."""
import secrets
import sys
from playwright.sync_api import expect, sync_playwright
import live_check
from live_check import current_space, origin_of, post

origin = live_check.ORIGIN = origin_of(sys.argv[1])
with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page()
    page.add_init_script("""Object.defineProperty(navigator.credentials,'create',{value:async()=>{
        throw new DOMException('The operation either timed out or was not allowed.', 'NotAllowedError')
    }})""")
    username = 'signup' + secrets.token_hex(7)
    password = secrets.token_urlsafe(25)
    try:
        page.goto(origin)
        page.fill('#name',username)
        page.click('#register')
        expect(page.locator('#notice')).to_contain_text('choose Password',timeout=20000)
        page.click('#passwordMode')
        page.fill('#username',username)
        page.fill('#password',password)
        page.click('#submitPassword')
        personal = current_space(page)
        print('Declined passkey and password registration passed',flush=True)
        page.click('#logout')
        expect(page.locator('#login')).to_be_visible(timeout=20000)
        page.goto(origin+'/?method=password')
        page.click('#switchPassword')
        page.fill('#username',username)
        page.fill('#password',password)
        page.click('#submitPassword')
        assert current_space(page)==personal
        print('Restored the same workspace after password login',flush=True)
    finally:
        state = post(page,'home')
        if state['status']==401:
            post(page,'passwordLogin',username=username,password=password)
            state = post(page,'home')
        if state['status']==200:
            user = state['data']['user']
            assert user['name']==username
            assert post(page,'deleteAccount',confirm='DELETE',expectedAccount=user['id'])['status']==200
            print('Removed temporary account')
        browser.close()
