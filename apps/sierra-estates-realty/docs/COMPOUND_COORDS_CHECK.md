# Compound coordinates check

Checked on 16 Dec 2026. Every compound in `lib/site/data.ts` (`HZDATA.compounds`) was looked up
on Google Maps, one query per compound, and the distance between our stored point and Google's
place was measured.

Method: `https://maps.google.com/maps?q=<compound> Egypt&output=embed` and a second pass with the
compound's zone (`<compound> <zone> Egypt`). The resolved place name and category came back with the
coordinates, so a lookup that landed on a shop, an office or a street could be told apart from one
that landed on the compound. Distances are great-circle.

Result: 18 pins within 250 m of Google's place, 15 between 250 m and 1 km, 29 further away.
Nine of those were wrong and were corrected in this change. Eleven could not be verified because
Google returned something other than the compound; their stored point is unchanged and they are
listed in `GOOGLE_UNVERIFIED_COMPOUNDS` in `lib/site/map-verified.ts`.

## Corrected pins

| Compound | Before | After (Google) | Was off by |
| --- | --- | --- | --- |
| Swan Lake Residence | 30.045, 31.635 | 30.057954, 31.442615 | 16.8 km |
| Stone Residence | 30.028, 31.557 | 29.978769, 31.383504 | 17.6 km |
| The Waterway | 30.028, 31.612 | 30.041309, 31.477102 | 13.1 km |
| Taj City | 30.065, 31.531 | 30.068367, 31.406569 | 12.0 km |
| Hyde Park Phase 2 | 30.012, 31.652 | 29.973913, 31.544969 | 11.1 km |
| Al Burouj | 30.155, 31.63 | 30.204487, 31.672363 | 6.8 km |
| Cairo Festival City | 30.016, 31.469 | 30.032864, 31.410012 | 6.0 km |
| Mivida Parks | 30.003, 31.595 | 30.009763, 31.537328 | 5.6 km |
| Fifth Square Boulevard | 30.027, 31.582 | 30.048339, 31.53702 | 4.9 km |

Hyde Park Phase 2 and Fifth Square Boulevard now sit on the same point as Hyde Park and Fifth
Square: Google has no separate pin for either phase, so both were moved onto the parent compound
rather than invented. Worth a human look before those two are used as distinct pins.

## Could not verify (point left as it was)

| Compound | Stored point | Google returned | Distance |
| --- | --- | --- | --- |
| The Brooks | 30.07, 31.57 | real_estate_developer (real_estate_developer) | 21.2 km |
| Cairo Plaza | 30.129, 31.312 | bank (bank) | 11.1 km |
| Al Andalus | 29.97337, 31.51435 | Al Andalus, Villa 255 N Teseen, New Cairo 1, Cairo Governorate 4731301, Egypt (lighting_store) | 9.6 km |
| Village Gardens Katameya | 29.988, 31.484 | Village Gardens Katameya Mall, Village Gardens Katameya, Second New Cairo, Cairo Governorate 4761202, Egypt (shopping_center) | 8.6 km |
| Azad & Azad Views | 30.078, 31.558 | condominium_complex (condominium_complex) | 8.6 km |
| Aeon | 30.03, 31.58 | shopping_center (shopping_center) | 6.3 km |
| Jayd | 30.045, 31.665 | housing_development (housing_development) | 4.9 km |
| Al Narges | 30.052, 31.47 | Al Narges, Industrial Area, New Cairo 1, Cairo Governorate, Egypt (unknown) | 4.7 km |
| North 90th | 30.03, 31.47 | N 90th Street - Service Ln, New Cairo 1, Cairo Governorate, Egypt (route) | 4.4 km |
| Al Banafsaj | 30.045, 31.485 | 3F4C+JPR Al Banafsaj 5, Villa 53, New Cairo 1, Cairo Governorate 4735431, Egypt (apartment_building) | 1.8 km |
| Madinaty District 1 | 30.108, 31.62 | Madinaty, Second New Cairo, Cairo Governorate, Egypt (neighborhood) | 2.0 km |

## Everything else

