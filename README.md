<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/banner-en-dark.png">
    <img src="docs/images/banner-en.png" alt="🎁 Christmas Gift Pot — who owes what for the family's Christmas gifts, and the people a gift is for never see it" width="100%">
  </picture>
</h1>

**English** · [Français](README.fr.md) · [Español](README.es.md)

Who owes what to whom for the family's Christmas gifts — where **the people a gift is for never see it**.

Everyone buys gifts for everyone else, some people chip in for one gift but not another, and nobody wants to do the maths.
Classic expense splitters cannot hide an expense from part of the group. This one can.

- One person creates a space, lists the family and shares a link.
- Everyone picks their name, sets a 4-digit code, adds the gifts they bought and declares what they chip in for.
- The app works out who owes what. A gift, its price and its contributors are invisible to its recipients.

The interface is available in English, French and Spanish. No account, no email, no tracking, no dependency.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/hidden-gifts-en-dark.png">
  <img src="docs/images/hidden-gifts-en.png" alt="Marc sees the cashmere scarf he bought for Claire, and who chips in; Claire's screen shows no trace of it" width="100%">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/screens-en-dark.png">
  <img src="docs/images/screens-en.png" alt="Three screens: the gift list with contributions, adding a gift hidden from chosen people, and the who-owes-whom balance" width="100%">
</picture>

## Run it

```sh
docker compose up -d --build
# → http://localhost:3000
```

Data lives in the `noel-data` Docker volume (a single SQLite file). To let the family in, put it behind a reverse proxy
**with HTTPS**: codes travel in the requests. See [`deploy/swag-example`](deploy/swag-example) for a ready-made setup
behind [SWAG](https://docs.linuxserver.io/general/swag/).

## How it works

- **Create a space**: name, list of people, who you are, your code. You get the link to share and become the **organiser**.
- **Join**: open the link, pick your name, set a 4-digit code. Members cannot add people.
- **Gifts**: anyone adds a gift (what, how much, who it is for, who paid).
  Recipients do not see it: filtering happens **on the server**, and a hidden gift answers 404 just like a gift that does not exist.
- **Per-gift visibility**: *everyone*, *everyone except…* (say, your sister, for a gift to your in-laws) or *only…*.
  The payers and the creator always see the gift, and it cannot be hidden from someone who is chipping in.
- **Someone added along the way** sees none of the gifts entered before they arrived, until a gift's creator or payer opens it up for them.
- **Everyone declares their own contribution**, as an **amount** ("I'm in for €20") or a **percentage** ("25% of the price").
  Nobody sets someone else's share.
- **Whatever nobody covers stays with the payer.** A bar shows who ends up paying what. Contributions cannot exceed the price.
- **Paid by several people**: each payer enters what they paid upfront. Contributions are owed to the payers in proportion,
  and so is the uncovered remainder. A payer never declares a contribution on top: paying upfront is already taking part.
- The payer can **lock** a gift once everyone has decided, and remove someone's contribution (but never set it).
- **Balances**, two modes chosen by the organiser:
  - *between two people* (default): you only pay back those you shared a gift with, mutual debts netted off;
  - *simplified*: fewer transfers, but it can hint at a hidden gift.
- **Organiser**: adds, renames or removes people and resets a forgotten code. No access to hidden gifts:
  the organiser does not see the gifts meant for them either.

### Privacy model, honestly

- The 4-digit code stops family members from impersonating each other. After 5 wrong codes, the account is locked for a growing delay.
- Whoever runs the server can read the database. Hiding gifts protects family members from each other, not from the host.
- The link to a space is its only "password" for seeing the list of names: share it with the family only.

## The organiser forgot their code

Nobody can reset it from the app. On the server, find their id, then clear their code
(they will choose a new one the next time they sign in — do it right before they do):

```sh
docker exec noel node -e "const {DatabaseSync}=require('node:sqlite'); console.table(new DatabaseSync('/data/noel.db').prepare('SELECT p.id, p.name, s.name AS space FROM space_admins a JOIN people p ON p.id = a.person_id JOIN spaces s ON s.id = a.space_id').all())"
docker exec noel node -e "const {DatabaseSync}=require('node:sqlite'); console.log(new DatabaseSync('/data/noel.db').prepare('UPDATE people SET pin_hash = NULL WHERE id = ?').run(Number(process.argv[1])))" ID
```

(`noel` is the container name; with the default `docker-compose.yml`, use `docker compose exec noel …` instead.)

## Development

Zero dependencies: Node ≥ 23.4 (`node:http` + `node:sqlite`), vanilla JavaScript in the browser, no build step.

```sh
node server.js                            # PORT=3000, DATA_DIR=./data
BASE=http://localhost:3000 node test.js   # end-to-end test, creates its own space
```

- [`server.js`](server.js): API, visibility rules, balances. Errors are returned as codes, never as sentences.
- [`public/app.js`](public/app.js): the interface. [`public/i18n.js`](public/i18n.js): all texts, in three languages.
- [`test.js`](test.js): end-to-end test, mostly about what must stay hidden. It also checks that the three languages have the same keys.

Code comments are in French. To add a language, add a dictionary to `public/i18n.js` and its code to `LANGS`.

## License

[MIT](LICENSE)
