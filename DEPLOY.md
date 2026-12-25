# Run Sky Warden on your own server

GitHub builds a Docker image of the game and its server on every push. Your server only downloads it and runs it. One small machine is plenty, because the whole thing takes about 40 MB of memory.

## What you need

- A server with Linux, either Intel/AMD or ARM, that you can reach over SSH.
- A domain or subdomain, such as `game.example.com`. The game holds on to the mouse and uses secure connections, and browsers want HTTPS for that.
- Ports 80 and 443 open in the firewall of the server and in that of its provider.

In the settings of the domain, add an **A record** that points to the IPv4 address of the server. Add an AAAA record only if the server has an IPv6 address that works.

If the server already runs a website, read [Next to a website](#next-to-a-website) first.

## Set it up

1. Install Docker, if `docker compose version` does not print a version:

   ```bash
   curl -fsSL https://get.docker.com | sh
   ```

2. Make a folder for the game and go there:

   ```bash
   mkdir -p ~/sky-warden && cd ~/sky-warden
   ```

3. Download the file that says what to run:

   ```bash
   curl -fsSLO https://raw.githubusercontent.com/orderyn/Sky-Heist/HEAD/compose.yaml
   ```

4. Write your domain into a settings file next to it. This file stays on the server and never goes to GitHub:

   ```bash
   echo "DOMAIN=game.example.com" > .env
   ```

5. Start it:

   ```bash
   docker compose up -d
   ```

Open `https://game.example.com`. The first visit can take up to a minute, while the server gets its certificate. Choose **Play with friends** and send the link to the others.

If step 5 says `unauthorized` or `denied`, the image is still private. See the next section.

## Let the server download the image

GitHub keeps a new image private, even when the repository is public. Any one of these three ways gets around that.

**Make the image public.** An owner of the organization opens [the package](https://github.com/orgs/orderyn/packages/container/package/sky-heist), then **Package settings**, **Change visibility** and **Public**. The image holds nothing that is not in the public repository. GitHub does not let you make it private again.

**Or sign the server in.** Create a [classic token](https://github.com/settings/tokens/new?scopes=read:packages&description=Sky%20Warden%20server) that has only the `read:packages` scope. Then run this on the server with your GitHub name, and paste the token when it asks for a password:

```bash
docker login ghcr.io -u YOUR-GITHUB-NAME
```

**Or build it on the server.** This needs no GitHub settings, but a server with less than 1 GB of memory can be too small for it. Run it in the folder of the game. Later updates can [build themselves](#update-it-by-itself):

```bash
docker build -t ghcr.io/orderyn/sky-heist:latest https://github.com/orderyn/Sky-Heist.git
```

## Update it by itself

Every push to the default branch that passes the tests becomes the new version of the game. `update.sh` checks whether there is one. If so, it waits until nobody is in a fight, and then starts the game again with the new version. Download it into the folder of the game:

```bash
curl -fsSLO https://raw.githubusercontent.com/orderyn/Sky-Heist/HEAD/update.sh && chmod +x update.sh
```

Try it once by hand. It says nothing when the game is already up to date:

```bash
./update.sh
```

Then let the server run it every five minutes. Do this in the folder of the game too, and only once:

```bash
(crontab -l 2>/dev/null; echo "*/5 * * * * $PWD/update.sh >> $PWD/update.log 2>&1") | crontab -
```

`update.log` lists the updates. Good to know:

- If the server cannot download the image, the script builds the newest tested version from the public repository instead. That takes a few minutes and about 1 GB of memory.
- Pages that were open during the update load the new version by themselves and come back to the same room.
- A game that you have stopped stays stopped.
- If Docker only works with `sudo` for you, put `sudo` in front of `./update.sh` and of both `crontab` commands.

`update.sh` does not touch `compose.yaml`. If you set the server up before heroes were saved, see [The heroes of the players](#the-heroes-of-the-players).

To stop the updates, run `crontab -e` and delete the line with `update.sh`.

To go back to an older version, stop the updates first. Then find its tag in the list of the package, which looks like `sha-32b8ca4`. Put it in `compose.yaml` in place of `latest`, and run `docker compose up -d`.

## The heroes of the players

The game remembers one hero for each player: the level, the first wins over the bosses, the skill trees, and the equipment. No name, email address or IP address goes with it. The hero belongs to whoever has its key, which the browser of the player keeps, or its code of four words.

All of them are in one small file in a Docker volume called `sky-warden_heroes`, so they survive updates and `docker compose down`. Only `docker compose down --volumes` deletes them. Once a day the game puts a copy next to the file, and it keeps the last seven.

**If your `compose.yaml` is from before this,** download it again in the folder of the game and start the game with it. Your `.env` stays as it is:

```bash
curl -fsSLO https://raw.githubusercontent.com/orderyn/Sky-Heist/HEAD/compose.yaml
```

```bash
docker compose up -d game
```

This shows whether the heroes are kept, as `"heroesAreKept":true`:

```bash
curl -s http://localhost:9000/status
```

To have a copy outside this server as well, run this now and then, and store the folder that it makes somewhere else. Do not put it into a public place, because anyone who has it can see how far each hero got:

```bash
docker compose cp game:/data ./heroes-backup
```

**Use HTTPS if you can.** Over plain HTTP, somebody in the same Wi-Fi can read the key of a hero on its way and play with that hero.

## Next to a website

If something else already uses ports 80 and 443, start only the game. It then listens on port 9000:

```bash
docker compose up -d game
```

`DOMAIN` still has to be set in `.env`. To use another port, add a line such as `GAME_PORT=9100`. With `GAME_PORT=127.0.0.1:9000`, only the server itself can reach the game, so that everyone has to come in over your web server.

Then let your web server pass a domain on to it. For Nginx, this goes in a `server` block that already has a certificate for the domain:

```nginx
location / {
    proxy_pass http://127.0.0.1:9000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_read_timeout 1h;
}
```

The `Upgrade` lines let the players' connections through. Without them, the page opens but never finds a room.

For Caddy, this is all it takes:

```
game.example.com {
    reverse_proxy 127.0.0.1:9000
}
```

### When the web server runs in Docker

Inside another container, `127.0.0.1:9000` leads nowhere. Find out which container has port 80, and connect it to the network of the game:

```bash
docker ps --filter publish=80
```

```bash
docker network connect sky-warden_default NAME-OF-THAT-CONTAINER
```

Then use `http://sky-warden-game-1:8080` in the settings above. If you ever create that container anew, connect it again.

## Without a domain

The game also runs on a port of its own, without HTTPS. Nothing that players send is encrypted, and that includes the key to their hero. `DOMAIN` still has to be set in `.env`, but any name will do.

Start only the game with `docker compose up -d game`, and open port 9000 for TCP in the firewall of the server's provider. The address is `http://`, then the IP address of the server, then `:9000`.

## When something is wrong

| What you see | What to do |
| --- | --- |
| `Put DOMAIN=your.domain in a file called .env` | Do step 4, in the same folder as `compose.yaml` |
| `unauthorized` or `denied` during the download | Make the image public, or sign the server in |
| `address already in use` or `port is already allocated` for port 80 or 443 | Another web server is running. See [Next to a website](#next-to-a-website) |
| The browser warns about the certificate, or nothing opens | Check that the A record points to this server and that ports 80 and 443 are open. `docker compose logs https` says what went wrong |
| `Heroes are NOT kept` in the log, or `"heroesAreKept":false` | Download `compose.yaml` again, as in [The heroes of the players](#the-heroes-of-the-players), and look in the log for the reason |
| The page opens, but it stays at "Connecting…" | A web server in front of the game does not let WebSocket connections through |

This shows whether both parts are running, and `healthy` means that the game answers:

```bash
docker compose ps
```

This shows what the game has to say:

```bash
docker compose logs game
```

This stops everything. The certificate is kept for the next time:

```bash
docker compose down
```

The server stores [a hero for each player](#the-heroes-of-the-players) and nothing about their fights. A room lasts for as long as somebody is in it.
