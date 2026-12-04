# Compound coordinate check against Google Maps

Checked 2026-12-04 with Google Places text search biased to New Cairo. Our coordinates are the `c` field of HZDATA.compounds (lib/site/data.ts). Distance is great-circle km between our point and Google's place point. `MISMATCH` = Google place name matches ours and the points are more than 1.5 km apart. `name match unsure` = Google returned a differently named place, so the distance proves nothing; verify by hand.

| id | compound | ours | Google place | Google point | km | status |
|---|---|---|---|---|---|---|
| 1 | Katameya Heights | 29.99, 31.48 | Katameya Heights Clubhouse | 29.99554, 31.40553 | 7.2 | MISMATCH |
| 2 | Katameya Dunes | 29.985, 31.492 | Katameya Dunes Compound | 30.00519, 31.51603 | 3.22 | MISMATCH |
| 3 | Swan Lake Residence | 30.045, 31.635 | Swan Lake Residences | 30.07468, 31.46369 | 16.81 | MISMATCH |
| 4 | Mivida | 30.007, 31.589 | Emaar Mivida Compound | 30.00559, 31.53618 | 5.09 | MISMATCH |
| 5 | Cairo Festival City | 30.016, 31.469 | Festival Living Apartments | 30.03406, 31.40619 | 6.37 | MISMATCH |
| 6 | Hyde Park | 30.008, 31.645 | Hyde Park - New Cairo | 29.97391, 31.54497 | 10.35 | MISMATCH |
| 7 | Taj City | 30.065, 31.531 | Compound Taj Sultan | 30.06311, 31.40491 | 12.14 | MISMATCH |
| 8 | Eastown | 30.018, 31.587 | Eastown - SODIC | 30.01491, 31.51461 | 6.98 | MISMATCH |
| 9 | Mountain View iCity | 30.014, 31.618 | Mountain View iCity New Cairo - ماونتن فيو اي سيتي التجمع الخامس | 30.07333, 31.60084 | 6.8 | MISMATCH |
| 10 | Zed East | 30.095, 31.61 | ZED East | 29.98631, 31.56494 | 12.84 | MISMATCH |
| 11 | Palm Hills New Cairo | 30.002, 31.608 | Palm Hills New Cairo compound - Gate 2 | 30.05837, 31.60205 | 6.29 | MISMATCH |
| 12 | The Waterway | 30.028, 31.612 | The Waterway Residential | 30.04131, 31.47710 | 13.07 | MISMATCH |
| 13 | Lake View Residence | 30.022, 31.532 | Lake View Residence - New Cairo | 30.02545, 31.53994 | 0.86 | OK (<1.5 km) |
| 14 | Fifth Square | 30.025, 31.578 | Fifth Square - Al Marasem | 30.04834, 31.53702 | 4.72 | MISMATCH |
| 15 | Villette | 30.053, 31.598 | Villette - SODIC | 30.01728, 31.54900 | 6.17 | MISMATCH |
| 16 | Stone Residence | 30.028, 31.557 | Stone Residence | 29.97877, 31.38350 | 17.58 | MISMATCH |
| 17 | The Square | 30.033, 31.542 | The Square Compound | 29.99743, 31.55303 | 4.1 | MISMATCH |
| 18 | El Patio Oro | 30.029, 31.56 | El Patio Oro By La Vista Developments | 30.02332, 31.59167 | 3.11 | MISMATCH |
| 19 | El Patio 7 | 30.035, 31.565 | El Patio 7 | 29.99943, 31.50372 | 7.1 | MISMATCH |
| 20 | Katameya Gardens | 29.992, 31.488 | Katameya Gardens | 29.99424, 31.50916 | 2.05 | MISMATCH |
| 21 | Village Gardens Katameya | 29.988, 31.484 | Village Gardens Katameya Mall | 30.03978, 31.54992 | 8.57 | MISMATCH |
| 22 | Galleria Moon Valley | 30.02, 31.55 | Galleria Moon Valley compund | 30.02251, 31.53824 | 1.17 | OK (<1.5 km) |
| 23 | 90 Avenue | 30.028, 31.572 | 90 Avenue Compound | 30.02336, 31.49085 | 7.83 | MISMATCH |
| 24 | Azzar New Cairo | 30.022, 31.568 | AZZAR New Cairo - Reedy | 30.02996, 31.52988 | 3.77 | MISMATCH |
| 25 | District 5 | 30.012, 31.5 | District5 - Marakez | 29.95633, 31.45057 | 7.81 | name match unsure |
| 26 | The Brooks | 30.07, 31.57 | The BROOKS Compound New Cairo - كمبوند ذا برووكس التجمع الخامس | 29.98058, 31.37499 | 21.24 | MISMATCH |
| 27 | STEI8HT | 30.075, 31.575 | Stei8ht. Compound New cairo | 30.08043, 31.48095 | 9.07 | MISMATCH |
| 28 | The Crest | 30.068, 31.562 | The Crest (IL Cazar) | 29.96096, 31.54187 | 12.06 | MISMATCH |
| 29 | Azad & Azad Views | 30.078, 31.558 | Azad Compound | 30.01404, 31.50854 | 8.56 | MISMATCH |
| 30 | Sarai | 30.005, 31.66 | Sarai Compound | 30.09370, 31.70614 | 10.82 | MISMATCH |
| 31 | Bloomfields | 30.06, 31.67 | Bloomfields | 30.06953, 31.64722 | 2.44 | MISMATCH |
| 32 | Taj Sultan | 30.062, 31.535 | Compound Taj Sultan | 30.06311, 31.40491 | 12.52 | MISMATCH |
| 33 | La Mirada | 30.058, 31.685 | La Mirada | 30.00115, 31.50696 | 18.27 | MISMATCH |
| 34 | Aeon | 30.03, 31.58 | Aeon compound and towers | 30.00508, 30.96995 | 58.8 | MISMATCH |
| 35 | Mountain View Executive | 30.018, 31.61 | Mountain View Executive Residence Katameya | 29.99010, 31.51039 | 10.08 | MISMATCH |
| 36 | Hyde Park Phase 2 | 30.012, 31.652 | Hyde Park - New Cairo | 29.97391, 31.54497 | 11.14 | MISMATCH |
| 37 | Madinaty | 30.101, 31.664 | Madinaty - B3 | 30.09087, 31.64218 | 2.38 | MISMATCH |
| 38 | Al Rehab | 30.058, 31.514 | Al Rehab Group 103 | 30.06947, 31.48875 | 2.74 | MISMATCH |
| 39 | Uptown Cairo | 30.011, 31.297 | Emaar Uptown Cairo | 30.02638, 31.29015 | 1.83 | MISMATCH |
| 40 | Al Narges | 30.052, 31.47 | El Narges Compound | 29.91464, 31.64815 | 22.97 | MISMATCH |
| 41 | Al Banafsaj | 30.045, 31.485 | Mostakbal City Egypt | 30.04956, 31.61402 | 12.43 | name match unsure |
| 42 | Al Andalus | 30.052, 31.49 | Al Andalus compound | 29.97337, 31.51435 | 9.05 | MISMATCH |
| 43 | South Academy | 30.005, 31.44 | Home | 30.02506, 31.41795 | 3.08 | name match unsure |
| 44 | North 90th | 30.03, 31.47 | Fifth Square Compound - Al Marasem | 30.04781, 31.53730 | 6.77 | name match unsure |
| 45 | Gardenia City | 30.082, 31.412 | Gardenia City | 30.06200, 31.39307 | 2.87 | MISMATCH |
| 46 | El Shorouk City | 30.128, 31.62 | Sherouk 2000 | 30.13651, 31.60555 | 1.68 | name match unsure |
| 47 | El Shorouk Springs | 30.135, 31.615 | Springs - Hassan Allam | 30.11905, 31.64516 | 3.4 | MISMATCH |
| 48 | Al Burouj | 30.155, 31.63 | Alburouj Compound - CGP | 30.19676, 31.66101 | 5.52 | name match unsure |
| 49 | El Patio 5 East | 30.14, 31.6 | El Patio 5 | 30.15143, 31.62716 | 2.9 | MISMATCH |
| 50 | Dar Misr El Shorouk | 30.132, 31.635 | كمبوند دار مصر الشروق- المرحلة الثانية | 30.16129, 31.64010 | 3.29 | name match unsure |
| 51 | Green Square | 30.148, 31.61 | Green Square El-Mostakbal Compound | 30.04782, 31.63533 | 11.4 | MISMATCH |
| 52 | Mivida Parks | 30.003, 31.595 | Mivida Central Park | 30.00976, 31.53733 | 5.6 | MISMATCH |
| 53 | Fifth Square Boulevard | 30.027, 31.582 | Fifth Square - Al Marasem | 30.04834, 31.53702 | 4.94 | MISMATCH |
| 54 | Layan Residence | 30.01, 31.655 | Layan Residence | 30.03291, 31.54920 | 10.5 | MISMATCH |
| 55 | Jayd | 30.045, 31.665 | JAYD Residence | 30.06423, 31.51911 | 14.2 | MISMATCH |
| 56 | Madinaty District 1 | 30.108, 31.62 | Madinaty - B1 | 30.10138, 31.63873 | 1.95 | MISMATCH |
| 57 | Madinaty District 3 | 30.098, 31.63 | Madinaty - B3 | 30.09087, 31.64218 | 1.42 | OK (<1.5 km) |
| 58 | Madinaty District 7 | 30.09, 31.64 | El Patio 7 | 29.99943, 31.50372 | 16.54 | MISMATCH |
| 59 | Madinaty District 8 | 30.102, 31.648 | Madinaty B8 Group 83 | 30.10400, 31.65521 | 0.73 | OK (<1.5 km) |
| 60 | Madinaty Executive Villas | 30.115, 31.635 | Resale Madinaty & New Cairo Apartments and Villas | 30.10904, 31.62780 | 0.96 | OK (<1.5 km) |
| 61 | Madinaty Lake Park | 30.088, 31.655 | Privado Lakeview compound in Madinaty new cairo | 30.09031, 31.66452 | 0.95 | OK (<1.5 km) |
| 62 | Cairo Plaza | 30.129, 31.312 | Cairo Plaza Consultant | 30.04582, 31.43312 | 14.88 | MISMATCH |
