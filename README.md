# LootBunny

Self-hosted claimer for the paid games that stores give away for a limited
time, with a web panel to see what happened and change every setting.

LootBunny runs in one Docker container. Every few hours it looks for free
games, claims them in the stores you signed in to, and tells you in the panel
what it did and why.

## What it does

- **Epic Games Store:** claims the weekly free games through Epic's own
  checkout. It places an order only when the total is zero.
- **Steam:** claims paid games that are free for a limited time, above the
  review score you choose.
- **GOG:** claims the giveaway on GOG's front page.
- **Prime Gaming:** listed, not claimed yet.

You sign in to each store once, through a remote screen inside the panel. Your
store passwords never reach LootBunny: you type them in the store's own page,
and only the browser session is kept.

LootBunny never solves a captcha. When a store asks for one, the panel tells
you and shows you the screen, so you can solve it yourself.

## Status

Early. Epic support is new and still being tested with real weekly games.
Not done yet: claiming in Prime Gaming, notifications and statistics.

## Run it

The image is published as `ghcr.io/delfus77/lootbunny`. To build it yourself:

```sh
docker build -f docker/Dockerfile -t lootbunny:dev .
docker compose -f docker/compose.example.yml up -d
```

Open http://localhost:8080 and create the panel password.

Everything LootBunny stores lives in the folder mounted at `/config`: the
database, the store browser profiles and the key that encrypts saved secrets.
The browser needs a shared memory of 1 GB (`shm_size`), as in the example.

### Unraid

Add the template from this repository, `unraid/lootbunny.xml`, in Docker, then
open the panel from the container's WebUI. The template keeps the data in
`/mnt/user/appdata/lootbunny` and sets the shared memory the browser needs.

### Hardening

The browser profiles in `/config` hold your signed-in store sessions, so treat
the folder like a password store:

- LootBunny makes `/config` readable only by `PUID` (mode 700) and creates
  its files for that user only. Back it up as root.
- The example and the template drop every Linux capability except the four the
  startup needs (`CHOWN`, `SETUID`, `SETGID`, `KILL`), set `no-new-privileges`
  and limit the container to 1024 processes. Without `KILL` the container
  cannot stop LootBunny cleanly.
- Do not forward the panel's port to the internet. Reach it from your home
  network or through a VPN.
- To update only when you choose, use a version tag such as `:0.1.0` instead
  of `:latest`.

LootBunny's own code talks only to the stores and to gamerpower.com, for
prices. Firefox's telemetry is turned off.

## Development

```sh
npm install
npm test
npm run typecheck
```

Requires Node 22 or newer.

## Credits

Parts of the Epic and GOG store logic derive from
[Free Game Claimer](https://github.com/spin311/epic-free-games-claim) by
spin311, under GPL-3.0. See NOTICE.

## License

GPL-3.0. See LICENSE.