| Compound | Stored point | Google | Distance | Verdict |
| --- | --- | --- | --- | --- |
| El Shorouk City | 30.128, 31.62 | 30.161783, 31.6243444 | 3780 m | area label |
| El Shorouk Springs | 30.135, 31.615 | 30.1190455, 31.6451593 | 3400 m | area label |
| Dar Misr El Shorouk | 30.132, 31.635 | 30.1612896, 31.640102 | 3294 m | area label |
| South Academy | 30.005, 31.44 | 30.0235027, 31.4138532 | 3251 m | area label |
| Madinaty | 30.101, 31.664 | 30.0956019, 31.6349305 | 2860 m | area label |
| Al Rehab | 30.058, 31.514 | 30.064626, 31.4881751 | 2592 m | area label |
| Madinaty Lake Park | 30.088, 31.655 | 30.0942893, 31.6333666 | 2196 m | area label |
| Madinaty District 3 | 30.098, 31.63 | 30.0908695, 31.6421834 | 1415 m | area label |
| Villette | 30.01728, 31.549 | 30.0263196, 31.5487335 | 1005 m | area label |
| Uptown Cairo | 30.02638, 31.29015 | 30.0242677, 31.2998279 | 961 m | near |
| Madinaty Executive Villas | 30.115, 31.635 | 30.109042, 31.6278037 | 958 m | near |
| Galleria Moon Valley | 30.02, 31.55 | 30.0201867, 31.5407221 | 894 m | near |
| Madinaty District 7 | 30.09, 31.64 | 30.0956019, 31.6349305 | 791 m | near |
| Lake View Residence | 30.022, 31.532 | 30.0264195, 31.5379819 | 757 m | near |
| Madinaty District 8 | 30.102, 31.648 | 30.1039978, 31.6552149 | 729 m | near |
| The Crest | 29.96096, 31.54187 | 29.96543, 31.5460852 | 642 m | near |
| Bloomfields | 30.06953, 31.64722 | 30.0713258, 31.6526711 | 561 m | near |
| Taj Sultan | 30.06311, 31.40491 | 30.0591902, 31.408573 | 561 m | near |
| STEI8HT | 30.08043, 31.48095 | 30.0842395, 31.480758 | 424 m | near |
| Gardenia City | 30.062, 31.39307 | 30.0613384, 31.3972117 | 405 m | near |
| The Square | 29.99743, 31.55303 | 29.9999255, 31.5555809 | 371 m | near |
| Katameya Heights | 29.99554, 31.40553 | 29.9929435, 31.4077226 | 358 m | near |
| Zed East | 29.98631, 31.56494 | 29.9835381, 31.5630881 | 356 m | near |
| Palm Hills New Cairo | 30.0536, 31.59396 | 30.0548185, 31.5916402 | 261 m | near |
| Katameya Dunes | 30.00519, 31.51603 | 30.004072, 31.5146266 | 184 m | exact |
| 90 Avenue | 30.02472, 31.49183 | 30.0234229, 31.4911297 | 159 m | exact |
| Mountain View iCity | 30.07333, 31.60084 | 30.0733325, 31.6008445 | 1 m | exact |
| El Patio 7 | 29.99943, 31.50372 | 29.9994276, 31.5037247 | 1 m | exact |
| Azzar New Cairo | 30.02996, 31.52988 | 30.0299565, 31.5298837 | 1 m | exact |
| District 5 | 29.95633, 31.45057 | 29.9563286, 31.450565 | 1 m | exact |
| Mountain View Executive | 29.9901, 31.51039 | 29.9901046, 31.5103916 | 1 m | exact |
| Mivida | 30.00559, 31.53618 | 30.005592, 31.5361771 | 0 m | exact |
| Hyde Park | 29.97391, 31.54497 | 29.973913, 31.5449694 | 0 m | exact |
| Eastown | 30.01491, 31.51461 | 30.0149086, 31.5146138 | 0 m | exact |
| Fifth Square | 30.04834, 31.53702 | 30.048339, 31.53702 | 0 m | exact |
| El Patio Oro | 30.02332, 31.59167 | 30.0233215, 31.591666 | 0 m | exact |
| Katameya Gardens | 29.99424, 31.50916 | 29.9942411, 31.5091649 | 0 m | exact |
| Sarai | 30.0937, 31.70614 | 30.0936967, 31.706142 | 0 m | exact |
| La Mirada | 30.07073, 31.65552 | 30.0707336, 31.6555173 | 0 m | exact |
| El Patio 5 East | 30.15227, 31.6319 | 30.1522735, 31.6318994 | 0 m | exact |
| Green Square | 30.04782, 31.63533 | 30.0478242, 31.6353317 | 0 m | exact |
| Layan Residence | 30.03291, 31.5492 | 30.0329062, 31.5492009 | 0 m | exact |

Area labels (El Shorouk City, Madinaty, Al Rehab, Madinaty District 3, Madinaty Lake Park, El Shorouk
Springs, Dar Misr El Shorouk, South Academy) are district or city centres, so a 1.4 to 3.8 km offset
is expected and they were left alone. Villette (1.0 km) and Uptown Cairo (1.4 km) are large
compounds, so those are inside the development and were left alone too.
