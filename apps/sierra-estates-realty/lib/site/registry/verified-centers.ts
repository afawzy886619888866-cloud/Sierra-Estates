// Place-record centers checked against the named sources. Not unit addresses or boundaries.
const centers = [
  {
    "aliases": [
      "mivida",
      "mevida",
      "ميفيدا"
    ],
    "name": "Emaar Mivida",
    "lat": 30.0075005,
    "lng": 31.53985479999999,
    "sourceUrl": "https://www.google.com/maps/search/?api=1&query=Emaar+Mivida&query_place_id=ChIJWVyn9YkhWBQRwtUEmuUZxoY",
    "checkedAt": "2026-11-25"
  },
  {
    "aliases": [
      "fifth square",
      "5th square",
      "fifth square al marasem",
      "5th square al marasem",
      "المراسم",
      "فيفث سكوير"
    ],
    "name": "Fifth Square - Al Marasem",
    "lat": 30.048339,
    "lng": 31.53702,
    "sourceUrl": "https://www.google.com/maps/search/?api=1&query=Fifth+Square+-+Al+Marasem&query_place_id=ChIJI_RMpUwfWBQRNM22DuD2fT0",
    "checkedAt": "2026-11-25"
  },
  {
    "aliases": [
      "hyde park",
      "hyde park new cairo",
      "هايد بارك"
    ],
    "name": "Hyde Park - New Cairo",
    "lat": 29.9725265,
    "lng": 31.5470964,
    "sourceUrl": "https://www.google.com/maps/search/?api=1&query=Hyde+Park+-+New+Cairo&query_place_id=ChIJ-4YYzGQhWBQR_YFzr8_gh50",
    "checkedAt": "2026-11-25"
  },
  {
    "aliases": [
      "villette",
      "villette sodic",
      "فيلت",
      "فيليت"
    ],
    "name": "Villette - SODIC",
    "lat": 30.0256643,
    "lng": 31.5479959,
    "sourceUrl": "https://www.google.com/maps/search/?api=1&query=Villette+-+SODIC&query_place_id=ChIJo8AYY24hWBQRBACwhzUOiiA",
    "checkedAt": "2026-11-25"
  },
  {
    "aliases": [
      "eastown",
      "east town",
      "eastown sodic",
      "ايست تاون"
    ],
    "name": "Eastown - SODIC",
    "lat": 30.0149086,
    "lng": 31.5146138,
    "sourceUrl": "https://www.google.com/maps/search/?api=1&query=Eastown+-+SODIC&query_place_id=ChIJX1UUwqYjWBQRPbk_rlHaPZk",
    "checkedAt": "2026-11-25"
  },
  {
    "aliases": [
      "lake view residence",
      "lakeview residence",
      "ليك فيو ريزيدنس"
    ],
    "name": "Lake View Residence - New Cairo",
    "lat": 30.0254537,
    "lng": 31.53993819999999,
    "sourceUrl": "https://www.google.com/maps/search/?api=1&query=Lake+View+Residence+-+New+Cairo&query_place_id=ChIJWfh-Rh0iWBQRhcjTCgzizQs",
    "checkedAt": "2026-11-25"
  }
];
const normalize=(s:string)=>s.toLowerCase().replace(/[()،,.-]/g," ").replace(/\s+/g," ").trim();
export function sourceBackedCenter(name:string){const key=normalize(name);return centers.find(c=>c.aliases.some(a=>normalize(a)===key));}
