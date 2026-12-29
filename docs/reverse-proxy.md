# Behind a reverse proxy, with HTTPS

[Setup and configuration](../README.md)

Installing the app, offline use and notifications work only over HTTPS. Helium Notes itself speaks plain HTTP, so a reverse proxy in front of it holds the certificate. Two complete examples follow: [Caddy](#caddy), the shortest, which gets the certificate by itself, and [nginx](#nginx), for a server that already runs it. For a tunnel, see [Cloudflare](#cloudflare).

In both, replace `notes.example.com` with your domain. Its DNS record must point to the server.

## Caddy

Caddy gets the certificate from Let's Encrypt and renews it, as long as ports 80 and 443 of the server can be reached from the internet. It runs in a container beside Helium Notes, which then needs no port of its own on the host.

First, a file named `Caddyfile`, the whole configuration:

```caddyfile
notes.example.com {
	reverse_proxy helium-notes:3000
}
```

**With Docker**, both containers on a network of their own, where Caddy finds Helium Notes by its name (remove a `helium-notes` container already running first, with `docker rm -f helium-notes`: the data folder stays). Run it in the folder that holds the `Caddyfile`; anywhere else, Docker makes an empty folder of that name, and Caddy does not start.

```sh
docker network create helium-notes
docker run -d --name helium-notes --restart unless-stopped \
  --network helium-notes \
  -v /path/to/notes:/data \
  -e PUID=1000 -e PGID=1000 \
  -e HELIUM_TRUSTED_PROXIES=172.16.0.0/12 \
  -e TZ=Europe/Rome \
  ghcr.io/dsolera/helium-notes:latest
docker run -d --name caddy --restart unless-stopped \
  --network helium-notes \
  -p 80:80 -p 443:443 -p 443:443/udp \
  -v "$PWD/Caddyfile:/etc/caddy/Caddyfile:ro" \
  -v caddy-data:/data \
  caddy:2
```

**With Docker Compose**, put [compose.caddy.yaml](../compose.caddy.yaml) and the `Caddyfile` beside `compose.image.yaml`, with `HELIUM_TRUSTED_PROXIES=172.16.0.0/12` in `.env` as in the README's first run, and give both files to every command:

```sh
curl -fLO https://raw.githubusercontent.com/dsolera/helium-notes/main/compose.caddy.yaml
docker compose -f compose.image.yaml -f compose.caddy.yaml up -d
```

Then open `https://notes.example.com`. If the certificate does not come, Caddy's log says why: `docker logs caddy`, or the same `docker compose` command with `logs caddy`.

**A server the internet cannot reach** (at home, say) can still have a certificate that browsers trust: with a domain of yours and Let's Encrypt's DNS challenge, which needs a Caddy built with the plugin for your DNS provider. `tls internal` in the `Caddyfile` makes Caddy sign the certificate itself; every device then has to trust Caddy's root certificate first, or it does not install the app or work offline.

## nginx

For nginx installed on the host, with a certificate already there (from Certbot, in this example). Publish Helium Notes on the host itself only, so that nobody goes around the proxy: `-p 127.0.0.1:3000:3000` in the `docker run` command, or `HELIUM_HOST_PORT=127.0.0.1:3000` in `.env` for Docker Compose. Keep `HELIUM_TRUSTED_PROXIES=172.16.0.0/12`: nginx's requests reach the container from Docker's gateway.

```nginx
server {
    listen 80;
    server_name notes.example.com;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl;
    server_name notes.example.com;

    ssl_certificate     /etc/letsencrypt/live/notes.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/notes.example.com/privkey.pem;

    # Attachments are up to 100 MB, imports up to 1 GB; nginx refuses more than 1 MB by default.
    client_max_body_size 1g;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $http_host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        # A large import takes a while to answer.
        proxy_read_timeout 300s;
    }
}
```

Save it where your nginx reads its sites (`/etc/nginx/sites-available/`, linked in `sites-enabled/`, on Debian and Ubuntu; `/etc/nginx/conf.d/` elsewhere), then check it and load it: `sudo nginx -t && sudo systemctl reload nginx`.

## Any other proxy

What Helium Notes needs from it:

| Header | Why |
|---|---|
| `Host`, unchanged (or the original in `X-Forwarded-Host`) | Changes sent from a page of another address are refused: with the wrong host, even logging in fails |
| `X-Forwarded-Proto: https` | The login cookie is then sent over HTTPS only, and apps that sign in with OAuth get the right address |
| `X-Forwarded-For` | The client's address, for the limit on failed logins, the Account page and the log; believed only from the proxies in `HELIUM_TRUSTED_PROXIES` ([which address to list](../README.md#behind-a-reverse-proxy)) |

It must also let large requests through: 100 MB for attachments, 1 GB for imports. Caddy and Traefik send the three headers by themselves. No WebSockets are needed.

## Checking it

1. The log says at startup which proxies are trusted: `Trusting X-Forwarded-For from: 172.16.0.0/12`.
2. Log in from a phone on its mobile network, then look at **Account**: the phone shows an address of its own, not the proxy's.

If something does not work: [Troubleshooting](manual/troubleshooting.md).

## Cloudflare

Through a **Cloudflare Tunnel**, the proxy is the `cloudflared` connector: list its address in `HELIUM_TRUSTED_PROXIES` (or the Docker network's range when it runs in a container next to Helium Notes). Claude's MCP calls went through a tunnel with Cloudflare's default settings. Other agents and scripts may be refused by its bot checks, or by Cloudflare Access, while the browser works: [Behind Cloudflare](mcp.md#behind-cloudflare) has the settings to try (a WAF rule skipping everything for `/api/mcp` was enough when needed).

**Cloudflare Access** can also sit in front of Helium Notes: its policy decides who reaches it at all (your email address, say), and Helium Notes' own login comes after it. Agents and scripts cannot pass Access' sign-in page, and cloud agents call from their provider's addresses, not yours. So MCP, the REST API and folders shared with another Helium Notes need one of these:

* custom headers (an Access service token), where the caller can send them;
* an exception for their paths.

[Cloudflare Access in front of Helium Notes](mcp.md#cloudflare-access-in-front-of-helium-notes) says which. Not tested yet.
