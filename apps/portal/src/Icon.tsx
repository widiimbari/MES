const paths = {
  guide:"M12 6c-3-2-7-2-10-1v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1z M12 6v14",
  textField:"M4 6h16 M12 6v13 M8 19h8",
  numericField:"M9 3 6 21 M17 3l-3 18 M4 9h16 M3 15h16",
  listField:"M9 6h11 M9 12h11 M9 18h11 M4 6h.5 M4 12h.5 M4 18h.5",
  lock:"M6 10h12v10H6z M9 10V7a3 3 0 0 1 6 0v3",
  preview:"M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z",
  language:"M3 5h11 M8 3v2 M5 8c1 3 4 6 7 7 M12 6c-1 4-4 8-9 11 M13 21l4-11 4 11 M14.5 17h5",
  palette:"M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1.4-3.4 1.8 1.8 0 0 1 1.3-3.1H18a3 3 0 0 0 3-3C21 6.9 17 3 12 3z M7 11h.01 M9 7.5h.01 M13 6.5h.01 M17 9h.01",
  sun:"M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8z M12 2v2 M12 20v2 M2 12h2 M20 12h2 M5 5l1.5 1.5 M17.5 17.5L19 19 M5 19l1.5-1.5 M17.5 6.5L19 5",
  moon:"M20.5 14A8.6 8.6 0 0 1 10 3.5 9 9 0 1 0 20.5 14z",
  overview: "M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z",
  orders: "M5 3h10l4 4v14H5z M14 3v5h5 M8 12h8 M8 16h6",
  scan: "M3 8V4h4 M17 4h4v4 M21 16v4h-4 M7 20H3v-4 M7 9v6 M10 8v8 M14 8v8 M17 9v6",
  runs: "M2 12h4l3-7 5 14 3-7h5",
  pass: "M20 12a8 8 0 1 1-4-7 M8 11l3 3 9-9",
  fail: "M12 3l9 16H3z M12 9v4 M12 16h.01",
  arrow: "M4 12h15 M13 6l6 6-6 6",
  plus: "M12 5v14 M5 12h14",
  search: "M16 16l5 5 M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0 M12 7v5l3 2",
  settings: "M3 7h5m4 0h9 M3 17h10m4 0h4 M8 4h4v6H8z M13 14h4v6h-4z",
  units: "M3 7l9-4 9 4v10l-9 4-9-4z M3 7l9 4 9-4 M12 11v10",
  user: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0z",
  warehouse: "M3 21V8l9-5 9 5v13H3z M7 21V11h10v10 M7 15h10 M7 18h10",
  quality: "M12 22c5-2 8-6 8-11V5l-8-3-8 3v6c0 5 3 9 8 11z M8 12l3 3 5-6",
  report: "M3 3v17h18 M8 16v-4 M13 16V8 M18 16V5",
  chevron: "m6 9 6 6 6-6",
  close: "m6 6 12 12 M18 6 6 18",
};

export function Icon({ name, size = 19 }: {name: keyof typeof paths; size?: number}) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>;
}

