# Fieldwork Studio

[Open the hosted suite](https://fieldwork-studio-hk.vercel.app/) · [Tradeoff Lab](https://github.com/HasnatKhan010/tradeoff-lab) · [Design Pick](https://github.com/HasnatKhan010/design-pick-ranker)

## First workspace

1. Choose **Passkey** or [**Password**](https://fieldwork-studio-hk.vercel.app/?method=password). For passkeys, enter a display name, approve the device prompt and keep a synced copy. If the prompt times out during first signup, use Password to register a new username and a password of 15–256 characters. For a returning password account choose **Already registered? Sign in**. These methods create separate accounts, even if the names match. Password accounts can enable email sign-in and recovery under **Account settings**.
2. Keep personal work in its own workspace. Choose **New workspace** for a team. In **Manage team**, create a link and send it privately. The first signed-in recipient who redeems it gains editor access. Links expire after 24 hours. Generating a replacement or removing a member cancels outstanding invitations.
3. Pick a tool. All editors can see, edit and remove work in all three tools, including notes and uploads. A BriefShelf collection is a folder within a team. Use a separate workspace to separate access.
4. Wait for **Synced** before switching devices. Active tabs check every nine seconds. Click outside a field or finish a dialog to receive a pending update. Each tool saves independently. A stale version is rejected. Use **Download edits** to retain a JSON reference before reloading and manually reapplying your changes. There is no automatic merge or offline queue. Image references in this file are not backup copies of artwork.
5. Owners manage invitations, remove editors and delete workspaces. Editors can leave. Account settings include sign-out on every device and account deletion. Deleting an owner account also deletes their workspaces for everyone. Copies already downloaded by teammates cannot be recalled.

## Email verification and password recovery

Sign in to the [workspace home](https://fieldwork-studio-hk.vercel.app/) and open **Account settings → Verify email**. Request a code, enter it and confirm your current password. Each account can verify one address. Your team sees your display name, not your private contact address. The verification email is sent by Fieldwork Studio through AgentMail.

After verification, use either the username or email when signing in. If you forget your password, open [Forgot password](https://fieldwork-studio-hk.vercel.app/?method=reset), request a code, and enter it with a new password of at least 15 characters. This signs out every session. Use the latest code within 15 minutes. Each code allows five attempts. An unverified address cannot recover a password. A contact address on a passkey account cannot replace the passkey.

The provider processes addresses and outgoing messages. The database stores code digests. The daily job purges expired challenges. Configure AGENTMAIL_API_KEY in Vercel production and provision the sender in email.js. Run `vercel env run --environment production -- python test/email_browser.py` only against the linked Fieldwork project to test delivery with a disposable project inbox and account. This test consumes two emails and cleans up its own test data.

## Operating limits

This deployment is intended for small personal teams. It runs on Vercel Hobby, free Neon Postgres and a private Vercel Blob store in the US. Provider quotas apply across users. Each owner can create up to eight workspaces. Each tool has a 3 MB JSON limit per workspace. BriefShelf checks new imports at 2.7 MB. Design Pick allows 256 images or 64 MB including uploads pending cleanup, up to 8 MB and 16 megapixels per image.

The operator and hosting providers can access stored content. No end-to-end encryption, independent security audit, uptime guarantee or tested disaster recovery plan is provided. Keep source copies. Sessions last up to 14 days. Passkey accounts store a public key. Password accounts use a randomly salted scrypt verifier. Sign-in throttling uses a hashed address. Invitations and session identifiers are stored as hashes. A daily cron deletes detached images and expired uploads. Abandoned uploads can take an additional day to clear.

## Build and release

Keep the three repositories as sibling directories. Build each from its reviewed main revision with its local Python environment and `python build_demo.py`. From this folder run the following with Node 24, Python and Chromium for Playwright.

```sh
npm ci
python sync_validators.py
npm test
python pack.py
```

The validator generator reuses the versioned browser schema checks. Review generated changes before committing. The packer selects only the required static assets, excluding browser captures and SQLite files. Start from clean checkouts. Generated public files, dependencies and environment credentials are ignored by Git.

The shared Vercel project deploys separately from the three GitHub Pages workflows. Provision Neon with DATABASE_URL, private Blob with BLOB_READ_WRITE_TOKEN and a random CRON_SECRET in production. Keep them out of browser bundles. The API pins the canonical origin in api/studio.js. For another installation, set that origin before creating credentials. A domain change can strand existing passkeys.

Run `vercel deploy --prod` from the linked cloud directory after tests. Production builds apply the idempotent SQL in a transaction. Test the result with `python live_check.py https://fieldwork-studio-hk.vercel.app`. Run `python signup_check.py https://fieldwork-studio-hk.vercel.app` to test a declined passkey prompt and password login. The full suite uses virtual WebAuthn authenticators, disposable accounts, a synthetic image and real storage. On failure check the cleanup report. Inspect deployment logs and quotas in Vercel and Neon. To roll back code, promote the last known working deployment with compatible schemas. This does not reverse data changes.
