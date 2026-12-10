# Training-data collector on a Linux VM

Runs the training page (`/train`) on a separate machine so other people can record signs, and add signs of their own, into a Postgres database. You pull the labelled takes from that database to train on.

What is stored, in the `training_samples` table: the landmark frames, the label, the frame count and rate, the time of the take, and an anonymous contributor id (a hash of a random token the browser makes up). There is no account, name, email or video. The contributor id lets `train.py` hold out a whole person when it measures accuracy, and lets people undo their own last take.

Signs people add go in `training_signs` (name and an optional "how it is made" note). Lesson signs and "No sign" are always on the list.

```
Contributor's browser ──HTTPS──▶ Caddy ─▶ web (/train)
(or via Tailscale/Cloudflare)       └──▶ server (/api) ─▶ Postgres
                                                           ▲
Your PC / GPU machine ──SSH tunnel─────────────────────────┘  pull_samples.py, deploy/trainer
```

## 1. Make the VM

- Ubuntu Server 22.04 or 24.04, 2 CPUs, at least 2 GB of RAM (the web build needs it), 20 GB of disk.
- Network: **bridged** (not NAT), so the VM gets its own address on your network that other machines can reach. Note it with `ip -4 addr` (for example `192.168.1.50`); a DHCP reservation on your router keeps it fixed.
- Enable SSH (`sudo apt install openssh-server`), so you can manage it and pull data from your PC.

## 2. Install Docker

```bash
sudo apt-get update && sudo apt-get install -y ca-certificates curl git
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" | sudo tee /etc/apt/sources.list.d/docker.list
sudo apt-get update && sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker $USER   # then log out and back in
```

## 3. Configure and start

```bash
git clone https://github.com/Keegan4/aSigner.git asigner
cd asigner/deploy/training-vm
cp .env.example .env
openssl rand -hex 24   # use for POSTGRES_PASSWORD
openssl rand -hex 32   # use for SESSION_SECRET
nano .env              # SITE_ADDRESS (the VM's address), the two above, TRAINING_ACCESS_CODE
docker compose up -d --build
docker compose ps      # postgres healthy; server, web, caddy up
```

The first build takes several minutes. The server applies database migrations when it starts, and every container restarts by itself when the VM reboots.

Open `https://<SITE_ADDRESS>/` from a machine on the same network (it goes to `/train`), type the access code and record.

If the VM already runs a Postgres on port 5432, set `POSTGRES_PORT` in `.env` to another port.

## 4. Let people reach it

Browsers only give a page the camera over HTTPS with a certificate they trust, so how people reach the VM decides how much setup they need. Pick one.

| | Who can reach it | Link | What it takes |
|---|---|---|---|
| **T. Tailscale Funnel** (recommended) | Anyone, anywhere | Permanent, `https://asigner-train.<tailnet>.ts.net` | Free Tailscale account; no domain |
| A. Cloudflare tunnel, own account | Anyone, anywhere | Permanent, on your own domain | Free Cloudflare account and a domain on it |
| B. Quick tunnel | Anyone with the link | Changes on every restart | Nothing |
| C. The VM's address | Your network only | Fixed, self-signed certificate | Each device trusts `caddy-root.crt` once |

T, A and B give a real certificate, so contributors install nothing. They connect out from the VM, so no ports are opened on your router, and send plain HTTP to Caddy's port 8080 inside Docker's network, which is not published on the VM. Traffic passes through Tailscale or Cloudflare: landmark numbers and labels, never video.

### T. Tailscale Funnel (permanent link, no domain)

Funnel gives the page a fixed public address under `ts.net`, with a certificate Tailscale arranges. Visitors do not need Tailscale; only the VM joins your tailnet.

