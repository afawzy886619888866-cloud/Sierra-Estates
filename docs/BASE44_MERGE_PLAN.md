# Base44 "Real Estate Agency (Copy)" merge plan

Source (outside content, read only): https://real-estate-agency-copy-0848a830.base44.app

## What the app is
A single-page React app (Base44 hosted) with an editorial light look: alabaster background, navy text, copper accent, a glowing "laser line" under the hero headline.

Routes: `/properties`, `/map`, `/invest`, `/vision`, `/compounds`, `/add-listing`, `/add-request`, `/virtual-tour`, `/about`, `/sell`, `/accessibility`, `/privacy`, `/terms`.
Data it reads from Base44: Compound, Unit, Property, Agent (read), Inquiry, ClientRequest, ListingSubmission (write).

## Already in Sierra-Estates
`/properties`, `/compounds`, `/add-listing`, `/add-request`, `/virtual-tour`, `/master-map` (our map), the laser badge and laser beam.

## Not in Sierra-Estates
`/invest`, `/vision`, `/about`, `/sell`, `/accessibility`, `/privacy`, `/terms`.

## In this PR (safe)
- New home hero `HomeHeroEditorial` (the base44 look): kept our glowing laser tag (`.laser-badge`), added the animated laser line, our shield logo in the tag and on the image chip, bilingual copy from the existing slide data, stacked mobile layout.
- Old `HomeHero` stays in the repo (still imported by a test) but the home page no longer renders it.

## Deliberately NOT merged
- Base44 Compound/Unit/Property/Agent sample data. It contains stock photos and example prices (for example "77,722 per m2, 36 units"). Master Rule 5 forbids fabricated units, so the site keeps reading real units from `/api/inventory`.
- Base44 write calls (Inquiry, ClientRequest, ListingSubmission). Our own forms already write to our database.
- The base44 map. The user will send another link to take the map from.

## Next steps (need the user's go-ahead)
1. Port `/invest`, `/vision`, `/about`, `/sell` and the legal pages with Sierra copy.
2. Replace the nav and footer with the base44 style.
3. Map from the user's second link.
