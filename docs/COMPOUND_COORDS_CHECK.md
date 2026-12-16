# Compound coordinate check against Google Maps

2026-12-04. Method: Google Places text search per compound (biased to New Cairo). Our points are the `c` field of HZDATA.compounds (lib/site/data.ts) and the matching gazetteer entries (lib/inventory/gazetteer.ts, same label).

- **replace**: Google place name contains ours, is a development (not a shop, cafe, street or single building) and is 1.5 to 13 km from our point. Coordinates replaced by Google's.
- **approximate**: unchanged. Either no clearly named development was found, the match was a sub-area/building/different compound, or the jump was over 13 km (needs a manual check).
- **ok**: already within 1.5 km.

| id | compound | before | after | status | reason |
|---|---|---|---|---|---|
| 1 | Katameya Heights | 29.99, 31.48 | 29.99554, 31.40553 | replace | matches "Katameya Heights Clubhouse" |
| 2 | Katameya Dunes | 29.985, 31.492 | 30.00519, 31.51603 | replace | matches "Katameya Dunes Compound" |
| 3 | Swan Lake Residence | 30.045, 31.635 | unchanged | approximate | Google place "Swan Lake Residences" is 16.81 km away, too far to trust without a manual check |
| 4 | Mivida | 30.007, 31.589 | 30.00559, 31.53618 | replace | matches "Emaar Mivida Compound" |
| 5 | Cairo Festival City | 30.016, 31.469 | unchanged | approximate | Google returned a differently named place (Festival Living Apartments), not the city itself |
| 6 | Hyde Park | 30.008, 31.645 | 29.97391, 31.54497 | replace | matches "Hyde Park - New Cairo" |
| 7 | Taj City | 30.065, 31.531 | unchanged | approximate | Google returned Compound Taj Sultan, a different compound |
| 8 | Eastown | 30.018, 31.587 | 30.01491, 31.51461 | replace | matches "Eastown - SODIC" |
| 9 | Mountain View iCity | 30.014, 31.618 | 30.07333, 31.60084 | replace | matches "Mountain View iCity New Cairo - ماونتن فيو اي سيتي التجمع الخامس" |
| 10 | Zed East | 30.095, 31.61 | 29.98631, 31.56494 | replace | matches "ZED East" |
| 11 | Palm Hills New Cairo | 30.002, 31.608 | 30.0536, 31.59396 | replace | matches "Palm Hills New Cairo" |
| 12 | The Waterway | 30.028, 31.612 | unchanged | approximate | Google place "The Waterway Residential" is 13.07 km away, too far to trust without a manual check |
| 13 | Lake View Residence | 30.022, 31.532 | unchanged | ok | already within 1.5 km |
| 14 | Fifth Square | 30.025, 31.578 | 30.04834, 31.53702 | replace | matches "Fifth Square - Al Marasem" |
| 15 | Villette | 30.053, 31.598 | 30.01728, 31.549 | replace | matches "Villette - SODIC" |
| 16 | Stone Residence | 30.028, 31.557 | unchanged | approximate | Google place "Stone Residence" is 17.58 km away, too far to trust without a manual check |
| 17 | The Square | 30.033, 31.542 | 29.99743, 31.55303 | replace | matches "The Square Compound" |
| 18 | El Patio Oro | 30.029, 31.56 | 30.02332, 31.59167 | replace | matches "El Patio Oro By La Vista Developments" |
| 19 | El Patio 7 | 30.035, 31.565 | 29.99943, 31.50372 | replace | matches "El Patio 7" |
| 20 | Katameya Gardens | 29.992, 31.488 | 29.99424, 31.50916 | replace | matches "Katameya Gardens" |
| 21 | Village Gardens Katameya | 29.988, 31.484 | unchanged | approximate | type ['cafe', 'food', 'shopping_mall'] not a development |
| 22 | Galleria Moon Valley | 30.02, 31.55 | unchanged | ok | already within 1.5 km |
| 23 | 90 Avenue | 30.028, 31.572 | 30.02472, 31.49183 | replace | matches "90 Avenue" |
| 24 | Azzar New Cairo | 30.022, 31.568 | 30.02996, 31.52988 | replace | matches "AZZAR New Cairo - Reedy" |
| 25 | District 5 | 30.012, 31.5 | 29.95633, 31.45057 | replace | matches "District 5 Compound" |
| 26 | The Brooks | 30.07, 31.57 | unchanged | approximate | Google place "The BROOKS Compound New Cairo - كمبوند ذا برووكس التجمع الخامس" is 21.24 km away, too far to trust without a manual check |
| 27 | STEI8HT | 30.075, 31.575 | 30.08043, 31.48095 | replace | matches "Stei8ht. Compound New cairo" |
| 28 | The Crest | 30.068, 31.562 | 29.96096, 31.54187 | replace | matches "The Crest (IL Cazar)" |
| 29 | Azad & Azad Views | 30.078, 31.558 | unchanged | approximate | no Google place whose name contains ours |
| 30 | Sarai | 30.005, 31.66 | 30.0937, 31.70614 | replace | matches "Sarai Compound" |
| 31 | Bloomfields | 30.06, 31.67 | 30.06953, 31.64722 | replace | matches "Bloomfields" |
| 32 | Taj Sultan | 30.062, 31.535 | 30.06311, 31.40491 | replace | matches "Compound Taj Sultan" |
| 33 | La Mirada | 30.058, 31.685 | 30.07073, 31.65552 | replace | matches "La Mirada El Mostakbal New Cairo - Mostakbal City" |
| 34 | Aeon | 30.03, 31.58 | unchanged | approximate | Google place "Aeon compound and towers" is 58.8 km away, too far to trust without a manual check |
| 35 | Mountain View Executive | 30.018, 31.61 | 29.9901, 31.51039 | replace | matches "Mountain View Executive Residence Katameya" |
| 36 | Hyde Park Phase 2 | 30.012, 31.652 | unchanged | approximate | no Google place whose name contains ours |
| 37 | Madinaty | 30.101, 31.664 | unchanged | approximate | Google returned a sub-area (Madinaty B3), not the city center |
| 38 | Al Rehab | 30.058, 31.514 | unchanged | approximate | Google returned a building group (Al Rehab Group 103), not the city center |
| 39 | Uptown Cairo | 30.011, 31.297 | 30.02638, 31.29015 | replace | matches "Emaar Uptown Cairo" |
| 40 | Al Narges | 30.052, 31.47 | unchanged | approximate | Google returned a building block, not the compound |
| 41 | Al Banafsaj | 30.045, 31.485 | unchanged | approximate | no Google place whose name contains ours |
| 42 | Al Andalus | 30.052, 31.49 | 29.97337, 31.51435 | replace | matches "Al Andalus compound" |
| 43 | South Academy | 30.005, 31.44 | unchanged | approximate | Google returned a single building, not the compound |
| 44 | North 90th | 30.03, 31.47 | unchanged | approximate | no Google place whose name contains ours |
| 45 | Gardenia City | 30.082, 31.412 | 30.062, 31.39307 | replace | matches "Gardenia City" |
| 46 | El Shorouk City | 30.128, 31.62 | unchanged | approximate | no Google place whose name contains ours |
| 47 | El Shorouk Springs | 30.135, 31.615 | unchanged | approximate | no Google place whose name contains ours |
| 48 | Al Burouj | 30.155, 31.63 | unchanged | approximate | no Google place whose name contains ours |
| 49 | El Patio 5 East | 30.14, 31.6 | 30.15227, 31.6319 | replace | matches "El Patio 5 East By La Vista Developments" |
| 50 | Dar Misr El Shorouk | 30.132, 31.635 | unchanged | approximate | no Google place whose name contains ours |
| 51 | Green Square | 30.148, 31.61 | 30.04782, 31.63533 | replace | matches "Green Square El-Mostakbal Compound" |
| 52 | Mivida Parks | 30.003, 31.595 | unchanged | approximate | no Google place whose name contains ours |
| 53 | Fifth Square Boulevard | 30.027, 31.582 | unchanged | approximate | no Google place whose name contains ours |
| 54 | Layan Residence | 30.01, 31.655 | 30.03291, 31.5492 | replace | matches "Layan Residence" |
| 55 | Jayd | 30.045, 31.665 | unchanged | approximate | Google place "JAYD Residence" is 14.2 km away, too far to trust without a manual check |
| 56 | Madinaty District 1 | 30.108, 31.62 | unchanged | approximate | no Google place whose name contains ours |
| 57 | Madinaty District 3 | 30.098, 31.63 | unchanged | approximate | no Google place whose name contains ours |
| 58 | Madinaty District 7 | 30.09, 31.64 | unchanged | approximate | no Google place whose name contains ours |
| 59 | Madinaty District 8 | 30.102, 31.648 | unchanged | approximate | no Google place whose name contains ours |
| 60 | Madinaty Executive Villas | 30.115, 31.635 | unchanged | approximate | no Google place whose name contains ours |
| 61 | Madinaty Lake Park | 30.088, 31.655 | unchanged | approximate | no Google place whose name contains ours |
| 62 | Cairo Plaza | 30.129, 31.312 | unchanged | approximate | Google place "Cairo Plaza Consultant" is 14.88 km away, too far to trust without a manual check |

