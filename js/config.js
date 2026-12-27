// Konfiguracja domyślna. Wszystko, co użytkownik zmienia, ląduje w localStorage (store.js).
export const APP_VERSION = '2.2.0';

// Minima. warn = WARUNKOWO, nogo = NIELOTNE.
export const DEFAULT_THRESHOLDS = {
  windWarn: 8, windNogo: 12,          // m/s, średni wiatr na wysokości lotu (maks. w profilu 0..H)
  gustWarn: 10, gustNogo: 15,         // m/s, porywy na wysokości lotu
  precipWarn: 0.1, precipNogo: 0.5,   // mm/h
  precipProbWarn: 60,                 // %
  tempMinNogo: -10, tempMinWarn: 0,   // °C
  tempMaxWarn: 35, tempMaxNogo: 40,   // °C
  spreadWarn: 3,                      // °C, T - Td, od której jest kondensacja (sama w sobie tylko WARUNKOWO)
  icingTemp: 0,                       // °C, kondensacja przy tej temp. i niższej = ryzyko oblodzenia (NIELOTNE)
  humWarn: 90, humNogo: 97,           // %
  visWarn: 3000, visNogo: 1000,       // m (VLOS)
  nightIsWarn: false                  // czy noc obniża ocenę do WARUNKOWO
};

export const DEFAULT_SETTINGS = {
  altitude: 60,               // m AGL, planowana maks. wysokość lotu
  repo: 'mtu1248/pogoda',     // repo z gałęzią `data` (zbieracz GitHub Actions)
  thresholds: { ...DEFAULT_THRESHOLDS }
};

// Huby startowe (środek obiektu, do doprecyzowania przez Mario). Edytowalne w aplikacji.
export const DEFAULT_HUBS = [
  { id: 'warta',   name: 'Cementownia Warta (Pajęczno)', lat: 51.1105, lon: 18.8625 },
  { id: 'debina',  name: 'Aquanet Dębina (Poznań)',      lat: 52.3720, lon: 16.9300 },
  { id: 'piotrkow',name: 'Piotrków Trybunalski',         lat: 51.4050, lon: 19.7030 }
];

// Lotniska z METAR (współrzędne przybliżone).
export const AIRPORTS = [
  ['EPWA','Warszawa Chopin',52.166,20.967],['EPMO','Modlin',52.451,20.652],
  ['EPLL','Łódź',51.722,19.398],['EPPO','Poznań Ławica',52.421,16.826],
  ['EPKS','Poznań Krzesiny',52.332,16.966],['EPLK','Łask',51.552,19.179],
  ['EPPW','Powidz',52.379,17.854],['EPKT','Katowice',50.474,19.080],
  ['EPKK','Kraków',50.078,19.785],['EPWR','Wrocław',51.103,16.886],
  ['EPRA','Radom',51.389,21.213],['EPDE','Dęblin',51.552,21.894],
  ['EPBY','Bydgoszcz',53.097,17.978],['EPGD','Gdańsk',54.378,18.466],
  ['EPSC','Szczecin',53.585,14.902],['EPZG','Zielona Góra',52.139,15.799],
  ['EPLB','Lublin',51.240,22.714],['EPRZ','Rzeszów',50.110,22.019],
  ['EPSY','Olsztyn-Mazury',53.482,20.938],['EPMI','Mirosławiec',53.395,16.083]
].map(([icao, name, lat, lon]) => ({ icao, name, lat, lon }));

// Stacja lotniska Piotrków (Aviomet MetNet) – odczyt przez zbieracz, pokazywana do maxKm od miejsca lotu.
export const EPPT = { icao: 'EPPT', name: 'Lotnisko Piotrków', lat: 51.383, lon: 19.688, maxKm: 50 };

// Stacje synoptyczne IMGW (id_stacji z API synop; współrzędne przybliżone – tylko do wyboru najbliższej).
export const IMGW_SYNOP = [
  [12330,'Poznań',52.417,16.834],[12465,'Łódź',51.722,19.398],[12500,'Wieluń',51.210,18.557],
  [12469,'Sulejów',51.353,19.865],[12435,'Kalisz',51.781,18.081],[12415,'Legnica',51.193,16.208],
  [12424,'Wrocław',51.104,16.900],[12520,'Racibórz',50.060,18.191],[12560,'Katowice',50.241,19.033],
  [12566,'Kraków',50.078,19.785],[12550,'Częstochowa',50.812,19.092],[12375,'Warszawa',52.163,20.961],
  [12399,'Siedlce',52.181,22.249],[12497,'Lublin',51.217,22.393],[12570,'Tarnów',50.030,20.984],
  [12580,'Rzeszów',50.111,22.042],[12585,'Kielce',50.811,20.692],[12345,'Koło',52.200,18.661],
  [12360,'Płock',52.588,19.725],[12250,'Toruń',53.042,18.595],[12240,'Chojnice',53.715,17.533],
  [12295,'Białystok',53.107,23.162],[12272,'Olsztyn',53.772,20.419],[12155,'Gdańsk',54.383,18.467],
  [12205,'Szczecin',53.395,14.622],[12300,'Gorzów Wlkp.',52.741,15.277],[12400,'Zielona Góra',51.930,15.530],
  [12310,'Słubice',52.350,14.600],[12455,'Kłodzko',50.436,16.613],[12530,'Opole',50.627,17.968],
  [12385,'Kozienice',51.564,21.540]
].map(([id, name, lat, lon]) => ({ id, name, lat, lon }));

export const IMGW_ATTRIBUTION = 'Źródłem pochodzenia danych jest IMGW-PIB';

// Zmienne godzinowe z Open-Meteo.
export const OM_HOURLY = [
  'temperature_2m','relative_humidity_2m','dew_point_2m','precipitation','precipitation_probability',
  'weather_code','visibility','cloud_cover','cloud_cover_low',
  'wind_speed_10m','wind_speed_80m','wind_speed_120m',
  'wind_direction_10m','wind_direction_80m','wind_direction_120m','wind_gusts_10m','is_day'
];
