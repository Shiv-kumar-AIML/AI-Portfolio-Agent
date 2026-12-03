# Deploying to AWS

One EC2 server runs everything with Docker Compose (`docker-compose.production.yml`). Nothing is
built on it:

```text
your machine                          Amazon ECR                    EC2 server
deploy/release.sh ── tests ── build ──► portfolio/api:<tag>  ──pull──► docker compose up
                                       portfolio/ai-service:<tag>     nginx :443 (behind Cloudflare)
                                       portfolio/frontend:<tag>       postgres (volume), api,
                                       (portfolio/browser:<tag>-live)  ai-service, frontend
```

A tag is the commit's short sha. With `LIVE_BROWSER=on` in `deploy/aws.env` it ends in `-live` and
also ships the live browser (~1.5 GB more RAM, so not on a t3.small).

## One-time setup

### 1. Your machine

- Docker, Node 22, [uv](https://docs.astral.sh/uv/) (the tests run here before every release).
- AWS CLI v2:
  ```bash
  curl "https://awscli.amazonaws.com/awscli-exe-linux-x86_64.zip" -o awscliv2.zip
  unzip awscliv2.zip && sudo ./aws/install && aws --version
  ```
- An IAM user for releases: IAM → Users → Create user (`portfolio-release`) → attach
  `AmazonEC2ContainerRegistryFullAccess` → Security credentials → Create access key (CLI). Then:
  ```bash
  aws configure --profile portfolio     # key, secret, region ap-southeast-2, output json
  ```

### 2. The EC2 server

- Ubuntu, **t3.small** or bigger, **20 GB** gp3 disk.
- An **Elastic IP** associated with it (the DNS record points at it; it survives stop/start).
- Security group: `22` from your IP only; `80` and `443` from
  [Cloudflare's IP ranges](https://www.cloudflare.com/ips/) only, so nobody can skip Cloudflare by
  calling the server's IP directly. Nothing else — the services talk on Docker's private network.
- Instance metadata: IMDSv2 only, hop limit 1, so no container can read the server's metadata or
  credentials (EC2 → instance → Actions → Instance settings → Modify instance metadata options →
  IMDSv2 **Required**, hop limit **1**), or:
  ```bash
  aws ec2 modify-instance-metadata-options --instance-id <id> \
    --http-tokens required --http-put-response-hop-limit 1 --http-endpoint enabled
  ```
- A 2 GB swap file:
  ```bash
  sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
  sudo mkswap /swapfile && sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
  ```
- Docker (if the script refuses the Ubuntu release, use `sudo apt install -y docker.io docker-compose-v2`):
  ```bash
  curl -fsSL https://get.docker.com | sudo sh
  sudo usermod -aG docker ubuntu        # log out and back in
  ```
- The app folder:
  ```bash
  sudo mkdir -p /var/www/code/portfolio
  sudo chown ubuntu:ubuntu /var/www/code/portfolio
  ```

### 3. Secrets on the server

They never go in git or in an image. In `/var/www/code/portfolio` on the server:

| File | Values |
|---|---|
| `.env` | `POSTGRES_PASSWORD=` (`openssl rand -hex 24`) |
| `api/.env` | from `api/.env.example`: `INTERNAL_SERVICE_KEY`, `ALLOWED_ORIGINS=https://<DOMAIN>`, `ADMIN_TOKEN`, optional `GITHUB_TOKEN`, `NOTIFY_WEBHOOK_URL`, `RESEND_API_KEY` (emails you each new message and every error), `NOTIFY_EMAIL_TO` |
| `ai-service/.env` | from `ai-service/.env.example`: `GROQ_API_KEY`, `INTERNAL_SERVICE_KEY`, `NVIDIA_API_KEY` (so chat never runs out when Groq's free quota does) |
| `browser/.env` | only with `LIVE_BROWSER=on`: `INTERNAL_SERVICE_KEY` |

`INTERNAL_SERVICE_KEY` (`openssl rand -hex 32`) is the same in every file. The compose file sets
the hosts, ports, `DATABASE_URL` and `NODE_ENV` itself, so those lines in the files don't matter.

### 4. DNS (Cloudflare)

DNS → Records → **A** record for the subdomain → the Elastic IP, **Proxied** (orange cloud).
Visitors reach Cloudflare; Cloudflare reaches the server. nginx restores each visitor's IP from
`CF-Connecting-IP` (only for Cloudflare's own ranges, listed in `nginx/production.conf`).

### 5. HTTPS (Cloudflare Origin Certificate)

1. Cloudflare → **SSL/TLS → Overview** → encryption mode **Full (strict)**. ("Flexible" would loop:
   Cloudflare would call the server over HTTP and nginx would redirect it to HTTPS forever.)
2. **SSL/TLS → Origin Server → Create Certificate** → RSA, hostname `<DOMAIN>`, 15 years → Create.
3. On the server, paste each part into its file (the key is shown only once; it never goes in git):
   ```bash
   sudo mkdir -p /etc/ssl/portfolio
   sudo nano /etc/ssl/portfolio/cert.pem     # "Origin Certificate"
   sudo nano /etc/ssl/portfolio/key.pem      # "Private Key"
   sudo chmod 600 /etc/ssl/portfolio/key.pem
   ```

It is valid for 15 years and trusted only by Cloudflare, so nothing renews on the server.

### 6. First release

On your machine: `cp deploy/aws.env.example deploy/aws.env`, fill it in (account id, Elastic IP,
`.pem` path, `DOMAIN`), then:

```bash
deploy/release.sh
```

## Everyday

```bash
deploy/release.sh                 # test, build, push and deploy HEAD (from main)
deploy/release.sh deploy <tag>    # deploy an older tag = roll back
deploy/release.sh tags            # tags in ECR, newest first
```

Every deploy backs up the database first (`backups/` on the server, newest 10 kept) and logs to
`releases.log`. Content edits (`content/`) ship with a release like code.

On the server, in `/var/www/code/portfolio`:

```bash
docker compose -f docker-compose.production.yml ps
docker compose -f docker-compose.production.yml logs -f api ai-service
```

## When something is wrong

| Symptom | Check |
|---|---|
| Chat doesn't answer | `logs ai-service`: `GROQ_API_KEY`, or `INTERNAL_SERVICE_KEY` differs between files |
| Contact form / live browser refused | `ALLOWED_ORIGINS` must be `https://<DOMAIN>` |
| No email for a new message | `RESEND_API_KEY` set in `api/.env`, and the Resend account uses the inbox in `profile.json` (`docker compose logs api` shows "Email notification failed" with the reason) |
| `No certificate in /etc/ssl/portfolio` from release.sh | step 5 not done |
| Cloudflare error 521 / 522 | server down, or security group missing 443 |
| Cloudflare error 526 / redirect loop | SSL mode must be **Full (strict)**, origin certificate for this hostname |
| Site unreachable | security group 80/443, DNS points at the Elastic IP |
| A release broke the site | `deploy/release.sh deploy <previous tag>` (it prints the previous tag) |
