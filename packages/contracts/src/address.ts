import type { City } from './index.ts';

/**
 * Compares a typed address with the delivery city, without a map service: addresses are private and stay here.
 * It recognises PIN codes, states, large cities, districts and well-known localities. An address that names
 * none of them cannot be judged and is accepted.
 */
export interface Point { lat: number; lng: number }
const rad = (deg: number) => (deg * Math.PI) / 180;
/** Haversine distance. */
export function distanceKm(a: Point, b: Point): number {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h))));
}
export const MAX_KM_FROM_CENTRE = 60;

const list = (names: string) => names.split(',').map((n) => n.trim());
const AREAS: Record<City, { state: string; pins: RegExp; names: string[]; localities: string[] }> = {
  Hyderabad: {
    state: 'telangana', pins: /^50[012]/, names: list('hyderabad, secunderabad, cyberabad, rangareddy, ranga reddy, medchal'),
    localities: list('gachibowli, madhapur, kukatpally, banjara hills, jubilee hills, hitech city, hitec city, kondapur, miyapur, ameerpet, begumpet, dilsukhnagar, lb nagar, mehdipatnam, charminar, tolichowki, manikonda, nallagandla, lingampally, shamshabad, himayatnagar, somajiguda, kompally, malkajgiri, tarnaka, nampally, attapur'),
  },
  Mumbai: {
    state: 'maharashtra', pins: /^(40[01]|4102|421)/, names: list('mumbai, bombay, navi mumbai, thane'),
    localities: list('andheri, bandra, juhu, dadar, powai, borivali, kandivali, malad, goregaon, ghatkopar, kurla, chembur, worli, colaba, vile parle, santacruz, mulund, vikhroli, bhandup, vashi, kharghar, panvel, nariman point, lower parel, dharavi, mira road, vasai, virar, dombivli'),
  },
  Delhi: {
    state: 'delhi', pins: /^110/, names: list('delhi, new delhi'),
    localities: list('connaught place, karol bagh, lajpat nagar, hauz khas, vasant kunj, chandni chowk, janakpuri, pitampura, greater kailash, paharganj, nehru place, rajouri garden, chanakyapuri'),
  },
  Bengaluru: {
    state: 'karnataka', pins: /^56[012]/, names: list('bengaluru, bangalore'),
    localities: list('koramangala, whitefield, hsr layout, btm layout, marathahalli, bellandur, malleshwaram, malleswaram, rajajinagar, hebbal, yelahanka, banashankari, basavanagudi, sarjapur'),
  },
  Chennai: {
    state: 'tamil nadu', pins: /^60[0-3]/, names: list('chennai, madras'),
    localities: list('t nagar, velachery, adyar, mylapore, nungambakkam, tambaram, porur, guindy, thiruvanmiyur, besant nagar, sholinganallur, perungudi, egmore, kodambakkam, ambattur, chromepet'),
  },
  Pune: {
    state: 'maharashtra', pins: /^(41[12]|4105)/, names: list('pune, poona, pimpri, chinchwad'),
    localities: list('kothrud, hinjewadi, hinjawadi, viman nagar, wakad, baner, hadapsar, kharadi, aundh, koregaon park, magarpatta, kalyani nagar, swargate, katraj, pimple saudagar'),
  },
};
const STATES = list('telangana, telengana, maharashtra, karnataka, tamil nadu, tamilnadu, andhra pradesh, arunachal pradesh, assam, bihar, chhattisgarh, goa, gujarat, haryana, himachal pradesh, jharkhand, kerala, madhya pradesh, manipur, meghalaya, mizoram, nagaland, odisha, orissa, punjab, rajasthan, sikkim, tripura, uttar pradesh, uttarakhand, west bengal, chandigarh, puducherry, ladakh, jammu and kashmir');
const SPELLING: Record<string, string> = { telengana: 'telangana', tamilnadu: 'tamil nadu' };
/** Districts and cities where no catalogue restaurant delivers, including those in the same states. */
const ELSEWHERE = [
  'warangal, hanamkonda, karimnagar, nizamabad, khammam, nalgonda, mahbubnagar, mahabubnagar, adilabad, siddipet, medak, suryapet, mancherial, ramagundam, jagtial, kamareddy, peddapalli, kothagudem, wanaparthy, nagarkurnool, gadwal, vikarabad, jangaon, bhupalpally, asifabad, sircilla, narayanpet, bhongir, zaheerabad, miryalaguda',
  'vijayawada, visakhapatnam, vizag, guntur, tirupati, kurnool, nellore, rajahmundry, kakinada, anantapur, kadapa, amaravati',
  'nagpur, nashik, nasik, aurangabad, solapur, kolhapur, satara, sangli, ahmednagar, lonavala, latur, amravati, ratnagiri',
  'mysuru, mysore, mangaluru, mangalore, hubballi, hubli, belagavi, belgaum, tumakuru, tumkur, davangere, ballari, bellary, shivamogga, udupi, kolar',
  'coimbatore, madurai, salem, tiruchirappalli, trichy, vellore, tirunelveli, erode, thanjavur, hosur, tiruppur, pondicherry',
  'kolkata, calcutta, siliguri, ahmedabad, surat, vadodara, rajkot, jaipur, jodhpur, udaipur, lucknow, kanpur, agra, varanasi, prayagraj, meerut, noida, ghaziabad, gurgaon, gurugram, faridabad, patna, ranchi, jamshedpur, dhanbad, bhopal, indore, gwalior, jabalpur, raipur, bhubaneswar, cuttack, guwahati, kochi, cochin, ernakulam, thiruvananthapuram, trivandrum, kozhikode, calicut, thrissur, amritsar, ludhiana, jalandhar, shimla, dehradun, haridwar, srinagar, jammu, panaji, margao',
].flatMap(list);

