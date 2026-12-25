# Store listing

The text for the Chrome Web Store and Firefox Add-ons. Update it here first, so that both stay the same. The pictures are made by `npm run store-images` (after `npm run build:chrome`), which writes them to `store/images/`.

## Summary

For Firefox. Chrome takes its summary from `description` in `package.json`.

```
Blocks ads, pop-ups and trackers, including video ads on YouTube. Learns new trackers by itself, protects you from fingerprinting and rejects cookie banners. Free, open source, collects no data.
```

## Description

```
Shomer (Hebrew for "guardian") gives you a cleaner, faster and more private web. It blocks ads and trackers, says no to cookie banners and makes your browser harder to recognise, all in one free, open-source extension.

ADS AND POP-UPS
• Blocks ads across the web, including video ads on YouTube
• Closes ad pop-ups and pop-unders
• Hides the empty boxes ads leave behind
• Gets past many "please turn off your ad blocker" messages
• Extra lists for Hebrew, Arabic, German, French, Polish and Chinese sites, turned on by your browser's language or time zone
• Point at anything annoying on a page and remove it
• Add your own filters, in the usual ad blocker syntax

TRACKERS
• Blocks known trackers, and learns new ones by itself: a company that follows you across 3 sites is blocked
• Keeps logins, payments and CAPTCHAs working by blocking only their cookies
• Removes tracking codes from links
• Tells sites not to sell or share your data (Global Privacy Control)

FINGERPRINTING
• Some sites recognise your browser by how it draws images and plays sound. Shomer adds tiny, invisible changes, so this no longer works across visits
• Strict mode adds more protection
• Stops your local IP address from leaking

COOKIE BANNERS
• Clicks "Reject" for you on more than 30 kinds of cookie banners
• Finds the reject button on many others, in over 15 languages
• Hides banners that can't be refused. Never clicks "Accept"

YOU'RE IN CONTROL
• See what was blocked on each page
• Turn any protection off for one site, or everywhere, with one click
• Back up and restore your settings

YOUR PRIVACY
Shomer collects nothing. What it learns stays in your browser. No account, no analytics, no "acceptable ads".

Is a site broken, or did an ad get through? Please report it: https://github.com/harelhz/shomer/issues

Uses about 180,000 filters from EasyList, EasyPrivacy, uBlock filters, URLhaus and Peter Lowe's list, updated with new versions of Shomer.

Open source (GPL-3.0): https://github.com/harelhz/shomer
```

## Picture captions

For Firefox.

| Picture          | Caption                                                                   |
| ---------------- | ------------------------------------------------------------------------- |
| `1-ads.png`      | The same page without and with Shomer.                                    |
| `2-popup.png`    | See what was blocked on every page, and choose what each company may do.  |
| `3-cookies.png`  | Shomer clicks "Reject" on cookie banners for you.                         |
| `4-trackers.png` | Trackers Shomer caught following you across sites, blocked automatically. |
| `5-control.png`  | Turn each protection on or off, and choose how strict it is.              |
