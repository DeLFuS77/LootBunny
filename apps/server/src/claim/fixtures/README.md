# Store pages and answers for the claim tests

Every file here is built by hand for the tests and says so at the top (the JSON ones are too short
to carry a note). Each one holds only what the claim code reads, with fictional games and ids. Steam
`sessionid` values are zeros.

| File | What it stands for |
|---|---|
| `steam-app-paid-signed-out-constructed.html` | A Steam app page signed out: the store header with its sign-in link, a paid purchase block and a half-price add-on. |
| `steam-app-free-signed-in-constructed.html` | A Steam app page signed in: a -100 % purchase block with the free-license form, then a paid add-on. |
| `steam-app-owned-constructed.html` | The free page above with Steam's "in your library" box. |
| `steam-agecheck-constructed.html` | Steam's age check as other claimers describe it. |
| `verification-constructed.html` | The shape of a Cloudflare check page. |
| `epic-product-*-constructed.html` | Epic product pages (store header, the sidebar buy button saying "Get", "In Library", "Loading" or "Buy Now", edition cards, the region and age gates), from the selectors spin311's extension confirmed live in 2026. |
| `epic-checkout-*-constructed.html` | Epic's checkout frame with a zero total, a paid total or none, and the EU withdrawal consent. |
| `epic-device-dialog-constructed.html`, `epic-launcher-prompt-constructed.html`, `epic-region-gate-constructed.html`, `epic-age-gate-constructed.html` | Epic's "Device not supported" dialog, its post-order launcher prompt and its gates, as spin311's extension describes them. |
| `gog-status-signed-out-constructed.json` | `www.gog.com/giveaway/status` signed out, which GOG answers with status 401. |
| `gog-account-signed-out-constructed.json` | `menu.gog.com/v1/account/basic` signed out, status 200. |

The GOG answers seen only signed in (`{"isClaimed":false}`, `{}`, `{"message":"Already claimed"}`,
`{"owned":[...]}`) are written in `gog.test.ts`, from what spin311's extension confirmed live.
