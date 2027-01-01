# The whole app on a server of its own

Puts aSigner online for anybody with a Google account: lessons, practice, the quiz and the translator with its sentence model. Everything runs on one Linux server with Docker. To collect training takes only, without accounts, there is [../training-vm](../training-vm/README.md).

```
Browser ──HTTPS and wss──▶ Caddy ─▶ web     the pages
                                └──▶ server  /api and /ws ─▶ Postgres
                                                          └─▶ Ollama (sentences)
```

Only Caddy can be reached from outside. Video never leaves the browser; the server gets points of hands, body and face.

## What you need

| | |
|---|---|
| **A server** | Ubuntu 22.04 or 24.04, 2 CPUs or more, 4 GB of memory, 30 GB of disk. A PC at home that stays on will do, with a tunnel |
| **An address** | A domain, or a name under one you have, such as `sign.example.org`. Google sign-in does not take a bare IP address |
| **A Google OAuth client** | Free, in the Google Cloud Console ([README](../../README.md#signing-in)) |

## Put it online

1. [Install Docker](../training-vm/README.md#2-install-docker) on the server, and get the code:

   ```bash
   git clone https://github.com/Keegan4/aSigner.git asigner
   cd asigner/deploy/site
   cp .env.example .env
   ```

2. Point the address at the server with an A record where you manage the domain, and let ports 80 and 443 in. Or use a [tunnel](#through-a-cloudflare-tunnel), which needs neither.
3. At Google, give the OAuth client the redirect URI `https://<your address>/api/auth/callback`.
4. Fill in `.env`. It says what each line is for. What is missing is named when you start.
5. Start it:

   ```bash
   docker compose up -d --build
   docker compose ps --all
   ```

   The first time takes some minutes. Everything should say "Up", and `ollama-pull` "Exited (0)" once it has fetched the sentence model (1 GB). Until then a translation is the signs themselves.

6. Open `https://<your address>`, sign in, practise A and translate something. Then look at:

   ```bash
   docker compose exec server python -m app.status
   ```

   It should find nothing but the backup to look at, which you set up [below](#look-after-it).

Who may sign in is up to Google: while the OAuth app is "in testing" there, only the test users you list.

## Through a Cloudflare tunnel

For a server at home or behind a firewall. It opens no ports, and the certificate is Cloudflare's. The domain has to be in your Cloudflare account; the free plan is enough.

1. Make the tunnel as in [steps 1 to 5 there](../training-vm/README.md#a-cloudflare-tunnel-with-a-free-account-fixed-address), with your address as the public hostname and **HTTP** and **`caddy:8080`** as the service.
2. In `.env`, set `SITE_ADDRESS` to that address, `CLOUDFLARE_TUNNEL_TOKEN` to the token and `CADDY_ADDRESS=localhost`.
3. `docker compose --profile tunnel up -d --build`

A quick tunnel without an account does not work here: its address changes, and both Google and the pages have to know it.

## The sentence model

`SENTENCE_MODEL` names a model of [Ollama](https://ollama.com/library). `docker compose up -d` after a change fetches it. Nothing that is signed leaves the server.

Ten were tried on 1 January 2027 with 28 runs of signs such as FRIEND NAME SAM, on 4 cores without a graphics card:

| Model | To fetch | Memory | A sentence | Sentences |
|---|---|---|---|---|
| **`ibm/granite4:1b-q4_K_M`** | 1.0 GB | 1.3 GB | 0.3 s | The best: all but a few as a person would say them |
| `granite4:1b` | 3.3 GB | 3.6 GB | 0.7 s | As good: the same model, not made smaller |
| `granite4:micro` | 2.1 GB | 2.7 GB | 0.9 s | Good, more often word for word |
| `gemma3:1b` | 0.8 GB | 1.0 GB | 1.7 s | Right, but often word for word ("Please help friend.") |
| `granite4:1b-h` | 1.6 GB | 1.8 GB | 4.8 s | Good, but slow |
| `qwen2.5:1.5b` | 1.0 GB | 1.2 GB | 0.5 s | Makes things up ("My friend Sam is coming.") |
| `granite4.2:3b` | 2.2 GB | 2.6 GB | 0.5 s | Some are wrong: CAT WANT DRINK is "I do not want to drink." |
| `qwen3.5:2b` | 2.7 GB | 2.9 GB | 2.9 s | Some are wrong, and slow |
| `qwen3.5:0.8b`, `granite4:350m` | 1.3, 0.7 GB | 1.7 GB, - | 1.5, 0.3 s | Many are wrong |

The list is short, and no signer has judged them. The model's licence is Apache 2.0.

The signs themselves are kept when a sentence takes over 15 seconds, or when it changes a word that was spelled: small models make names that they do not know into ones that they do. What the recommended model is held to is in `server/tests/test_real_ollama.py`. It still guesses, as in FAMILY HOME, "My family lives at home.", so the app keeps the signs beside each sentence.

## Look after it

Everything in the main README holds here too, run in this folder: [update](../../README.md#update), [see whether something is wrong](../../README.md#see-whether-something-is-wrong) and [go back](../../README.md#go-back-to-an-older-version). What differs:

- **Back up every day** with a line in `crontab -e`, with your own folders:

  ```
  15 3 * * * /home/you/asigner/deploy/backup.sh /home/you/asigner-backups /home/you/asigner/deploy/site >> /home/you/asigner-backups.log 2>&1
  ```

- **Recorded clips** (`/record`) are in `data/clips` here, outside what git keeps. To [restore](../../README.md#restore-also-on-a-new-machine), put `clips` of the backup there, and not into `server/data`.
- **A new address** is built into the pages: change `SITE_ADDRESS`, add the redirect URI at Google, and `docker compose up -d --build`.
- With a tunnel, add `--profile tunnel` to every `up`.

## Try it without a domain

`SITE_ADDRESS=asigner.internal`, a line `127.0.0.1 asigner.internal` in `/etc/hosts` (on Windows `C:\Windows\System32\drivers\etc\hosts`) and anything for the two Google settings start it on your own machine. Caddy then signs the certificate itself, so the browser warns. Google does not accept such an address, so nobody can sign in, but `/check` shows whether the camera and the connection work.

CI does the same for every pull request (the job `site`), signs in by the back door and uses it from outside: recorded signs are practised and translated, and a browser opens the pages with a made-up camera.
