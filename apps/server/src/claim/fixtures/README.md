# Saved store pages and answers for the claim tests

Real ones were asked for signed out, with no account, on the date in their name. Every Steam
`sessionid` was replaced with zeros. Files named `constructed` were made by hand and say so at the
top; replace them with real ones when a store shows the real thing.

| File | Origin |
|---|---|
| `steam-app-paid-signed-out-2026-12-14.html` | Real: `store.steampowered.com/app/620/?l=english&cc=es`, signed out. |
| `steam-app-free-signed-in-constructed.html` | Constructed from the page above: signed-in header, a -100 % block with the free-license form. |
| `steam-app-owned-constructed.html` | Constructed: the page above with Steam's "in your library" box. |
| `steam-agecheck-constructed.html` | Constructed: Steam's age check as other claimers describe it. |
| `verification-constructed.html` | Constructed: the shape of a Cloudflare check page. |
| `gog-status-signed-out-2026-12-14.json` | Real: `www.gog.com/giveaway/status` signed out, answered with status 401. |
| `gog-account-signed-out-2026-12-14.json` | Real: `menu.gog.com/v1/account/basic` signed out, status 200. |

The GOG answers seen only signed in (`{"isClaimed":false}`, `{}`, `{"message":"Already claimed"}`,
`{"owned":[...]}`) are written in `gog.test.ts`, from what spin311's extension confirmed live.