1. Sign up at [login.tailscale.com](https://login.tailscale.com) (the free Personal plan is enough).
2. In the admin console, **DNS**: check that **MagicDNS** is on and turn on **HTTPS Certificates**. The tailnet name shown there (for example `tail1a2b3c.ts.net`) is the end of your link; **Rename tailnet** lets you pick a friendlier one, once, before you share the link.
3. **Access controls**: check that the policy lets members use Funnel. New tailnets have this already; if your policy has no `"funnel"` entry, add:

   ```json
   "nodeAttrs": [{ "target": ["autogroup:member"], "attr": ["funnel"] }]
   ```

4. **Settings → Keys → Generate auth key**. Leave it not reusable and not ephemeral. Copy it.
5. On the VM (or in WSL):

   ```bash
   nano .env    # TS_AUTHKEY=<the key>; TS_HOSTNAME is the first part of the link
   docker compose --profile funnel up -d
   docker compose exec funnel tailscale funnel status
   ```

   The last command prints the link, `https://asigner-train.<tailnet>.ts.net`. The first visit can take up to a minute while the certificate is issued.
6. In the admin console, **Machines**, open `asigner-train`'s **…** menu and choose **Disable key expiry**. Otherwise the machine is logged out after 180 days and the link stops working until you log it in again.
7. Send the link and the access code to contributors.

The login is kept in the `tailscale` Docker volume, so the link survives restarts and `TS_AUTHKEY` is needed only once (you can blank it after the first start). To take the link offline: `docker compose --profile funnel stop funnel`. To bring it back: `docker compose --profile funnel up -d funnel`. On Windows, `start-on-windows.ps1` does both (below).

If `docker compose logs funnel` shows the login failing, the key was used or has expired (keys last 90 days at most): make a new one, put it in `.env`, and `docker compose --profile funnel up -d --force-recreate funnel`. If you later delete the `tailscale` volume, the machine is logged out: remove the old `asigner-train` from **Machines** first, or the new one gets `asigner-train-1` and a different link.

Funnel has a bandwidth limit that is far above what landmark takes need.

### A. Cloudflare tunnel with a free account (fixed address)

1. Sign up at [dash.cloudflare.com](https://dash.cloudflare.com) (the Free plan is enough).
2. Add a domain to the account. A tunnel's public address must be on a domain Cloudflare manages: buy one through Cloudflare Registrar, or add a domain you own and switch its nameservers to the ones Cloudflare shows.
3. Open **Zero Trust** (first time: choose a team name and the Free plan), then **Networks → Tunnels → Create a tunnel → Cloudflared**. Name it, for example `asigner-training`.
4. On the install page, copy only the token: the long string after `--token` in any of the commands shown. Do not run Cloudflare's install command; Docker runs cloudflared for you.
5. Add a **public hostname**: subdomain `train`, your domain, service type **HTTP**, URL **`caddy:8080`**. Save.
6. On the VM:

   ```bash
   nano .env    # CLOUDFLARE_TUNNEL_TOKEN=<the token>
   docker compose --profile tunnel up -d
   docker compose logs tunnel | grep -i "registered tunnel connection"
   ```

7. Open `https://train.<your domain>/`. Send that address and the access code to contributors.

The tunnel keeps running across reboots. To stop it: `docker compose --profile tunnel stop tunnel`. Keep the token secret: it lets anyone run your tunnel. If it leaks, refresh it on the tunnel's page in Zero Trust.

Optional: to let in only people you name, add a **Zero Trust → Access → Application** for the hostname with a policy listing their email addresses. Cloudflare then emails them a one-time code before the page opens, on top of the access code.

### B. Quick tunnel (no account, for trying things out)

```bash
docker compose --profile quick-tunnel up -d
docker compose logs quick-tunnel | grep -o 'https://[a-z0-9-]*\.trycloudflare\.com'
```

Anyone with that link reaches the page, and only the access code stops them, so use a long random one. The link changes whenever the container restarts. Stop it with `docker compose --profile quick-tunnel stop quick-tunnel`.

### C. The VM's address on your network

Nothing more to run. Caddy signs its own certificate for the address in `SITE_ADDRESS`, so browsers warn and may refuse the camera until each device trusts it:

```bash
docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt caddy-root.crt
```

Copy `caddy-root.crt` to each device and add it to the trusted root certificates (on Windows: `Import-Certificate -FilePath caddy-root.crt -CertStoreLocation Cert:\CurrentUser\Root`, then restart the browser).

With a domain pointing at your home IP and ports 80 and 443 forwarded to the VM, putting that domain in `SITE_ADDRESS` gets a real certificate from Let's Encrypt instead. That opens your network to the internet, which the tunnel avoids.

## Running it on a Windows PC with Docker Desktop (simplest)

For an always-on Windows PC, such as a friend's. The site comes back by itself after a restart, and the link stays the same.

**The owner, once:** set up Tailscale as in T above (steps 1–4) and send the auth key to whoever runs the PC, privately. Install Tailscale on your own PC too and sign in to the same account, so you can pull takes later.

**On the PC, once:**

```powershell
winget install -e --id Git.Git
winget install -e --id Docker.DockerDesktop
```

Restart, open Docker Desktop, accept its terms and wait for "Engine running". Then:

```powershell
git clone https://github.com/Keegan4/aSigner.git asigner
cd asigner\deploy\training-vm
.\setup-on-windows.cmd
```

`setup-on-windows` checks Docker, writes `.env` with new random passwords (it asks only for the Tailscale auth key, without showing it), picks free ports if 80, 443 or 5432 are taken, builds and starts everything with the Funnel link, offers to stop the PC sleeping while plugged in, and prints the link, the access code and a database address. Send those to the owner privately. The first build takes 5–15 minutes.

**The owner, after that:** in the Tailscale admin console, disable key expiry for `asigner-train` (step 6 of T).

**On the PC, after new code is merged:**

```powershell
cd asigner\deploy\training-vm
git pull
.\setup-on-windows.cmd
```

It keeps `.env` and rebuilds with the new code. Nothing needs to be run after a restart: Docker Desktop starts when Windows signs in (Settings → General → "Start Docker Desktop when you sign in", on by default), and the containers start with it. The PC must be on, awake and signed in; if Windows Update restarts it to the sign-in screen, the site is down until someone signs in. `.\start-on-windows.cmd` shows the link again, and `.\start-on-windows.ps1 -StopTunnel` takes it offline.

## Running it on a Windows PC with Docker inside WSL

The same stack runs under Docker Engine inside WSL 2, without Docker Desktop. Set up once: install WSL with Ubuntu (`wsl --install -d Ubuntu-22.04`), turn on systemd (`[boot] systemd=true` in `/etc/wsl.conf`, then `wsl --shutdown`), install Docker in Ubuntu as in step 2, and do step 3 with `SITE_ADDRESS=localhost` (set `POSTGRES_PORT` if Ubuntu already runs its own Postgres).

For a permanent link, also set up Tailscale Funnel (T above): put `TS_AUTHKEY` in `.env`, run `start-on-windows.ps1` once, then disable key expiry for the machine.

(`setup-on-windows.ps1` is for Docker Desktop and does not apply here.) After every restart, double-click **`start-on-windows.cmd`** in this folder (or a desktop shortcut to it). It keeps WSL running in the background (WSL otherwise stops when idle, and the containers with it), waits for `https://localhost/train`, starts the public link, and prints the link and the access code, with the link copied to the clipboard. The public link is Tailscale Funnel once it is set up (a key in `TS_AUTHKEY`, or a funnel container from an earlier start), and the quick tunnel otherwise. From PowerShell:

```powershell
.\start-on-windows.ps1               # start and show the link
.\start-on-windows.ps1 -QuickTunnel  # a trycloudflare.com link even when Funnel is set up
.\start-on-windows.ps1 -NoTunnel     # this PC only
.\start-on-windows.ps1 -StopTunnel   # take the public link offline
```

The site only runs while the PC is on and awake. The Funnel link stays the same across restarts (visitors get an error while the PC is off); the quick-tunnel link changes after each one.

## 5. Pull the data for training

**With Tailscale Funnel**, the funnel container also forwards Postgres to your own Tailscale devices (never to the public link). With Tailscale running on your PC and signed in to the same account, no SSH is needed:

```bash
cd ml
.venv/Scripts/python pull_samples.py --db postgresql://asigner:<POSTGRES_PASSWORD>@asigner-train:5432/asigner
```

If `asigner-train` does not resolve, use the machine's `100.x.y.z` address from the Tailscale admin console.

**Otherwise**, through SSH. On your own machine, with the ML environment from the main README:

```bash
ssh -N -L 5433:localhost:5432 you@the-vm
```

Leave that running (it forwards your port 5433 to Postgres on the VM), then in another terminal:

```bash
cd ml
.venv/Scripts/python pull_samples.py --db postgresql://asigner:<POSTGRES_PASSWORD>@127.0.0.1:5433/asigner
.venv/Scripts/python train.py --clips ../server/data/clips data/collected
```

`pull_samples.py` writes one clip file per take under `ml/data/collected/<label>/`, in the format `/record` uses. Running it again only fetches new takes, and removes local files for takes deleted since. Leave out `../server/data/clips` to train on collected takes only. Use `127.0.0.1` rather than `localhost`: on Windows, `localhost` may try IPv6 first, which the SSH tunnel does not answer.

To pull and train in one step on an NVIDIA GPU, use the training container in [../trainer](../trainer/README.md).

If you set `POSTGRES_BIND=0.0.0.0`, skip the SSH tunnel and use the VM's address and `POSTGRES_PORT` instead. Postgres is then open to your whole network, protected by its password.

### Reading the table directly

```sql
SELECT label, count(*) FROM training_samples GROUP BY label ORDER BY label;
SELECT id, label, frame_count, fps, contributor, frames FROM training_samples;
```

`frames` is `frame_count × 256` little-endian float32 values back to back, laid out as in `server/app/recognition/features.py`. In Python: `np.frombuffer(frames, "<f4").reshape(frame_count, 256)`.

## Looking after it

- Update after new code is merged: `git pull && docker compose up -d --build` (add `--profile funnel` or `--profile tunnel` if you use one).
- Back up: `docker compose exec postgres pg_dump -U asigner asigner > backup.sql`
- Delete a bad take: `docker compose exec postgres psql -U asigner -c "DELETE FROM training_samples WHERE id = 123"`
- Remove a sign someone added by mistake: on the page, while it has no takes, or with `DELETE FROM training_signs WHERE label = 'TYPO'` (and its takes, if any, from `training_samples`).
- Change the access code: edit `.env`, then `docker compose up -d`.

Anyone with the access code can add takes and signs. There is no per-person limit, so share the code only with people you trust to record.