## Second pass, 2026-12-16

Method: every one of the 62 compounds was looked up again on Google Maps, twice (once as
`<compound> Egypt`, once as `<compound> <zone> Egypt`), and the distance between our stored point
and Google's place was measured. A lookup that landed on a shop, an office, a street or a
different building was treated as no answer, not as a correction.

The nine compounds the 2026-12-04 pass left as `approximate` because the jump was 4.9 to 17.6 km
were resolved this time: each was found as a named place, and the stored point is now Google's own.

| compound | before | after (Google) | was off by |
|---|---|---|---|
| Swan Lake Residence | 30.045, 31.635 | 30.057954, 31.442615 | 16.8 km |
| Stone Residence | 30.028, 31.557 | 29.978769, 31.383504 | 17.6 km |
| The Waterway | 30.028, 31.612 | 30.041309, 31.477102 | 13.1 km |
| Taj City | 30.065, 31.531 | 30.068367, 31.406569 | 12.0 km |
| Hyde Park Phase 2 | 30.012, 31.652 | 29.973913, 31.544969 | 11.1 km |
| Al Burouj | 30.155, 31.63 | 30.204487, 31.672363 | 6.8 km |
| Cairo Festival City | 30.016, 31.469 | 30.032864, 31.410012 | 6.0 km |
| Mivida Parks | 30.003, 31.595 | 30.009763, 31.537328 | 5.6 km |
| Fifth Square Boulevard | 30.027, 31.582 | 30.048339, 31.537020 | 4.9 km |

Hyde Park Phase 2 and Fifth Square Boulevard now sit on Hyde Park's and Fifth Square's own points:
Google has no separate pin for either phase, and a second invented pin would be worse than an
overlap.

Still `approximate`, unchanged, and listed in `GOOGLE_UNVERIFIED_COMPOUNDS`
(`apps/sierra-estates-realty/lib/site/map-verified.ts`) so no surface can present them as checked:
The Brooks, Cairo Plaza, Al Andalus, Village Gardens Katameya, Azad & Azad Views, Aeon, Jayd,
Al Narges, North 90th, Al Banafsaj, Madinaty District 1. Google returned a developer's office, a
bank, a lighting shop, a mall, a street or a different building for each.

District and city labels (El Shorouk City, Madinaty, Al Rehab, Madinaty District 3, Madinaty Lake
Park, El Shorouk Springs, Dar Misr El Shorouk, South Academy) are area centres, 1.4 to 3.8 km from
Google's centre of the same name, and were left alone. Villette (1.0 km) and Uptown Cairo (1.4 km)
are inside large compounds and were left alone too.
