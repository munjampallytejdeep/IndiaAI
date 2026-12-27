/**
 * The Twiggy Genie mark: a brass genie lamp whose smoke grows into a twig with three leaves.
 * The same outlines draw the page logo, the browser icon (public/icon.svg) and the gold sign in the 3D scene.
 */
export const LAMP = [
  'M11 38h31c5 0 9.500-2.500 13-7.500 1.400-2 4-1.100 3.500 1.300C56 43 48 52 33.500 52 21 52 12.500 47 11 38z',
  'M20 35.500c.8-6 5.800-9 11-9s10.200 3 11 9z',
  'M31 20.200a3 3 0 1 1 0 6 3 3 0 0 1 0-6z',
  'M27 51h13l3.500 7h-20z',
];
export const HANDLE = 'M13 41C4 41 2.500 30.500 9 29.500c3.500-.5 5 2.500 3.500 5';
export const TWIG = 'M57 28.500C60 19 52 17.500 47 15c-5-2.500-5-8 0-10.500';
export const LEAVES = [
  'M55.500 20.500c.5-5 3.500-8 8-8 .5 5-2.500 8.700-8 8z',
  'M45.500 14c-5 1.500-9.500-.5-11-5 4.500-2 9.500 0 11 5z',
  'M47 4.500c2.500-3.800 7-4.300 10-1.800-2 3.800-6.500 4.800-10 1.800z',
];

export function Mark({ size }: { size: number }) {
  return (
    <svg className="logo-mark" width={size} height={size} viewBox="0 0 66 60" aria-hidden="true">
      <g fill="#f9bf5b">{LAMP.map((d) => <path key={d} d={d} />)}</g>
      <path d={HANDLE} fill="none" stroke="#f9bf5b" strokeWidth="3.2" strokeLinecap="round" />
      <path d={TWIG} fill="none" stroke="#ff8a2b" strokeWidth="3.2" strokeLinecap="round" />
      <g fill="#ff8a2b">{LEAVES.map((d) => <path key={d} d={d} />)}</g>
    </svg>
  );
}
export const Logo = ({ size }: { size: number }) => <><Mark size={size} /><span className="wordmark">Twiggy <b>Genie</b></span></>;
