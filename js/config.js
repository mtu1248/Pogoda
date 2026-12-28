// Konfiguracja domyślna. Wszystko, co użytkownik zmienia, ląduje w localStorage (store.js).
export const APP_VERSION = '2.11.0';

// Minima. warn = WARUNKOWO, nogo = NIELOTNE.
export const DEFAULT_THRESHOLDS = {
  windWarn: 8, windNogo: 12,          // m/s, średni wiatr na wysokości lotu (maks. w profilu 0..H)
  gustWarn: 10, gustNogo: 15,         // m/s, porywy na wysokości lotu
  gustOn: true,                       // false = porywy nie wchodzą do oceny, liczy się tylko wiatr stały
  precipWarn: 0.1, precipNogo: 0.5,   // mm/h
  precipProbWarn: 60,                 // %
  tempMinNogo: -10, tempMinWarn: 0,   // °C
  tempMaxWarn: 35, tempMaxNogo: 40,   // °C
  spreadWarn: 3,                      // °C, T - Td, od której jest kondensacja (sama w sobie tylko WARUNKOWO)
  icingTemp: 0,                       // °C, kondensacja przy tej temp. i niższej = ryzyko oblodzenia (NIELOTNE)
  humWarn: 90, humNogo: 97,           // %
  humOn: true,                        // false = wilgotność i kondensacja ograniczają tylko przy temp. ≤ icingTemp (oblodzenie)
  visWarn: 3000, visNogo: 1000,       // m (VLOS)
  nightIsWarn: false                  // czy noc obniża ocenę do WARUNKOWO
};

// Model oceny do przełączania w aplikacji. Dane obu są zawsze pobierane i zapisywane, różni się tylko ocena.
export const RATING_MODELS = { old: 'Poprzedni', icing: 'Z oblodzeniem IMGW' };

export const DEFAULT_SETTINGS = {
  rating: 'icing',            // model oceny (RATING_MODELS), wybór tej przeglądarki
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

// Własne minima obiektów na start (Mario, 2026-12-28): loty także przy 100% wilgotności, jeśli nie grozi oblodzenie.
// Obowiązują, dopóki ktoś nie zapisze minimów tego obiektu w aplikacji (pole `min` w hubs.json).
export const DEFAULT_HUB_MINIMA = { warta: { humOn: false }, piotrkow: { humOn: false } };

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

// Stacje synoptyczne IMGW: numery i nazwy z API synop, współrzędne z telemetrii IMGW (6 południowych przybliżone).
// Bez stacji wysokogórskich i platformy. Numeru nie wpisywać z pamięci – porównać z API.
export const IMGW_SYNOP = [
  [12295,'Białystok',53.107,23.162],
  [12600,'Bielsko Biała',49.807,19.001],
  [12235,'Chojnice',53.715,17.532],
  [12550,'Częstochowa',50.812,19.092],
  [12160,'Elbląg',54.223,19.544],
  [12155,'Gdańsk',54.334,18.934],
  [12300,'Gorzów',52.741,15.277],
  [12135,'Hel',54.604,18.812],
  [12500,'Jelenia Góra',50.9,15.789],
  [12435,'Kalisz',51.781,18.081],
  [12560,'Katowice',50.241,19.033],
  [12185,'Kętrzyn',54.067,21.367],
  [12570,'Kielce',50.811,20.692],
  [12520,'Kłodzko',50.437,16.614],
  [12345,'Koło',52.362,18.706],
  [12100,'Kołobrzeg',54.158,15.389],
  [12105,'Koszalin',54.204,16.155],
  [12488,'Kozienice',51.565,21.544],
  [12566,'Kraków',50.078,19.795],
  [12670,'Krosno',49.707,21.769],
  [12415,'Legnica',51.193,16.208],
  [12690,'Lesko',49.466,22.342],
  [12418,'Leszno',51.836,16.535],
  [12125,'Lębork',54.553,17.757],
  [12495,'Lublin',51.217,22.393],
  [12120,'Łeba',54.754,17.535],
  [12465,'Łódź',51.718,19.387],
  [12280,'Mikołajki',53.789,21.59],
  [12270,'Mława',53.104,20.361],
  [12660,'Nowy Sącz',49.627,20.689],
  [12272,'Olsztyn',53.769,20.421],
  [12530,'Opole',50.627,17.969],
  [12285,'Ostrołęka',53.066,21.534],
  [12230,'Piła',53.131,16.747],
  [12360,'Płock',52.588,19.726],
  [12330,'Poznań',52.417,16.835],
  [12695,'Przemyśl',49.804,22.772],
  [12540,'Racibórz',50.061,18.191],
  [12210,'Resko',53.764,15.393],
  [12580,'Rzeszów',50.111,22.042],
  [12585,'Sandomierz',50.697,21.716],
  [12385,'Siedlce',52.181,22.245],
  [12310,'Słubice',52.349,14.62],
  [12469,'Sulejów',51.353,19.866],
  [12195,'Suwałki',54.131,22.949],
  [12205,'Szczecin',53.395,14.623],
  [12215,'Szczecinek',53.718,16.747],
  [12200,'Świnoujście',53.923,14.242],
  [12575,'Tarnów',50.026,20.942],
  [12399,'Terespol',52.079,23.622],
  [12250,'Toruń',53.042,18.596],
  [12115,'Ustka',54.588,16.854],
  [12375,'Warszawa',52.163,20.961],
  [12455,'Wieluń',51.21,18.557],
  [12497,'Włodawa',51.553,23.529],
  [12424,'Wrocław',51.103,16.9],
  [12625,'Zakopane',49.294,19.96],
  [12595,'Zamość',50.698,23.206],
  [12400,'Zielona Góra',51.93,15.525]
].map(([id, name, lat, lon]) => ({ id, name, lat, lon }));

export const IMGW_ATTRIBUTION = 'Źródłem pochodzenia danych jest IMGW-PIB';

// Zmienne godzinowe z Open-Meteo.
export const OM_HOURLY = [
  'temperature_2m','relative_humidity_2m','dew_point_2m','precipitation','precipitation_probability',
  'weather_code','visibility','cloud_cover','cloud_cover_low',
  'wind_speed_10m','wind_speed_80m','wind_speed_120m',
  'wind_direction_10m','wind_direction_80m','wind_direction_120m','wind_gusts_10m','is_day'
];
