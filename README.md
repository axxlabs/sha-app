# sha-app

The **sha** app: one private conversation with **sha, a self-hosted assistant**, which runs on your own computer
([sha-local-llm](https://github.com/axxlabs/sha-local-llm)). It's an installable web app (add it to your home
screen); store versions come later.

<p>
<img src="docs/welcome.png" alt="The app, empty: sha says hello" width="240">
<img src="docs/topics.png" alt="Topics, one of them on a schedule" width="240">
<img src="docs/answer.png" alt="An answer, with the steps sha took" width="240">
</p>

**Live at <https://app.sha.axxlabs.ai>**, on a server of its own (separate from the gateway's) that builds
this repo itself: `deploy/update.sh release` follows the newest `release-N` tag signed by a release key (none: nothing built), `deploy/update.sh main <commit>` builds one commit of `main` for <https://staging.app.sha.axxlabs.ai> when
the developer asks. `deploy/update.sh stable` follows the newest signed `stable-N` tag (release N, promoted every Friday by `.github/workflows/promote-stable.yml`, after sha-gateway's; its key, `deploy/promotion-signers`, is accepted on `stable-N` tags only, never on a release) for <https://stable.app.sha.axxlabs.ai>. Each builds in a throwaway container and switches atomically. The commit and the SHA-256 of every file served
are at <https://app.sha.axxlabs.ai/release.txt>, so you can check the live app against a build of this source.
`deploy/hetzner/create.sh` sets the server up.

- **End-to-end encrypted.** Pairing is a QR code from your computer (`sha pair <name>`): a hybrid post-quantum
  handshake (X25519 + ML-KEM-768) bound to a secret that only the QR code carries, then a Double Ratchet with
  ML-KEM steps: a fresh key for every message. The [gateway](https://github.com/axxlabs/sha-gateway) in the
  middle only sees ciphertext.
- **Your history stays yours.** Your computer keeps the conversation; this app keeps only a small cache of
  recent messages, encrypted at rest (30 days by default, down to none, in Settings).
- **It asks before it acts.** Forms and emails come as cards: Approve or Decline.
- **No third parties.** No analytics, fonts or scripts from anywhere else; a strict Content-Security-Policy.
  Notifications only ever say "New message from sha" unless your computer is set to send verified previews.

## Develop

```sh
npm install
npm run dev        # http://127.0.0.1:5173 (pair it with `sha pair <name>` from a computer whose config
                   # has app = "http://127.0.0.1:5173")
npm run build      # dist/: the app plus dist/sw.js (service worker)
```

`src/crypto.ts` mirrors `sha_local/e2e/crypto.py`.

Serve `dist/` from a static origin of its own (not from the gateway) and list that origin in the gateway's
`SHA_GW_APP_ORIGINS`. Crypto needs a secure context: https, or localhost.

## Security

See `SECURITY.md`. The protocol code hasn't had an external review yet.

## Licence

Copyright (C) 2026 Axxlabs Limited. PolyForm Noncommercial License 1.0.0: see `LICENSE`. Free for personal use.
Commercial use needs a licence: hello@axxlabs.ai.
