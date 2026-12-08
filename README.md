# Rolli

A dead-simple household rolodex. Keep everyone's mailing address in one place, then print a stack of envelopes or a mail-merge letter straight from your browser.

- **Contacts** for one person, a couple, or a family or business, with title, first, middle and last name, and suffix for each person. Mobile, landline, fax and email.
- **Proper envelope etiquette**: pick a marital status (married, widowed, divorced, never married) and Rolli suggests Mrs., Ms. or Miss. Couples can be written five ways: traditional ("Mr. and Mrs. Robert Lopez"), ultra formal ("Mr. Robert and Mrs. Kathy Lopez"), both first names, casual, or "The Lopez Family". Jr. and Esq. are placed correctly, and you can always write your own envelope line. Switch a couple's style right on their card, and copy the name line or the whole address with one click.
- **Tags** like Family or Holiday cards, used as one-tap filters.
- **Import** from Google Contacts, Outlook, iPhone/Mac (vCard), or any spreadsheet saved as CSV. A preview shows new rows and possible duplicates before anything is saved.
- **Envelopes**: #10, A7, A2 and A9, with an optional return address. Prints one envelope per page through the browser's print dialog, so any printer works, and **Save as PDF** gives you a PDF.
- **Mail merge letters**: write a letter once with fields like `{greeting}` and `{address}`, then print it or save one PDF with a page per contact. There's also a CSV laid out for Word or LibreOffice mail merge.
- **Print log**: every contact shows when it last got an envelope or letter.
- **Rolodex view**: flip through index cards with the arrow keys or a swipe. Stamp a card "sent" and track this year's holiday cards on a checklist.
- **Birthdays**: the next two months of birthdays, on the rolodex.
- **Map**: every contact on a map, coloured by how many days mail takes to reach them from your address, by USPS First-Class Mail, USPS Ground Advantage, UPS Ground or FedEx Ground. A mail-by planner tells you the last day to send for an arrive-by date.
- **Light and dark mode.**
- **Name-only users**: tap your name, no passwords. Rolli notes who added and changed what.
- **One container, one SQLite file**: easy to run and easy to back up.

## Install (Docker)

```yaml
services:
  rolli:
    image: ghcr.io/astajb/rolli:latest
    container_name: rolli
    restart: unless-stopped
    ports:
      - "8893:3000"
    environment:
      - TZ=America/New_York
    volumes:
      - rolli-data:/data

volumes:
  rolli-data:
```

```sh
docker compose up -d
```

Open `http://<your-server>:8893`, add your name, and import or add your first contact.

### Updating

```sh
docker compose pull && docker compose up -d
```

### Settings

| Variable        | Default | What it does |
|-----------------|---------|--------------|
| `TZ`            | UTC     | Time zone for "added" and "printed" dates. |
| `PORT`          | `3000`  | Port inside the container. |
| `DATA_DIR`      | `/data` | Where `rolli.db` lives. |
| `MAX_IMPORT_MB` | `10`    | Largest CSV or vCard file you can import. |
| `GEOCODE`       | on      | Set to `off` to stop looking up addresses for the map. |

## The map and shipping times

To put people on the map, Rolli looks up each address once, in the background, one per second: U.S. addresses with the U.S. Census Bureau geocoder, everything else with OpenStreetMap's Nominatim. Both are free and need no account, but the server needs internet access, and the address text is sent to them. Map tiles come from OpenStreetMap.

Shipping times are **estimates**: days grow with distance from your address, following the shape of each carrier's published service maps. Ground services count Monday to Friday, USPS Monday to Saturday, and nobody delivers on New Year's Day, July 4 or Christmas. Treat them as a planning guide, not a guarantee.

## Importing a CSV

Rolli reads the column names in the first row and matches them for you. It understands Google Contacts (old and new exports), Outlook, Apple vCard and Rolli's own export. For your own spreadsheet, use any of these column names:

| Field | Column names Rolli recognises |
|---|---|
| Name | Name, Display Name, Full Name, or First Name + Last Name (+ Title, Middle Name, Suffix) |
| Partner | Partner Title, Partner First Name, Partner Last Name, Partner Suffix (makes it a couple) |
| Envelope style | Traditional, Ultra formal, Both first names, Casual, Whole family |
| Envelope line | Envelope Name, Mailing Name, Addressee |
| Greeting | Greeting, Salutation |
| Street | Address, Street, Address 1 |
| Apt / unit | Address 2, Apt, Unit, Suite |
| City | City, Town |
| State | State, Region, Province |
| ZIP | ZIP, Zip Code, Postal Code |
| Country | Country (blank means US) |
| Phones | Mobile / Cell / Phone, Landline / Home Phone, Fax / Home Fax / Business Fax |
| Email, Birthday, Notes, Marital Status | as named |
| Tags | Tags, Labels, Categories, Groups (separate with commas) |

Commas, semicolons or tabs between columns all work, as do Excel files saved as "CSV UTF-8" or plain "CSV".

## Printing tips

- In the print dialog, set margins to **None** and scale to **100%**.
- Use **Print a test on plain paper** first and hold it against an envelope to check the feed.
- Pick **Save as PDF** as the printer to get a PDF instead.

## Backups

Everything is in one file, `rolli.db`, inside the volume. Download a full backup from **Backup & data** in the app, or:

```sh
docker cp rolli:/data/rolli.db ./rolli-backup.db
```

## A note on security

Rolli has no passwords by design. It's meant for your home network. To reach it from outside, use a VPN such as WireGuard or Tailscale, or put it behind something that handles sign-in.

## Running without Docker

Requires Node.js 20 or newer.

```sh
npm install
npm start        # http://localhost:3000
npm test
```

## License

MIT
