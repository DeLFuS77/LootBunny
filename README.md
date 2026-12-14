# LootBunny

Self-hosted claimer for paid games that stores give away for a limited time
(Epic Games, Steam, GOG and Prime Gaming), with a web panel to see what
happened and change every setting.

Status: early skeleton. The container starts, asks you to create a panel
password, and lets you sign in to each store through a remote screen built into
the panel. Discovery and claiming are not implemented yet.

## Run it

```sh
docker build -f docker/Dockerfile -t lootbunny:dev .
docker compose -f docker/compose.example.yml up -d
```

Open http://localhost:8080 and create the panel password.

Everything LootBunny stores lives in the folder mounted at `/config`.

## Development

```sh
npm install
npm test
npm run typecheck
```

Requires Node 22 or newer.

## What it will never do

- Solve captchas for you. It tells you, and you solve them on the remote screen.
- Store or ask for store passwords or two-factor secrets.
- Confirm an order whose total is not zero.

## License

GPL-3.0. See `LICENSE` and `NOTICE`.
