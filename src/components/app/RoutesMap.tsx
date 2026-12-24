const from = [['New York', 20], ['Zürich', 68], ['Stuttgart', 116], ['Munich', 164], ['Vienna', 212], ['Milan', 260], ['Athens', 308]] as const;
const to = [['Prishtina', 84], ['Tetovo', 188], ['Tirana', 272]] as const;
const pairs = [[0, 0], [1, 0], [2, 0], [4, 0], [1, 1], [4, 1], [0, 2], [5, 2], [6, 2], [3, 0]] as const;

/** Decorative: cities where Albanians live, joined to cities back home. */
export function RoutesMap() {
  return (
    <svg aria-hidden viewBox="0 0 390 332" className="mx-auto block w-full max-w-[430px]" fontFamily="Inter, system-ui, sans-serif">
      {pairs.map(([a, b]) => {
        const main = a === 3;
        return <path key={`${a}-${b}`} d={`M118 ${from[a][1]}C200 ${from[a][1]} 200 ${to[b][1]} 278 ${to[b][1]}`} fill="none" stroke="#60A5FA" strokeOpacity={main ? 1 : 0.38} strokeWidth={main ? 3 : 1.5} strokeLinecap="round" />;
      })}
      {from.map(([city, y]) => <g key={city}><circle cx="118" cy={y} r="4" fill="#60A5FA" /><text x="106" y={y + 5} textAnchor="end" fontSize="14" fill={city === 'Munich' ? '#fff' : '#B7C3E3'}>{city}</text></g>)}
      {to.map(([city, y]) => <g key={city}><circle cx="278" cy={y} r="7" fill="#fff" /><text x="294" y={y + 5.5} fontSize="16" fontWeight="600" fill="#fff">{city}</text></g>)}
    </svg>
  );
}
