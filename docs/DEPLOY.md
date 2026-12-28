# Deploying

One small VPS, Docker, and Cloudflare in front. The server makes an outbound tunnel to Cloudflare, so no web ports are open and HTTPS
needs no certificates on the machine.

## What it needs (measured)

| | Idle | 400 viewers | 200 people arriving at once, no CDN |
|---|---|---|---|
| CPU, one core | 3 to 4% | under 7% | brief 100%, tiles still 1 ms median |
| Memory | 120 to 230 MB (360 MB in the first minute) | 120 MB | 155 MB |
| Outbound | ~0 | 9 Mbps | 22 MB each, once (cached by Cloudflare afterward) |

Disk: 400 MB image, 200 MB city (plus a few MB for building records and overlays, where a city has them), up to 350 MB of history (48 h of frames, 30 days of events). A viewer streams about 10 MB an hour.
**1 vCPU and 1 GB is enough. 2 vCPU and 4 GB is comfortable.**

Rendering happens in the visitor's browser, so picture quality does not depend on the server. What a bigger server or a CDN buys is
faster first loads for many visitors at once: put Cloudflare in front and the tiles are served from its edge.

## Server

**OVHcloud US VPS-1**, Ubuntu 24.04, a US East data center if offered: 2 vCores, 4 GB RAM, 40 GB NVMe, 500 Mbps, unlimited traffic,
from $4.54 a month as listed on 30 November 2026 (the lowest price may need a term commitment). Alternative with hourly billing and no commitment:
DigitalOcean Basic, 1 vCPU, 1 GB, 1 TB transfer, $6, or 2 GB for $12. Any Ubuntu or Debian machine works.

## Steps

1. Create the server with your SSH key, then set it up once:
   ```sh
   scp deploy/setup.sh ubuntu@SERVER_IP: && ssh -t ubuntu@SERVER_IP 'sudo sh setup.sh'
   ```
2. Put the domain on Cloudflare (Free plan): add the site, then change the name servers at your registrar to the two it shows.
3. Cloudflare dashboard, **Zero Trust → Networks → Tunnels → Create a tunnel → Cloudflared**. Name it, choose Docker, and copy the
   token (the long string after `--token`). Add a public hostname: your domain or subdomain, type `HTTP`, URL `app:8787`.
   Cloudflare creates the DNS record.
4. On your machine, in the repository:
   ```sh
   cp .env.example .env          # set PUBLIC_URL=https://your.domain and TRUST_PROXY=cloudflare
   echo 'TUNNEL_TOKEN=paste-it-here' > .env.tunnel
   deploy/push.sh ubuntu@SERVER_IP
   ```
   `push.sh` deploys the last commit, so run it again to update. It also removes files from the server that the repository
   no longer holds, and leaves the server's own (`.env`, the tiles, anything you put there) alone.
5. Cloudflare dashboard, for the domain:
   - **Caching → Cache Rules**: when URI path *starts with* `/city/` or `/assets/` or `/media/` or `/api/history/block`:
     Eligible for cache, Edge TTL *Use cache-control header*.
   - **Speed → Optimization**: Rocket Loader off. **Scrape Shield**: Email obfuscation off. Both inject scripts the page blocks.
   - **SSL/TLS**: Always Use HTTPS on.

Check it: `curl -sN -H 'accept-encoding: gzip' https://your.domain/api/stream --max-time 5 | gunzip 2>/dev/null | head -c 80` should print
`retry: 3000` and `event: s`. If the stream arrives late or garbled through a proxy, set `STREAM_GZIP=0`.

### Without Cloudflare

Point an A record at the server, open ports 80 and 443 (`sudo ufw allow 80,443/tcp`), set `SITE=your.domain` and
`TRUST_PROXY=proxy` in `.env`, and run `deploy/push.sh ubuntu@SERVER_IP caddy`.

## Day to day

| | |
|---|---|
| Logs | `docker compose logs -f app` (rotated at 5 × 10 MB; a status line every 10 minutes; visitor addresses are never logged) |
| Health | `curl localhost:8787/api/health` |
| Update | commit, then `deploy/push.sh ubuntu@SERVER_IP` |
| Roll back | `git checkout <commit>` and push again |
| Back up history | `docker run --rm -v living-phoenix_data:/d -v "$PWD":/b alpine tar czf /b/history.tgz -C /d .` (stop the app first) |
| Allow more viewers | `MAX_CLIENTS=1500` in `.env`, then push. The default is 400, the largest audience measured. Past the cap a visitor still gets the city and waits for a live seat. |
| Switch a source off | `DISABLE_ADAPTERS=^ioda$,^passio` in `.env`, then push |

Crashes restart by themselves, a stalled process is killed and restarted by its watchdog, sources back off and recover on their own, and slow
sources are restored from disk so a restart neither blanks the city nor re-polls everyone.
