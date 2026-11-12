# Deploying the tutor at home, with HTTPS through Tailscale

The tutor runs in Docker on one machine at home (a mini PC, or a Windows PC with WSL2 and Docker Desktop). The kids' laptops, iPads and phones reach it over **Tailscale**, a private network between your own devices:

- **HTTPS everywhere**: `https://tutor.<your-tailnet>.ts.net`, with a real certificate issued automatically. Browsers only allow the microphone on HTTPS, so voice needs this.
- **Private**: only devices signed in to *your* tailnet can open it. Nothing is opened on your router, and the app isn't reachable from the public internet. Tailscale Funnel, which would make it public, stays off.
- **At home and away**: the same address works on home Wi-Fi and on mobile data.

```
 iPad / laptop / phone ──(Tailscale, encrypted)──▶ tutor-tailscale container ──▶ tutor container (port 3000)
   (signed in to your tailnet)                      https://tutor.<tailnet>.ts.net     127.0.0.1 only
```

There are two ways to run Tailscale. **A** keeps everything in Docker and is recommended. **B** uses Tailscale installed on the machine itself.

---

## 1. One-time Tailscale setup (admin console)

1. Create a free Tailscale account at <https://login.tailscale.com> (sign in with Google, Microsoft or Apple). This creates your **tailnet**.
2. Open **DNS** (<https://login.tailscale.com/admin/dns>):
   - **MagicDNS**: make sure it is enabled (it is by default).
   - **HTTPS Certificates**: click **Enable HTTPS**. Your tailnet's name is shown here, e.g. `tail1234.ts.net`. The app's address will be `https://tutor.tail1234.ts.net`.
3. Keep **Funnel** off. It isn't needed and the app's serve config explicitly disallows it.

## 2A. Run with the Tailscale sidecar (recommended)

1. Create an auth key at **Settings › Keys › Generate auth key** (<https://login.tailscale.com/admin/settings/keys>):
   - Reusable: **off**. Ephemeral: **off**, so the machine stays in your tailnet across restarts.
   - Copy the key (`tskey-auth-…`). It is only needed for the first start.
2. In the project folder, add it to `.env` (copy `.env.example` to `.env` first if you haven't):
   ```bash
   TS_AUTHKEY=tskey-auth-xxxxxxxx
   TS_HOSTNAME=tutor
   ```
3. Start the app with the Tailscale override:
   ```bash
   docker compose -f docker-compose.yml -f docker-compose.tailscale.yml up -d --build
   ```
   This needs Docker Compose 2.24 or newer, for `!reset` in the override file. Check with `docker compose version`.
4. Check it joined and is serving:
   ```bash
   docker exec tutor-tailscale tailscale status
   docker exec tutor-tailscale tailscale serve status
   ```
   `serve status` should show `https://tutor.<tailnet>.ts.net` proxying to `http://127.0.0.1:3000`, with no Funnel.
5. The machine now appears in the admin console as **tutor**. Optional: open its **⋯ menu › Disable key expiry** so it never needs re-authenticating.
6. You can remove `TS_AUTHKEY` from `.env` now. The node's identity is kept in the `tailscale-state` volume.

The first HTTPS request can take a few seconds while the certificate is issued.

**How it works:** `docker-compose.tailscale.yml` adds a `tailscale` container (image pinned to `tailscale/tailscale:v1.104.4`). The `tutor` container shares its network (`network_mode: service:tailscale`). Tailscale runs `serve` from `deploy/tailscale/serve.json`: HTTPS on port 443 for this machine's `ts.net` name, proxied to the app on `127.0.0.1:3000`, with Funnel disallowed. Userspace networking is used, so no `/dev/net/tun` device is needed on Docker Desktop or WSL2.

## 2B. Alternative: Tailscale installed on the machine

Use this if you'd rather not run the sidecar, or if Tailscale already runs on the machine.

1. Install Tailscale on the host and sign in to your tailnet:
   - **Linux / mini PC**: `curl -fsSL https://tailscale.com/install.sh | sh`, then `sudo tailscale up`.
   - **Windows with WSL2 + Docker Desktop**: install the **Windows** app from <https://tailscale.com/download/windows> and sign in. Install it on Windows, not inside WSL: Docker Desktop publishes the app's port on Windows' `127.0.0.1:3000`.
2. Start the app normally: `docker compose up -d --build`. Port 3000 is only published on `127.0.0.1`.
3. Serve it over HTTPS on your tailnet. This setting is remembered across reboots:
   ```bash
   tailscale serve --bg http://127.0.0.1:3000
   tailscale serve status
   ```
   Run it in an administrator PowerShell on Windows, or with `sudo` on Linux. The address is `https://<machine-name>.<tailnet>.ts.net`. Rename the machine to `tutor` in the admin console if you like.
4. Never run `tailscale funnel`: that would make the app public.

## 3. Add a kid's device

The simplest setup is to sign each kid's device in to **your** Tailscale account. A personal tailnet allows plenty of devices, and the kids never need their own account.

1. Install the **Tailscale** app:
   - iPad / iPhone: App Store
   - Android: Play Store
   - Windows / Mac / Chromebook: <https://tailscale.com/download>
2. Open it and **sign in with your account**. Approve the device in the admin console if asked.
3. Leave Tailscale **on**. On iPad/iPhone you can turn on *VPN On Demand* in the app so it reconnects by itself.
4. Open **Safari** (iPad/iPhone) or **Chrome** (laptop) at `https://tutor.<tailnet>.ts.net` and add it to the home screen. On iPad: Share › *Add to Home Screen*.
5. Open `https://tutor.<tailnet>.ts.net/check` and tap **Test the microphone**:
   - **Secure connection** must show ✓ HTTPS.
   - Allow the microphone when asked. The level bar should move when you speak.
   - If it says the microphone is blocked: on iPad/iPhone go to *Settings › Safari › Microphone* (or *Settings › Apps › Safari*) and allow it for the site. In Chrome, click the padlock/tune icon › *Microphone › Allow*.

To stop a device using the tutor (lost phone, for example), remove it in the admin console under **Machines**.

## 4. Check it's private

| Check | Expected |
|---|---|
| From an enrolled device: `https://tutor.<tailnet>.ts.net` | The sign-in page, with a valid padlock |
| `/check` on an iPad (Safari) and a laptop (Chrome) | ✓ Secure connection, and the microphone allowed |
| On the server: `docker exec tutor-tailscale tailscale serve status` (or `tailscale serve status`) | HTTPS to `http://127.0.0.1:3000`, **no Funnel** |
| On the server: `ss -ltn \| grep 3000` (Linux) or `netstat -an \| findstr 3000` (Windows) | Listening on `127.0.0.1:3000` only, not `0.0.0.0` |
| From a device **not** in your tailnet, e.g. a phone with Tailscale off on mobile data | `tutor.<tailnet>.ts.net` doesn't resolve or connect |
| Router | No port forwarding needed. Don't add any. |

## Troubleshooting

- **The `.ts.net` address doesn't load**:
  - check Tailscale is on, on the device
  - check `tailscale status` on the server shows the device
  - check MagicDNS is enabled
- **Certificate error on the first visit**: wait a minute and reload. The certificate is issued on the first HTTPS request. Check *HTTPS Certificates* is enabled in the DNS settings.
- **`ports: !reset` error**: update Docker Compose to 2.24 or newer, or use option 2B.
- **Signed out after switching between `localhost:3000` and the `.ts.net` address**: they're different sites with separate cookies. Use the `.ts.net` address on every device. Over HTTPS the session cookie is marked `Secure` automatically.
- **Logs**: `docker compose -f docker-compose.yml -f docker-compose.tailscale.yml logs -f tailscale tutor`.
