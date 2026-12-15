# Feedback relay setup (one time, about 10 minutes)

Lets people without a GitHub account press **Send** in the plugin. Their report becomes a
GitHub issue labeled `user-report`. Runs free on your Google account; there is no server.

## 1. GitHub token

1. github.com → Settings → Developer settings → Personal access tokens → **Fine-grained tokens**
   → Generate new token.
2. Name `ytfree feedback relay`, expiration 1 year (put a reminder to renew it).
3. Repository access: **Only select repositories** → `obsidian-ytfree`.
4. Permissions → Repository → **Issues: Read and write**. Nothing else.
5. Generate, and copy the token.

## 2. Apps Script

1. Go to script.google.com → **New project**. Name it `ytfree feedback relay`.
2. Replace everything in `Code.gs` with this folder's `Code.gs`. Save.
3. Project Settings (gear) → **Script properties** → Add: `GITHUB_TOKEN` = the token. Save.
4. **Deploy → New deployment** → type **Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone**
5. Deploy, allow the permissions it asks for, and copy the **Web app URL**
   (`https://script.google.com/macros/s/…/exec`).
6. Open that URL in a browser: it should show `{"ok":true,"relay":"YouTube for You feedback"}`.

## 3. Hand the URL over

Paste the URL in the project thread. It goes into `FEEDBACK_RELAY_URL` in `src/feedback.ts`, and
the Send button appears in the next build.

## Later

- Changing `Code.gs` needs **Deploy → Manage deployments → Edit → New version**, or the old code
  keeps running. The URL stays the same.
- The relay caps itself at 20 issues an hour. If spam ever gets through, delete the deployment
  (Send then fails with a message and points people to Copy) and ask for a new one.