type Place = { kind: 'city' | 'locality'; city: City } | { kind: 'state' | 'elsewhere' };
const PLACES = new Map<string, Place>([
  ...STATES.map((n) => [n, { kind: 'state' }] as const),
  ...ELSEWHERE.map((n) => [n, { kind: 'elsewhere' }] as const),
  ...(Object.keys(AREAS) as City[]).flatMap((city) => [
    ...AREAS[city].names.map((n) => [n, { kind: 'city', city }] as const),
    ...AREAS[city].localities.map((n) => [n, { kind: 'locality', city }] as const),
  ]),
]);
const NAMES = new RegExp(`\\b(?:${[...PLACES.keys()].sort((a, b) => b.length - a.length).join('|')})\\b`, 'g');
/** "Old Mumbai Highway" and "Srinagar Colony" are streets and landmarks, not the places they are named after. */
const LANDMARK = /^[ -]+(road|rd|highway|expressway|express|street|st|lane|marg|nagar|colony|layout|bazaar|bazar|market|circle|cross|junction|chowk|gate|bank|public|school|college|university|hotel|restaurant|cafe|darbar|bakery|sweets|stores?|silks|shopping|mall|house|bhavan|bhawan|towers?|apartments?|residency|society|park|plaza)\b/;
/** Words that may stand beside a place name without making it something else. */
const FILLER = /\b(?:east|west|north|south|central|city|district|dist|state|india|pin|pincode|code|and|\d{3} ?\d{3})\b|[-: ]/g;

const title = (name: string) => name.replace(/\b[a-z]/g, (c) => c.toUpperCase()).replace(' And ', ' and ');

function places(address: string) {
  const text = address.toLowerCase().replace(/&/g, ' and ').replace(/[.()/]/g, ' ').replace(/[\n;|]/g, ',').replace(/[^\S,]+/g, ' ');
  const found: { name: string; place: Place; alone: boolean }[] = [];
  for (const part of text.split(',')) {
    const hits = [...part.matchAll(NAMES)];
    const alone = part.replace(NAMES, '').replace(FILLER, '') === '';
    let street = false;
    const kept = hits.reverse().filter((hit, i) => {
      const rest = part.slice(hit.index + hit[0].length);
      const later = hits[i - 1];
      // In "Mumbai Pune Highway" both names belong to the street.
      street = LANDMARK.test(rest) || (street && later !== undefined && /^[ -]+$/.test(part.slice(hit.index + hit[0].length, later.index)));
      return !street;
    });
    for (const [name] of kept.reverse()) found.push({ name, place: PLACES.get(name)!, alone });
  }
  return { found, pin: [...text.matchAll(/(?<!\d)[1-9]\d{5}(?!\d)|(?<=[ ,-])[1-9]\d{2} \d{3}(?= *(?:,|india|$))/g)].at(-1)?.[0].replace(' ', '') };
}

const isIn = (place: Place, city: City) => 'city' in place && place.city === city;

/** True when the address itself says it is in this city. */
export function namesCity(address: string, city: City): boolean {
  const { found, pin } = places(address);
  return !addressProblem(address, city) && (found.some((f) => isIn(f.place, city)) || (pin !== undefined && AREAS[city].pins.test(pin)));
}

/** The check for a form or a profile change. An address kept from another city must name the new one. */
export function deliveryProblem(address: string, city: City, saved?: { address: string; city: City }): string | null {
  const kept = saved && saved.city !== city && saved.address === address.trim() && !namesCity(address, city);
  return addressProblem(address, city) ?? (kept ? `You changed the city to ${city}. Enter your address in ${city} too.` : null);
}

/** Why this address cannot be delivered to from the chosen city, or null when nothing in it says otherwise. */
export function addressProblem(address: string, city: City): string | null {
  const { found, pin } = places(address);
  const next = `Enter an address in ${city} or change the city.`;
  const foreign = found.filter(({ name, place }) => !isIn(place, city) && (SPELLING[name] ?? name) !== AREAS[city].state);
  // A place on its own between commas is part of the address. Otherwise the last place named decides.
  const last = found.filter((f) => f.place.kind !== 'state' || foreign.includes(f)).at(-1);
  const wrong = foreign.find((f) => f.alone && f.place.kind === 'city') ?? foreign.find((f) => f.alone) ?? (last && foreign.includes(last) ? last : undefined);
  if (wrong) {
    const where = 'city' in wrong.place ? wrong.place.city : title(SPELLING[wrong.name] ?? wrong.name);
    return `This address is in ${where}, but your city is ${city}. ${next}`;
  }
  if (pin && !AREAS[city].pins.test(pin)) {
    const home = (Object.keys(AREAS) as City[]).find((c) => AREAS[c].pins.test(pin));
    return `PIN code ${pin} is ${home ? `in ${home}, not` : 'not in'} ${city}. ${next}`;
  }
  return null;
}
