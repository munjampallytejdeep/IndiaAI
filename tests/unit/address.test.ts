import { describe, expect, it } from 'vitest';
import { CITIES, addressProblem, deliveryProblem, namesCity, type City } from '@twiggy/contracts';

describe('an address must be in the delivery city', () => {
  it.each<[City, string, string]>([
    ['Hyderabad', '12 Hill Road, Bandra West, Mumbai 400050', 'in Mumbai'],
    ['Hyderabad', '12 Main Street Mumbai', 'in Mumbai'],
    ['Hyderabad', 'Flat 4, Andheri East', 'in Mumbai'],
    ['Hyderabad', '14 Lake View, Nagpur, Maharashtra', 'in Nagpur'],
    ['Hyderabad', '14 Lake View, Maharashtra', 'in Maharashtra'],
    ['Hyderabad', '14 Lake View, Mumbai, Hyderabad', 'in Mumbai'],
    ['Hyderabad', '14 Lake View, Hyderabad, Mumbai', 'in Mumbai'],
    ['Hyderabad', '5-1 Fort Road, Warangal, Telangana 506002', 'in Warangal'],
    ['Hyderabad', '5-1 Fort Road, Telangana 506002', 'PIN code 506002 is not in Hyderabad'],
    ['Hyderabad', '14 Lake View, 400 050', 'PIN code 400050 is in Mumbai'],
    ['Hyderabad', '9 Temple Street\nChennai', 'in Chennai'],
    ['Mumbai', '8 FC Road, Shivajinagar, PUNE', 'in Pune'],
    ['Pune', 'Tower 2, Hinjewadi, Hyderabad', 'in Hyderabad'],
    ['Bengaluru', '3 Palace Road, Mysuru, Karnataka', 'in Mysuru'],
    ['Delhi', 'Sector 62, Noida, Uttar Pradesh', 'in Noida'],
    ['Chennai', '1 Beach Road, Puducherry', 'in Puducherry'],
  ])('%s refuses "%s"', (city, address, part) => {
    expect(addressProblem(address, city)).toContain(part);
    expect(namesCity(address, city)).toBe(false);
  });

  it.each<[City, string]>([
    ['Hyderabad', 'Plot 7, Old Mumbai Highway, Gachibowli, Hyderabad 500032'],
    ['Hyderabad', 'Plot 7, Old Mumbai Highway'],
    ['Hyderabad', '22 Srinagar Colony, Hyderabad, Telangana'],
    ['Hyderabad', '4 Mumbai Pune Highway Road'],
    ['Hyderabad', 'Near Delhi Public School, Telangana, India'],
    ['Hyderabad', 'Above Bombay Bakery, Madhapur'],
    ['Hyderabad', '1-2-3 Lane 4, Secunderabad - 500 003'],
    ['Hyderabad', 'Flat 12, Green Homes'],
    ['Hyderabad', 'Flat 12, Green Homes, call 9876543210'],
    ['Mumbai', '12 Hill Road, Bandra (W), Mumbai, Maharashtra 400050'],
    ['Mumbai', 'Sector 17, Vashi, Navi Mumbai 400703'],
    ['Delhi', 'B-12, Karol Bagh, New Delhi, Delhi 110005'],
    ['Bengaluru', '80 Hosur Road, Koramangala, Bangalore 560095'],
    ['Bengaluru', '14 Old Madras Road, Bengaluru'],
    ['Chennai', '3 Temple St, T. Nagar, Chennai, Tamilnadu 600017'],
    ['Pune', 'Office 4, Hinjewadi, Pune, Maharashtra 411057'],
  ])('%s accepts "%s"', (city, address) => {
    expect(addressProblem(address, city)).toBeNull();
  });

  it('accepts the simulated test address of every city, and only in that city', () => {
    for (const a of CITIES) for (const b of CITIES) expect(addressProblem(`Simulated test address, ${a}`, b) === null).toBe(a === b);
  });

  it('asks for a new address when the city changes, unless the kept one names the new city', () => {
    const saved = { city: 'Hyderabad' as const, address: '12 Green Homes' };
    expect(deliveryProblem('12 Green Homes', 'Mumbai', saved)).toMatch(/address in Mumbai/);
    expect(deliveryProblem('12 Green Homes', 'Hyderabad', saved)).toBeNull();
    expect(deliveryProblem('14 Green Homes', 'Mumbai', saved)).toBeNull();
    // This is how an account saved wrongly earlier is put right.
    expect(deliveryProblem('1 Hill Road, Mumbai', 'Mumbai', { city: 'Hyderabad', address: '1 Hill Road, Mumbai' })).toBeNull();
  });
});
