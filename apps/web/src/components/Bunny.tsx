/** The sketch bunny from the mock-up. Not the final logo. */
export function Bunny() {
  return (
    <svg viewBox="0 0 40 40" aria-hidden="true">
      <path d="M12 21C8 12 8 3 12 2c4-1 6 8 6 17M28 21c4-9 4-18 0-19-4-1-6 8-6 17" fill="#ff8f3f" />
      <ellipse cx="20" cy="27" rx="13" ry="11" fill="#ff8f3f" />
      <circle cx="15" cy="25" r="1.9" fill="#2a1503" />
      <circle cx="25" cy="25" r="1.9" fill="#2a1503" />
      <path d="M18 30q2 2 4 0" stroke="#2a1503" strokeWidth="1.6" fill="none" strokeLinecap="round" />
    </svg>
  );
}

export function Brand() {
  return (
    <div className="brand">
      <Bunny />
      <span>LootBunny</span>
    </div>
  );
}
