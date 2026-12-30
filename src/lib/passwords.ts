const COMMON = new Set(
  `password passw0rd password1 password12 password123 password1234 12345678 123456789 1234567890 qwertyuiop qwerty123 qwerty1234
   iloveyou welcome1 welcome123 admin123 administrator letmein123 11111111 00000000 abcdefgh abc12345 abcd1234 sunshine princess
   football baseball superman trustno1 monkey123 dragon123 uganda123 kampala123 makerere makerere123 helixpool helixpool1 helixpool123`.split(/\s+/)
);

/** Why a password is too easy to guess, or null when it is fine. */
export function passwordProblem(password: string, personal: string[], min = 10): string | null {
  if (password.length < min) return `Use at least ${min} characters. A few words together work well.`;
  if (password.length > 200) return 'Use fewer than 200 characters.';
  const plain = password.toLowerCase();
  if (COMMON.has(plain) || COMMON.has(plain.replace(/[\d!.@#]+$/, '')) || /^(.)\1+$/.test(plain) || /^(?:0?1234567890?|abcdefghij)/.test(plain)) {
    return 'That password is one of the first that attackers try. Choose another.';
  }
  const parts = personal.flatMap((p) => p.toLowerCase().split(/[@\s.]+/)).filter((p) => p.length >= 5);
  if (parts.some((p) => plain.replace(/[\d!.@#]+$/, '') === p)) return 'Do not use your name, lab or email as the password.';
  return null;
}
